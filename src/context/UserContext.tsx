import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { userApi, authApi } from '../api';
import type { DemoAccountDto, UserDto } from '../api';
import { setAuthToken, clearAuthToken, getStoredAuthToken } from '../api/client';
import { nameFromJwtPayload, parseJwtPayload, uidFromJwtPayload, usernameFromJwtPayload } from '../utils/jwtPayload';

export interface AppUser {
  id: string;
  name: string;
  username: string;
  avatarColor: string;
  passwordLoginEnabled: boolean;
}

const EMPTY_USER: AppUser = {
  id: '',
  username: '',
  name: '',
  avatarColor: 'linear-gradient(135deg, #94a3b8, #64748b)',
  passwordLoginEnabled: false,
};

const AUTH_STORAGE_KEY = 'jira_auth_user';

function demoAccountToAppUser(dto: DemoAccountDto): AppUser {
  return {
    id: String(dto.id),
    username: dto.username,
    name: dto.name || dto.username,
    avatarColor: dto.avatarColor || 'linear-gradient(135deg, #6366f1, #7c3aed)',
    passwordLoginEnabled: true,
  };
}

function dtoToAppUser(dto: UserDto): AppUser {
  const name = dto.name?.trim() || dto.username || 'User';
  return {
    id: String(dto.id),
    username: dto.username,
    name,
    avatarColor: dto.avatarColor ?? 'linear-gradient(135deg, #6366f1, #7c3aed)',
    passwordLoginEnabled: dto.passwordLoginEnabled,
  };
}

interface UserContextValue {
  users: AppUser[];
  currentUser: AppUser;
  setCurrentUser: (user: AppUser) => void;
  apiReady: boolean;
  /** True while the first user list (or, signed out, the demo-account list) is loading. */
  usersLoading: boolean;
  /** Set when user list cannot be loaded (quick-login hidden until fixed). */
  usersLoadError: string | null;
  retryUsersBootstrap: () => void;
  isAuthenticated: boolean;
  login: (username: string, password: string) => Promise<string | null>;
  applyOAuthSession: (accessToken: string) => Promise<void>;
  logout: () => void;
  githubOAuthEnabled: boolean;
}

const UserContext = createContext<UserContextValue | null>(null);

// Read outside React (issueUserFields.ts) as well as by components, so it stays a module variable.
// eslint-disable-next-line react-refresh/only-export-components -- a dev-only hot-reload limitation
export let USERS: AppUser[] = [];

export function UserProvider({ children }: { children: React.ReactNode }) {
  const [users, setUsers] = useState<AppUser[]>([]);
  const [currentUser, setCurrentUser] = useState<AppUser>(EMPTY_USER);
  const [apiReady, setApiReady] = useState(false);
  const [usersLoading, setUsersLoading] = useState(true);
  const [usersLoadError, setUsersLoadError] = useState<string | null>(null);
  const [githubOAuthEnabled, setGithubOAuthEnabled] = useState(
    () => import.meta.env.VITE_GITHUB_OAUTH_ENABLED === 'true',
  );
  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    return localStorage.getItem(AUTH_STORAGE_KEY) !== null && getStoredAuthToken() != null;
  });

  const syncUsersFromApi = useCallback(async (): Promise<AppUser[] | null> => {
    try {
      const dtos = await userApi.getAll();
      const mapped = dtos.map(dtoToAppUser);
      setUsers(mapped);
      USERS = mapped;
      return mapped;
    } catch {
      return null;
    }
  }, []);

  const applySessionFromStorage = useCallback((mapped: AppUser[]) => {
    const saved = localStorage.getItem(AUTH_STORAGE_KEY);
    const token = getStoredAuthToken();
    if (saved && token) {
      try {
        const parsed = JSON.parse(saved) as AppUser;
        const found = mapped.find((u) => u.id === parsed.id);
        if (found) {
          setAuthToken(token);
          setCurrentUser(found);
          setIsAuthenticated(true);
        } else {
          // Do not force-logout when user list is temporarily stale/incomplete.
          // Keep the stored session and let background sync reconcile later.
          setAuthToken(token);
          setCurrentUser(parsed);
          setIsAuthenticated(true);
        }
      } catch {
        localStorage.removeItem(AUTH_STORAGE_KEY);
        clearAuthToken();
        setIsAuthenticated(false);
      }
    } else {
      clearAuthToken();
      setIsAuthenticated(false);
    }
  }, []);

  const applyOfflineSessionFromStorage = useCallback(() => {
    const saved = localStorage.getItem(AUTH_STORAGE_KEY);
    const token = getStoredAuthToken();
    if (saved && token) {
      try {
        const parsed = JSON.parse(saved) as AppUser;
        setAuthToken(token);
        setCurrentUser(parsed);
        setIsAuthenticated(true);
      } catch {
        clearAuthToken();
        setIsAuthenticated(false);
      }
    } else {
      clearAuthToken();
      setUsers([]);
      USERS = [];
      setCurrentUser(EMPTY_USER);
      setIsAuthenticated(false);
    }
  }, []);

  const loadUsersBootstrap = useCallback(async () => {
    setUsersLoading(true);
    setUsersLoadError(null);
    try {
      let githubOAuth = import.meta.env.VITE_GITHUB_OAUTH_ENABLED === 'true';
      try {
        const cfg = await authApi.getConfig();
        githubOAuth = githubOAuth || cfg.githubOAuthEnabled;
      } catch {
        /* older backend or offline */
      }
      setGithubOAuthEnabled(githubOAuth);

      // The full user list needs a sign-in; before that, only the demo accounts are public.
      // A stale token fails the first call (and clears the session), so fall back to the second.
      let mapped: AppUser[] | null = null;
      if (getStoredAuthToken()) {
        mapped = await userApi.getAll().then((dtos) => dtos.map(dtoToAppUser)).catch(() => null);
      }
      if (mapped == null) {
        mapped = (await authApi.getDemoAccounts()).map(demoAccountToAppUser);
      }
      setUsers(mapped);
      USERS = mapped;
      applySessionFromStorage(mapped);
      setApiReady(true);
    } catch (e: unknown) {
      console.warn('User bootstrap failed', e);
      const msg = e instanceof Error ? e.message : 'Cannot reach API';
      setUsersLoadError(msg);
      setUsers([]);
      USERS = [];
      setApiReady(false);
      applyOfflineSessionFromStorage();
    } finally {
      setUsersLoading(false);
    }
  }, [applySessionFromStorage, applyOfflineSessionFromStorage]);

  useEffect(() => {
    void loadUsersBootstrap();
  }, [loadUsersBootstrap]);

  // Fired by the API client on a 401 to an authenticated request (expired/revoked JWT).
  // Drop the session so RequireAuth redirects to /login instead of the UI hanging on "Loading…".
  useEffect(() => {
    function onSessionExpired() {
      clearAuthToken();
      localStorage.removeItem(AUTH_STORAGE_KEY);
      setCurrentUser(EMPTY_USER);
      setIsAuthenticated(false);
    }
    window.addEventListener('auth:session-expired', onSessionExpired);
    return () => window.removeEventListener('auth:session-expired', onSessionExpired);
  }, []);

  const applyOAuthSession = useCallback(
    async (accessToken: string) => {
      const payload = parseJwtPayload(accessToken);
      const uid = uidFromJwtPayload(payload);
      if (uid == null) {
        throw new Error('OAuth token is missing a user id');
      }

      // Establish token + user metadata together before any await. User bootstrap
      // may still be completing from the login page; without this provisional
      // record it can mistake OAuth for an empty session and clear the new token.
      let user: AppUser = {
        id: String(uid),
        username: usernameFromJwtPayload(payload) ?? 'user',
        name: nameFromJwtPayload(payload) ?? 'User',
        avatarColor: 'linear-gradient(135deg, #24292f, #57606a)',
        passwordLoginEnabled: false,
      };
      setAuthToken(accessToken);
      setCurrentUser(user);
      setIsAuthenticated(true);
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
      setApiReady(true);
      setUsersLoadError(null);

      try {
        const dto: UserDto = await userApi.getById(uid);
        user = dtoToAppUser(dto);
      } catch {
        /* JWT identity is enough to finish sign-in; background sync may recover details. */
      }

      // Re-assert both values after the async lookup in case an older bootstrap
      // completed concurrently while the OAuth callback was in flight.
      setAuthToken(accessToken);
      setCurrentUser(user);
      setIsAuthenticated(true);
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
      // Do not block OAuth callback redirect on user list bootstrap.
      void syncUsersFromApi().then((mapped) => {
        if (mapped && mapped.length > 0) {
          const found = mapped.find((u) => u.id === user.id);
          if (found) setCurrentUser(found);
        }
      });
    },
    [syncUsersFromApi],
  );

  const login = useCallback(
    async (username: string, password: string): Promise<string | null> => {
      try {
        const resp = await authApi.login({ username, password });
        const user = dtoToAppUser(resp.user);
        setAuthToken(resp.accessToken);
        setCurrentUser(user);
        setIsAuthenticated(true);
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
        setApiReady(true);
        setUsersLoadError(null);

        void syncUsersFromApi().then((mapped) => {
          if (mapped && mapped.length > 0) {
            const found = mapped.find((u) => u.id === user.id);
            if (found) setCurrentUser(found);
          }
        });
        return null;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Login failed';
        return msg;
      }
    },
    [syncUsersFromApi],
  );

  const logout = useCallback(() => {
    setIsAuthenticated(false);
    clearAuthToken();
    localStorage.removeItem(AUTH_STORAGE_KEY);
  }, []);

  const retryUsersBootstrap = useCallback(() => {
    void loadUsersBootstrap();
  }, [loadUsersBootstrap]);

  return (
    <UserContext.Provider
      value={{
        users,
        currentUser,
        setCurrentUser,
        apiReady,
        usersLoading,
        usersLoadError,
        retryUsersBootstrap,
        isAuthenticated,
        login,
        applyOAuthSession,
        logout,
        githubOAuthEnabled,
      }}
    >
      {children}
    </UserContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- the hook lives next to its provider; editing this file in dev reloads the page instead of hot-swapping
export function useCurrentUser(): UserContextValue {
  const ctx = useContext(UserContext);
  if (!ctx) throw new Error('useCurrentUser must be used inside UserProvider');
  return ctx;
}
