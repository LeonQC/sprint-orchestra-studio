import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AskAiPanel } from '../components/AskAiPanel';

/** What the drawer was opened about. Without one, Ask AI searches whole spaces. */
export interface AskAiIssueContext {
  issueKey: string;
  title: string;
  spaceId: number;
}

/** Each open() gets a new id, so opening from the same issue twice still re-applies its context. */
export interface AskAiOpenRequest {
  id: number;
  context: AskAiIssueContext | null;
}

interface AskAiContextValue {
  isOpen: boolean;
  open: (context?: AskAiIssueContext) => void;
  close: () => void;
}

const AskAiContext = createContext<AskAiContextValue | null>(null);

export function AskAiProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [request, setRequest] = useState<AskAiOpenRequest | null>(null);

  const open = useCallback((context?: AskAiIssueContext) => {
    setRequest((prev) => ({ id: (prev?.id ?? 0) + 1, context: context ?? null }));
    setIsOpen(true);
  }, []);
  const close = useCallback(() => setIsOpen(false), []);

  // Opened from an issue it is a side drawer, and modals read this to move left and stay visible next
  // to it. From the top bar it is a centered dialog, so nothing needs to move.
  const isDrawer = isOpen && request?.context != null;
  useEffect(() => {
    document.body.classList.toggle('aa-drawer-open', isDrawer);
    return () => document.body.classList.remove('aa-drawer-open');
  }, [isDrawer]);

  const value = useMemo(() => ({ isOpen, open, close }), [isOpen, open, close]);

  return (
    <AskAiContext.Provider value={value}>
      {children}
      {/* Mounted from the first open on and only hidden after that, so closing the drawer keeps
          the conversation (and an answer still streaming in). */}
      {request && <AskAiPanel open={isOpen} request={request} onClose={close} />}
    </AskAiContext.Provider>
  );
}

/** Null outside AskAiProvider, so a component used in both places can just hide its Ask AI button. */
// eslint-disable-next-line react-refresh/only-export-components -- the hook lives next to its provider; editing this file in dev reloads the page instead of hot-swapping
export function useAskAi(): AskAiContextValue | null {
  return useContext(AskAiContext);
}
