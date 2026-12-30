# API Guardian

**Intelligent API Evolution and Breaking Change Management Platform.**

Upload OpenAPI/Swagger specifications, keep every version, compare any two, and find out exactly what breaks, how badly, and which consumer applications are affected.

> Status: under active development, built phase by phase. Phases 1–9 (setup, authentication and access control, project management, spec upload and versions, comparison engine, breaking-change classification, compatibility scoring, consumer impact analysis, migration recommendations, dashboard and charts) are complete.

## Tech stack

| Layer | Technology |
| ----- | ---------- |
| Frontend | React 18, TypeScript 5, Vite 6, Tailwind CSS 3 (dark/light), React Router 7, TanStack Query 5, React Hook Form + Zod 4, Recharts, lucide-react icons |
| Backend | Node.js 22, Express 5, TypeScript 5, Zod 4 validation, Pino logging, Helmet security headers, express-rate-limit, bcryptjs, JSON Web Tokens, pdfkit (PDF reports) |
| Spec processing | @apidevtools/swagger-parser (validation, `$ref` resolution), swagger2openapi (Swagger 2.0 → OpenAPI 3), js-yaml |
| Database | **MySQL 8.0** through the **Prisma 6** ORM (migrations in `backend/prisma/migrations`). The only database: users, projects, spec versions (raw text as `LONGTEXT`, normalized model as JSON), comparisons, changes, consumers, GitHub connections, webhooks, API keys and audit logs. Tests use separate `apiguardian_test` and `apiguardian_e2e` databases on the same server |
| Integrations | GitHub REST API and OAuth App, signed outgoing webhooks (HMAC-SHA256), CLI + composite GitHub Action for CI checks |
| Testing | Vitest 5, Testing Library, jsdom, Supertest (API integration against real MySQL), Playwright (end-to-end in Chromium), v8 coverage |
| Delivery | Docker (one image serves website and API), Docker Compose (app + MySQL), GitHub Actions CI |

## Repository layout

```
backend/    Express API, Prisma schema, comparison engine, CLI
frontend/   React single-page app
action/     GitHub Action that runs the CLI in CI
```

## Getting started

Prerequisites: Node.js 22+, a MySQL 8 database.

```bash
npm run install:all
cp backend/.env.example backend/.env   # then set DATABASE_URL
cd backend && npm run db:migrate && cd ..
npm run dev
```

- Frontend: http://localhost:5173
- API: http://localhost:4000/api/health

If your MySQL user cannot create databases (common on hosted plans), create an extra empty database and set `SHADOW_DATABASE_URL`, then add `shadowDatabaseUrl = env("SHADOW_DATABASE_URL")` to the datasource in `backend/prisma/schema.prisma`.

## Accounts and access

- The **first account registered becomes the platform admin**; later accounts are regular users. Admins manage users (role, enable/disable) under *Administration → Users* and can review the *Audit log*.
- Sessions use a 15-minute access token held in memory plus a rotating, httpOnly refresh cookie (7 days). Reusing an old refresh token signs out every session in that chain.
- Inside a project, **Owners** manage members, archive/restore and delete the project; **Maintainers** edit project details and manage API versions; **Viewers** have read-only access. Archived projects are read-only until an owner restores them.

### Optional: Sign in with GitHub

1. On GitHub: *Settings → Developer settings → OAuth Apps → New OAuth App*.
2. Homepage URL `http://localhost:5173`, callback URL `http://localhost:4000/api/auth/github/callback`.
3. Put the client ID and a generated client secret into `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` in `backend/.env` and restart. The GitHub button appears automatically.

## API versions

Open a project's **Versions** tab and upload an OpenAPI 3.0, OpenAPI 3.1 or Swagger 2.0 document as JSON or YAML (file or paste, up to 5 MB). The document is checked before you save: syntax errors show their line, schema errors show where in the document they are. Each saved version keeps the exact uploaded text (viewable and downloadable) plus a normalized model that later phases compare. Uploading content identical to an existing version is refused. External `$ref`s (other files or URLs) are not fetched; those parts are shown as unresolved.

Maintainers and owners upload, relabel and delete versions; viewers can browse and download them.

## Comparing versions

The **Compare** tab diffs any two versions of a project (by default the previous upload against the latest; the choice is kept in the URL, so you can share it). Changes are grouped by endpoint and cover:

- endpoints added or removed, deprecation, operationId, summary/description/tags;
- parameters (added, removed, now required/optional, renamed path parameters, serialization) and their schemas;
- request bodies and responses: media types, status codes, response headers, and schema changes such as properties added/removed, required/nullable changes, type widening or narrowing, enum values, length/range/pattern constraints, additionalProperties, array items and oneOf/anyOf alternatives;
- authentication per endpoint (now required, no longer required, tightened, loosened) and API-wide security schemes, OAuth scopes and servers.

Each change shows where it happened and, where relevant, the value before and after.

### Classification and severity

Every change is classified from the point of view of an existing client that has not been updated:

| Classification | Meaning | Example |
|---|---|---|
| **Breaking** | Existing clients will fail | endpoint removed, new required request field, response field type changed, endpoint now requires authentication |
| **Potentially breaking** | Some clients may be affected | new enum value in a response, optional response field removed, operationId renamed |
| **Non-breaking** | Existing clients keep working | new endpoint, new optional parameter, new response field |
| **Documentation** | Descriptions, summaries and titles only | summary reworded |

Severity (Critical, High, Medium, Low, Info) says how widely clients are hit: *Critical* means every call using the feature fails, *Info* means correct clients are unaffected. The same change can mean opposite things depending on direction: adding a required field breaks clients that **send** it (requests) but not clients that **read** it (responses), and adding an enum value is the reverse. Each change comes with a one-line explanation of why it matters.

The Compare tab shows an overall verdict (breaking, potentially breaking or backward compatible) with the highest severity, lets you show or hide each classification and set a minimum severity, and lists the worst changes first.

### Compatibility score

Each comparison gets a score from 0 to 100. Every change takes points off 100: its severity weight times a factor for its classification.

| Severity | Weight | | Classification | Factor |
|---|---|---|---|---|
| Critical | 30 | | Breaking | × 1 |
| High | 20 | | Potentially breaking | × 0.4 |
| Medium | 10 | | Non-breaking | × 0 |
| Low | 4 | | Documentation | × 0 |
| Info | 0 | | | |

So removing an endpoint without deprecating it first (breaking, critical) gives 70, and a new enum value in a response (potentially breaking, medium) costs 4 points. The score never goes below 0. The Compare tab shows the full calculation, and each change shows the points it cost.

Every upload is scored against the previous version automatically. The Versions list shows that score for each version, and the project overview shows the latest one.

## Dashboard

- **Overview** (home): totals across your projects, each project's latest release with its score, how many projects shipped a breaking latest release, and recent uploads.
- **Project overview**: latest and average score, how many releases broke compatibility, a score-by-release line chart, a stacked chart of changes by release, the release history table and changes by severity.
- **Changes** tab: every change across the project's history, newest release first, filterable by classification, severity, release and text. Filters are kept in the URL, so a filtered view can be shared.

Every release is scored against the version uploaded before it.

## Migration guide

Every breaking or potentially breaking change shows **What to do**: a concrete instruction for client developers ("Include the field "currency" in the request body in every request"). The **Migration guide** tab on a comparison collects them into a checklist grouped by endpoint (required changes, things to review, deprecations), adds suggestions for the API team on how each break could have been avoided, and can be copied or downloaded as Markdown for a pull request or wiki.

## Reports

Every comparison can be downloaded from the **Report** buttons on the Compare page, or from `GET /api/projects/:projectId/compare/report?base=<id>&target=<id>&format=pdf|csv|json`:

| Format | Contents |
|---|---|
| PDF | Score and verdict, how the score was calculated, impact on consumers, every change (worst first) with what to do, and how the API team could avoid each break |
| CSV | One row per change: classification, severity, points, endpoint, location, rule, explanation, what to do, before/after. UTF-8 with BOM for Excel; cells that a spreadsheet would run as formulas are prefixed with an apostrophe |
| JSON | Everything above plus the migration guide, engine versions and a link back to the comparison (`reportFormat` marks the shape) |

Any project member can export, and each export is written to the audit log. The PDF uses the standard PDF fonts, so characters outside Western European scripts are printed as `?`.

## Consumers and impact

The **Consumers** tab records the apps and services that call an API and the endpoints each one uses, written as patterns:

| Pattern | Matches |
|---|---|
| `GET /orders/{id}` | that endpoint (parameter names don't need to match the spec) |
| `GET /orders/*` | any single segment after `/orders/` |
| `* /orders/**` | every method on `/orders` and everything below it |

Patterns that match nothing in the latest version are flagged. Every comparison then shows **Impact on consumers**: who is affected, how badly (worst classification and severity), on which endpoints, and a filter to see only the changes that reach one consumer. API-wide changes, such as a removed server or security scheme, reach every consumer. Non-breaking and documentation changes never count.

## Integrations

The **Integrations** tab of a project (managed by maintainers) connects it to the outside world.

### GitHub repository

Connect a repository, branch and spec file path (`docs/openapi.yaml`). **Import now** fetches the file at the branch head and stores it as a new version (source GitHub, labelled with the spec's `info.version`, or `version+<short sha>` when that label is taken); identical content is reported as unchanged. Public repositories need no token. For private ones either paste a fine-grained personal access token with read access to contents, or, when GitHub sign-in is configured, click **Authorize with GitHub** (OAuth, `repo` scope, same callback URL as sign-in). Tokens are stored encrypted and never returned.

With **Import automatically on push**, add a webhook in the repository settings: the payload URL and secret are shown on the tab, content type `application/json`, push events only. Pushes to the connected branch that touch the spec file create a version. GitHub must be able to reach `PUBLIC_API_URL`, so for local development use a tunnel or the Import button.

### Outgoing webhooks

Endpoints receive `version.created` and `comparison.breaking` events as JSON. Each request carries `X-ApiGuardian-Event`, `X-ApiGuardian-Delivery`, `X-ApiGuardian-Timestamp` and `X-ApiGuardian-Signature: sha256=<HMAC-SHA256 of "timestamp.body" with the webhook secret>`. Verify it like this:

```js
const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
```

Failed deliveries (network errors or non-2xx) are retried after 1, 5, 30 and 120 minutes, then marked failed. The delivery log shows every attempt and can redeliver or send a test ping. In production, URLs that resolve to private or loopback addresses are refused (`WEBHOOK_ALLOW_PRIVATE_URLS`).

### CI check, CLI and GitHub Action

Create a **CI API key** on the tab (shown once, stored as a hash). The CLI compares a spec with the project's latest version (or `--base <label>`) and exits 1 when the change reaches `--fail-on` (`breaking` by default, or `potentially-breaking` / `none`); `--upload` stores the spec as a new version:

```bash
cd backend
API_GUARDIAN_API_KEY=agk_... npm run cli -- check ../docs/openapi.yaml --server http://localhost:4000 --format markdown
npm run cli -- diff old.yaml new.yaml          # two local files, no server needed
```

The GitHub Action in `action/` wraps the CLI: it writes the report to the job summary, keeps one up-to-date comment on the pull request and fails the job on breaking changes.

```yaml
- uses: actions/checkout@v4
- uses: <owner>/<this-repo>/action@main
  with:
    spec: docs/openapi.yaml
    server-url: https://api-guardian.example.com
    api-key: ${{ secrets.API_GUARDIAN_API_KEY }}
    upload: ${{ github.event_name == 'push' }}   # store versions from main
    fail-on: breaking
```

Without a server, pass `base-spec` (for example the file checked out from the target branch) to compare two files in the runner.

## Testing

Tests need MySQL running. They never touch your development data:

- **Unit and integration tests** (Vitest + Supertest, Testing Library on the frontend): `npm test`. Backend integration tests use a separate `apiguardian_test` database, created and migrated automatically.
- **Coverage**: `npm run test:coverage` prints a summary per app and writes an HTML report to `backend/coverage/` and `frontend/coverage/`.
- **End-to-end tests** (Playwright, Chromium): `npm run test:e2e`. They register a user, create a project, upload two versions of a real spec, compare them, check the breaking changes, download the PDF and CSV reports, check that another user cannot see the project, and check the dark-mode toggle. Playwright starts its own backend on port 4100 and frontend on port 5174 against a separate `apiguardian_e2e` database (same server and credentials as `DATABASE_URL`, or set `E2E_DATABASE_URL`). That database is migrated and emptied before each run; the reset refuses any database whose name does not end in `_e2e`. Install the browser once with `npx --prefix frontend playwright install chromium`.

## Deployment

The root `Dockerfile` builds one image that serves both the website and the API (the backend serves the built frontend from `FRONTEND_DIST_DIR`), so a deployment is one service plus a MySQL 8 database. On start the container runs `prisma migrate deploy` (applies new migrations, never deletes data) and listens on `PORT` (default 4000), which hosting platforms set automatically. `GET /api/health` is the health check.

### Docker Compose (any machine with Docker)

```bash
cp .env.example .env    # fill in MYSQL_PASSWORD, MYSQL_ROOT_PASSWORD, JWT_ACCESS_SECRET, ENCRYPTION_KEY
docker compose up --build
```

Open http://localhost:8080. The first account you register becomes the admin.

### A hosting platform (Railway, Render, Fly.io, a VM…)

Deploy the repository's `Dockerfile` as a web service and give it a MySQL 8 database. Set these variables on the service:

| Variable | Value |
| -------- | ----- |
| `DATABASE_URL` | `mysql://USER:PASSWORD@HOST:PORT/DATABASE` from your MySQL provider (add `?sslaccept=strict` if it requires TLS) |
| `JWT_ACCESS_SECRET` | 32+ random characters |
| `ENCRYPTION_KEY` | 64 hex characters |
| `APP_URL` | the public address, e.g. `https://api-guardian.example.com` (sets `FRONTEND_URL`, `CORS_ORIGIN`, `PUBLIC_API_URL` and the GitHub callback; on Render it defaults to the service address) |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | optional GitHub sign-in; the OAuth App's callback is `<APP_URL>/api/auth/github/callback` |

Generate the secrets with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. `NODE_ENV=production` is already set in the image: auth cookies are `Secure` (HTTPS) and outgoing webhooks may not target private addresses.

### Free hosting: Render + Aiven MySQL

1. **Database (Aiven):** create a free **MySQL** service at aiven.io. From its overview page copy the host, port, user (`avnadmin`), password and database (`defaultdb`), and download the **CA certificate** (`ca.pem`).
2. **App (Render):** in the Render dashboard choose **New → Blueprint**, connect this GitHub repository and apply `render.yaml`. When asked, set:
   - `DATABASE_URL` = `mysql://avnadmin:PASSWORD@HOST:PORT/defaultdb?sslaccept=strict&sslcert=/etc/secrets/db-ca.pem`
   - `ENCRYPTION_KEY` = 64 hex characters (command above)

   `JWT_ACCESS_SECRET` is generated by Render.
3. In the service's **Environment → Secret Files**, add a file named `db-ca.pem` with the contents of Aiven's `ca.pem`, so the database connection is encrypted and the server certificate verified.
4. Deploy. The first start applies the migrations. Open the `*.onrender.com` address and register: the first account becomes the admin. The site's address is picked up automatically from Render (`RENDER_EXTERNAL_URL`); set `APP_URL` if you add your own domain.

Render's free plan sleeps after about 15 minutes without traffic, so the first request afterwards takes up to a minute. Every push to `main` redeploys.

### Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request: typecheck, lint, unit and integration tests against a MySQL service, production build, the Playwright suite against the production server (`npm run test:e2e:prod`), and a Docker job that builds the image, starts the Compose stack and checks the website, the API and registration through the container.

## Scripts

| Command | What it does |
| ------- | ------------ |
| `npm run dev` | Run backend and frontend with hot reload |
| `npm run typecheck` | Type-check both apps |
| `npm run lint` | Lint both apps |
| `npm test` | Run all unit and integration tests |
| `npm run test:coverage` | Unit and integration tests with coverage |
| `npm run test:e2e` | Playwright end-to-end tests (dev servers) |
| `npm run test:e2e:prod` | Build both apps, then run the E2E tests against the production server |
| `npm run build` | Production build of both apps |

## Roadmap

1. ~~Architecture and project setup~~
2. ~~Authentication and role-based access control~~
3. ~~Project management~~
4. ~~Specification upload and version management~~
5. ~~Comparison engine~~
6. ~~Breaking-change classification and severity~~
7. ~~Compatibility scoring~~
8. ~~Consumer tracking and impact analysis~~
9. ~~Migration recommendations~~
10. ~~Dashboard and charts~~
11. ~~GitHub integration, webhooks, CI checks~~
12. ~~PDF / JSON / CSV reports~~
13. ~~Test coverage pass~~
14. ~~Docker and deployment~~
