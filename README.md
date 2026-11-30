# Sprint Orchestra Studio

The web frontend for Sprint Orchestra: a Jira-style workspace (spaces, backlog, board, timeline,
issues, code links) with the AI features built in — Ask AI, task drafting, Plan Epic, Sprint Pace,
Sprint Recovery, issue-level actions and the AI Feedback review page.

React + Vite + TypeScript. The backend services live in
[sprint-orchestra-core](https://github.com/michael23fire/sprint-orchestra-core).

## Setup

Requires Node.js 20.19+ (Vite 7) and the backend stack running (`scripts/dev_up.sh` in sprint-orchestra-core).

```bash
npm install
npm run dev                  # http://localhost:5173
```

## Scripts

| Command | Description |
|--------|-------------|
| `npm run dev` | Vite dev server, also the API proxy |
| `npm run build` | Type check and production bundle → `dist/` |
| `npm run preview` | Serve `dist/` locally |
| `npm run lint` | ESLint |
| `npm run test:ui` | Unit tests in `tests/` |
| `npm run test:plan-epic` | Only the Plan Epic utility tests |

## API routing

The SPA calls relative paths (`/api/...`, `/api/ai/...`). In development, the Vite server proxies them
(`vite.config.ts`): `/api/ai/*` goes to ai-service (`:8200`, prefix stripped), everything else under
`/api` and the GitHub OAuth paths go to jira-backend (`:8081`). Override the targets with
`JIRA_BACKEND_URL` / `AI_SERVICE_URL`.

When deployed, the page and the API are on different origins (`app.<domain>` on Amplify,
`api.<domain>` on the backend's load balancer, which routes `/api/ai` the same way). The build then
needs `VITE_API_URL=https://api.<domain>`, and the backend allows the page's origin with CORS. Leave
`VITE_API_URL` unset locally.

## Deployment

The page is served by AWS Amplify Hosting at `https://app.<domain>`. GitHub Actions runs ESLint, tests
and the build on every push and PR (`ci.yml`), and deploys (`deploy.yml`): `master` by itself after
CI passes, any other branch by hand with Run workflow. Setup and checks: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Layout

| Path | Contents |
|------|----------|
| `src/pages/` | Routed pages (backlog, board, timeline, ticket detail, AI feedback, ...) |
| `src/components/` | Shared components, including the AI modals and the Ask AI panel |
| `src/api/` | API clients, including SSE streaming for AI endpoints |
| `src/context/` | User, space and ticket state |
| `tests/` | Unit tests for pure utilities (`tsx --test`) |
