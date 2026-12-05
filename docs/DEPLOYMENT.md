# Deploying the frontend

The frontend is a static Vite build served by **AWS Amplify Hosting** at `https://app.<domain>`. It
calls the API at `https://api.<domain>`, which runs on EKS and is deployed from
[sprint-orchestra-core](https://github.com/michael23fire/sprint-orchestra-core) (its `infra/README.md`).
The two deploy separately: a push here never touches the backend, and the other way round.

**Deploys run from your own fork only.** Code goes to the shared repo through pull requests as
usual; there, CI runs and `deploy` skips itself, because the shared repo has none of the variables
below. The variables are set in your fork, and the AWS role trusts only your fork. After a pull
request is merged, bring your fork's `master` up to date (your fork -> **Sync fork**), then deploy
it from your fork.

Nothing deploys by itself: a push or a merge to `master` only runs CI. You release the site by hand
(Run workflow), from `master` or, while fixing a bug, from your own feature branch.

The build runs in GitHub Actions, which uploads it to Amplify; Amplify only serves the files and isn't
connected to this repo. That's what allows the optional hand-run deploy: when Amplify builds by
itself, `app.<domain>` can only ever show `master`.

```
push / PR to any branch ──> ci.yml: lint (no warnings allowed) + tests + type check + build
Run workflow on any branch > deploy.yml (by hand) ──> checks + build ──> Amplify ──> https://app.<domain>
```

There is one site, so **the last deploy wins**: after deploying a feature branch by hand, that branch
is live until the next deploy (normally `master` again).

Amplify is not torn down with the backend. When the backend is down, the page still loads, and API
calls fail with "Cannot reach the server" until the next `up`.

## How the page reaches the API

| | Local | Deployed |
|---|---|---|
| Page | `http://localhost:5173` (Vite dev server) | `https://app.<domain>` (Amplify) |
| API calls | `/api/...` on the same origin; the Vite proxy forwards them | `https://api.<domain>/api/...`, set at build time by `VITE_API_URL` |
| `/api/ai/...` | Vite proxy strips `/api/ai` and forwards to ai-service | The ALB does the same |
| CORS | Not needed (one origin) | Needed: `app.` and `api.` are different origins. The backend allows exactly the address in its `FRONTEND_ORIGIN` setting |

`VITE_API_URL` is baked into the JavaScript when Vite builds; `deploy.yml` sets it from the repo
variable `API_DOMAIN`. The API address never changes (core's `dns.sh` repoints it at each new load
balancer), so it's set once.

## First-time setup (once)

The Amplify app, its `app.<domain>` domain, the rewrite rule for deep links and the AWS role this
repo deploys with are all created by core's **base stack** (`infra/base/frontend.tf`), in the same
`terraform apply` as the rest of it (core `infra/README.md`, "First time"). Then:

1. **DNS.** Read the two records from core's base stack:

   ```bash
   terraform -chdir=infra/base output amplify_dns_records    # in the core repo
   ```

   Each is `<name> CNAME <target>`. Add both in Cloudflare as **DNS only** (grey cloud):

   | Type | Name | Target | What it's for |
   |---|---|---|---|
   | CNAME | `_<random>.app` | `_<random>.acm-validations.aws` | Proves you own the domain, so Amplify can issue the certificate |
   | CNAME | `app` | `<id>.cloudfront.net` | The address itself |

   Amplify issues the certificate itself (free). The Amplify console shows the domain as
   "Available" after up to about 30 minutes. These records never change; core's `dns.sh` manages
   only `api`.
2. **Turn on Actions.** This repo is a fork, and forks start with Actions off: open the **Actions**
   tab -> "I understand my workflows, go ahead and enable them". Without this, neither CI nor
   deploy runs.
3. **GitHub variables** (your fork -> Settings -> Secrets and variables -> Actions -> Variables):

   | Name | Value | From |
   |---|---|---|
   | `AWS_DEPLOY_ROLE_ARN` | `arn:aws:iam::<account>:role/github-frontend-deploy` | `terraform -chdir=infra/base output -raw github_frontend_deploy_role_arn` |
   | `AMPLIFY_APP_ID` | e.g. `d1a2b3c4d5e6f7` | `terraform -chdir=infra/base output -raw amplify_app_id` |
   | `API_DOMAIN` | `api.<domain>` (no `https://`) | Same value as core's `API_DOMAIN` |
   | `FRONTEND_ORIGIN` | `https://app.<domain>` (no trailing slash) | Same value as core's `FRONTEND_ORIGIN`; used by the smoke test |

   No secrets: the job signs in to AWS with GitHub's OIDC token, so no AWS key is stored anywhere.
4. **Tell the backend.** In core's GitHub variables, `FRONTEND_ORIGIN` must be the same
   `https://app.<domain>`. The backend's next deploy allows it for CORS.
5. **First deploy.** Once the backend is up: Actions -> **deploy** -> Run workflow -> `master`.

## Deploying

**master:** merge to `master` and wait for CI to pass. Then Actions -> **deploy** -> Run workflow ->
`master`. About 2-3 minutes later `https://app.<domain>` is the new version.

**Your feature branch, only when you choose to** (to try a fix on the real site, or to show a branch in a demo). Pushing a feature branch never deploys it:

1. Push the branch.
2. Actions -> **deploy** -> Run workflow -> "Use workflow from": pick the branch -> Run workflow.
3. When it's green, `https://app.<domain>` is that branch. Merge to `master` when it's done, and deploy
   `master` again.

The branch has to contain `.github/workflows/deploy.yml` (every branch made from `master` after this
file was added does).

**What a deploy does:** lint, tests and the production build (a failure stops it, and the site keeps
the previous version) -> uploads `dist/` to Amplify's `live` branch -> waits until Amplify reports
the release done -> smoke test: `https://app.<domain>` serves this build's JavaScript file, and a deep
link (`/backlog`) returns 200.

**Rollback:** open an earlier successful **deploy** run -> Re-run all jobs. A re-run uses that run's
commit, so it puts the older version back.

**Who can deploy:** only people with write access to your fork can click Run workflow; that's just
you unless you add collaborators. On the AWS side, the role trusts only GitHub tokens from your fork
(`repo:<owner>/sprint-orchestra-studio:...`, with `<owner>` = core's `github_owner`), so the shared
repo or anyone else's fork can't use it, and it can only upload to this one Amplify app.

## Checking a deployment

The smoke test checks the page itself. By hand:

- `https://app.<domain>` loads, and reloading a deep link (`/spaces/5/board`) still loads it.
- Log in with the demo account. The "quick login" buttons are hidden: the deployed API returns no
  demo accounts.
- In the browser's network tab, API calls go to `https://api.<domain>` and succeed.

| Symptom | Likely cause |
|---|---|
| `deploy` skipped (grey) | `AWS_DEPLOY_ROLE_ARN` isn't set in this repo's variables |
| "Not authorized to perform sts:AssumeRoleWithWebIdentity" | `github_frontend_repo` / `github_owner` in core's base stack don't match this repo's URL exactly (case matters) |
| Console: "blocked by CORS policy" | Core's `FRONTEND_ORIGIN` doesn't exactly match the page's address, or the backend wasn't redeployed since it changed |
| "Cannot reach the server" on every action | The backend is down (`pause` or `down` in core), or `API_DOMAIN` is wrong. Check `https://api.<domain>/api/auth/config` |
| "Cannot reach the server" on one request only, others work | The WAF in front of the API blocked it (403 without CORS headers, so the browser hides it). Check the WAF's sampled requests in the AWS console, or the ALB's `HTTPCode_ELB_4XX_Count` metric |
| API calls go to `app.<domain>/api/...` | `API_DOMAIN` was empty when this build ran: set it, then deploy again |
| 404 when reloading a page | The rewrite rule is missing: check the Amplify app's "Rewrites and redirects" (it comes from `infra/base/frontend.tf`) |
| Smoke test: "is not serving this build" | The upload worked but the domain isn't ready yet (first time: wait for "Available"), or the Cloudflare `app` record is wrong |

## Cost

Amplify charges per GB stored and served; builds run on GitHub Actions, not Amplify. At demo
traffic that's a few cents a month. The custom domain's certificate is free.

**[check] on the first apply:** Amplify Hosting is available on the AWS Free plan, and the upload
steps (`create-deployment`, upload, `start-deployment`) work as written. Both can only be confirmed
on the real account.
