# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

API Guardian: register API projects, upload OpenAPI/Swagger (JSON/YAML) versions, diff any two versions, classify changes (BREAKING / POTENTIALLY_BREAKING / NON_BREAKING / DOCUMENTATION) with severity (CRITICAL…INFO), compute a compatibility score, and map changes to consumer apps. Built phase by phase per the approved plan; nav items and routes are only added once a feature actually works — never ship placeholder pages or fake comparison data.

Two independent apps, no npm workspaces: `backend/` (Express 5 + Prisma + MySQL 8) and `frontend/` (React 18 + Vite 6 + Tailwind 3). The root `package.json` only fans scripts out with `npm --prefix`.

## Commands

From the repo root (runs both apps):
- `npm run install:all` — install root, backend, frontend
- `npm run dev` — backend on :4000 (tsx watch) + frontend on :5173 (Vite proxies `/api` → :4000)
- `npm run typecheck` / `npm run lint` / `npm test` / `npm run build`

Backend (`cd backend`):
- `npx vitest run tests/integration/app.test.ts` — single file; add `-t "name"` for a single test
- `npm run test:unit` / `npm run test:integration`
- `npm run db:migrate` (prisma migrate dev), `npm run db:seed`, `npx prisma validate`, `npm run db:studio`

Frontend (`cd frontend`):
- `npx vitest run src/theme/ThemeToggle.test.tsx` — single file

## Environment quirks

- The C: drive on this machine is full. Run npm with the cache and temp dirs on D:, or installs fail with ENOSPC:
  `npm_config_cache='D:\.npm-cache' TEMP='D:\.tmp' TMP='D:\.tmp' npm install`
- The backend listens on `API_PORT`, falling back to `PORT`. Dev launchers export `PORT=5173` for Vite, so keep `API_PORT=4000` in `backend/.env`.
- MySQL 8.0 runs locally as the Windows service `MySQL80` (no Docker). `DATABASE_URL` in `backend/.env` holds the user's own credentials — never print it. If MySQL is down the app still boots and `/api/health` reports `db: "down"` with 503.
- Prisma `generate` fails with EPERM on Windows while the dev server holds the query-engine DLL: stop the dev server first.

## Architecture

Backend (`backend/src`):
- `app.ts` builds the Express app (`createApp()`, used directly by Supertest); `server.ts` only listens.
- `lib/config.ts` validates env with Zod at import time — add new env vars there, not via raw `process.env`.
- Errors: throw `AppError` (`lib/errors.ts`) from anywhere; `middleware/error.ts` turns it (and `ZodError`) into `{ error: { code, message, details } }`. Express 5 forwards async rejections automatically — no try/catch wrappers.
- Auth: short-lived JWT access token (Bearer, kept in frontend memory) + opaque refresh token in an httpOnly cookie scoped to `/api/auth` (only its SHA-256 is stored). Refresh rotates the token; presenting an already-rotated token revokes the whole family (`modules/auth/tokens.ts`). The first registered user becomes ADMIN.
- Authorization lives in `middleware/auth.ts`: `requireAuth` (re-checks `isActive` every request), `requireRole('ADMIN')` for platform roles, `requireProjectRole(min)` for project routes (OWNER > MAINTAINER > VIEWER; platform ADMIN acts as OWNER; non-members get 404, not 403).
- Audit: call `recordAudit(req, {...})` from `modules/audit/service.ts` for security-relevant actions; it never throws. Action names are dotted namespaces (`auth.login`, `user.updated`); unauthenticated events have `actorId: null`.
- Projects (`modules/projects/`): creator becomes OWNER; slugs are global, generated once and never change on rename. OWNER manages members, archive/restore and delete (delete requires `{ confirm: <exact name> }`); MAINTAINER edits details and manages versions; VIEWER reads. Archived projects are read-only: call `assertProjectWritable(projectId)` before any write to project data. `assertKeepsAnOwner` prevents removing/demoting the last owner. Member routes are a `mergeParams` sub-router at `/api/projects/:projectId/members`.
- GitHub sign-in is enabled only when `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` are set; `GET /api/auth/providers` tells the frontend whether to show the button.
- Feature code lives in `modules/<feature>/` (routes, controller, service, zod schema) mounted under `/api/<feature>` in `app.ts`.
- `engine/` is the comparison engine: pure functions, no Prisma/Express imports, because the CI CLI (`src/cli`) reuses it. Pipeline: normalize spec → diff → rule table (classification, severity, explanation, migration) → score with stored breakdown.
- `engine/normalize` (`loadSpec(text)`): JSON/YAML parse → swagger-parser validation → swagger2openapi for 2.0 → `NormalizedSpec` (`engine/types.ts`). Every local $ref is inlined, recursion stops at `{ circular: Name }`, allOf is flattened, 3.0 `nullable`/boolean `exclusiveMinimum` become the 3.1 forms. Operations are keyed `METHOD /path/{}` and path params `path:<index>` so renaming a path parameter is not a new endpoint. External $refs are never fetched (`resolve.external: false`) — uploads must not make the server reach other hosts. It throws `SpecError` with `issues` (JSON pointer or line/column); `modules/versions` maps that to 422 `INVALID_SPEC`. Bump `MODEL_VERSION` when the model shape changes.
- `engine/diff` (`diffSpecs(base, target)`): returns `DetectedChange[]` — facts only (`ruleId`, operation, location, message, before/after, details); classification/severity come from the rule table (Phase 6), keyed by `ruleId`. Schema rule ids are prefixed `request.` or `response.` because the same change means opposite things on each side; readOnly properties are ignored in requests and writeOnly in responses. Always iterate with `sortedKeys()` (never raw object order) so output is deterministic for models read back from MySQL. Unrelated type changes (object → string) stop recursion. Adding a rule: emit it in `engine/diff`, cover it in `tests/unit/diff.test.ts`; bump `ENGINE_VERSION` if existing output changes.
- `engine/rules` (`classify(change)`): the rule table maps each `ruleId` (optionally using `details`, e.g. status code, required, wasDeprecated) to classification, severity and a consumer-facing explanation. Request/response pairs are declared with `sided()`. Unknown rule ids fall back to POTENTIALLY_BREAKING/MEDIUM rather than being ignored. Invariants tested in `tests/unit/rules.test.ts`: every rule id the diff emits on the fixtures has an entry, DOCUMENTATION is always INFO, NON_BREAKING is LOW/INFO, BREAKING is MEDIUM+, and no explanation prints `undefined` when details are missing. A new diff rule needs a rule-table entry; bump `RULES_VERSION` when an outcome changes.
- `engine/score.ts` (`scoreChanges(changes)`): score = 100 − Σ(severity weight × classification factor), clamped to 0 and rounded; returns a breakdown (weights, factors, one line per classification+severity) that is stored and shown so the score can be checked by hand. Non-breaking/documentation changes cost 0. Bump `SCORE_VERSION` when weights or the formula change.
- Comparisons (`modules/comparisons/service.ts`): `compareVersions()` returns a stored `Comparison` (with `Change` rows ordered by `position`) when its engine/rules/score versions are current, otherwise recomputes and replaces it; archived projects compute live without storing. Uploading a version stores its comparison with the previous one (`compareWithPrevious`, never throws); deleting a version compares its former neighbours. Stored and live results must be identical — before/after/details pass through `sortKeys` on output (tested). Each change also stores its `migration` text.
- Migrations: `engine/rules/migrations.ts` holds what a client should do per rule (`CONSUMER`) and how the API team could avoid a break (`PROVIDER`); `classify()` sets `migration` on every change. Description helpers shared with the rule table (`subject`, `detail`, `values`) live in `engine/rules/describe.ts`. Every BREAKING/POTENTIALLY_BREAKING rule needs a `CONSUMER` entry (tested in `tests/unit/migrations.test.ts`). `engine/guide.ts` builds the per-comparison migration guide (required/review/deprecations grouped by endpoint, plus provider alternatives) and renders it as Markdown; `GET …/compare/guide` serves it (`?format=markdown&download=1`).
- Consumers (`modules/consumers/`, `/api/projects/:projectId/consumers`): apps that call the API, each with `ConsumerDependency` rows (method or `*`, path pattern). PUT replaces the whole dependency list. `engine/impact.ts` matches patterns (`{x}`/`*` = one segment, trailing `**` = any depth, parameter names ignored) and `analyzeImpact()` maps BREAKING/POTENTIALLY_BREAKING changes onto consumers; API-wide changes reach everyone. Impact is computed on every compare request and never stored (consumers change independently of versions). The list endpoint reports how many endpoints of the latest version each pattern matches, so the UI can flag patterns that match nothing.
- Routes: `GET /api/projects/:projectId/compare?base=&target=` (VIEWER; score, breakdown, summary, changes with `points`, `impact`) and `GET /api/projects/:projectId/comparisons` (stored history, `current` flag).
- Versions (`modules/versions/`, mounted at `/api/projects/:projectId/versions`): stored documents are immutable (only label/notes change). Uploads are JSON bodies `{ content, label?, notes? }` (no multipart); `POST /validate` is the dry run the upload form calls. Identical content (checksum of the parsed document, format-independent) is rejected with 409 `DUPLICATE_SPEC`; labels are unique per project (409 `LABEL_TAKEN`). Deleting a version cascades to its comparisons.
- `prisma/schema.prisma` holds the full data model. MySQL constraints: indexed/unique strings need `@db.VarChar(n)` (≤191 for utf8mb4 unique), raw specs are `@db.LongText`. Secrets (GitHub tokens, webhook secrets) are stored encrypted; refresh tokens and API keys stored only as hashes. `AuditLog.projectId` intentionally has no FK. MySQL JSON columns reorder object keys (shortest first) — never rely on stored key order; sort on the way out.

Frontend (`frontend/src`):
- `@/` aliases `src/`. `api/client.ts` `apiFetch` calls relative `/api/...`, attaches the in-memory access token, on a 401 refreshes once and retries, and throws `ApiError` (with `fieldErrors`) mirroring the backend error shape. `refreshSession()` de-duplicates concurrent refreshes — required, because a second parallel refresh would trip reuse detection and log the user out (React StrictMode mounts effects twice). Per-feature TanStack Query hooks live in `api/`.
- Session state: `auth/AuthProvider.tsx` + `useAuth()` from `auth/auth-context.ts`. Route guards in `auth/guards.tsx` (`RequireAuth`, `RequireAdmin`, `RedirectIfAuthenticated`).
- There is no tailwind-merge: passing a class that conflicts with a component's built-in one (e.g. `p-0` vs `px-5`, `w-28` vs `w-full`) does not reliably override it. That is why `Select` has no default width; use a plain element instead of fighting a primitive's padding.
- Project pages are nested under `features/projects/ProjectLayout.tsx`, which loads the project once and passes it down via outlet context — read it with `useProjectContext()` (`project-context.ts`). Gate UI actions with `canAct(project.role, 'MAINTAINER')` from `api/projects.ts` (mirrors the backend ranking). New project tabs go in the layout's `tabs` list and as child routes in `routes.tsx`.
- `components/ui/Modal.tsx` is the dialog primitive (portal, Escape/backdrop close, focus management).
- Shared browser file saving is `lib/download.ts` (`saveFile`, `safeFileName`).
- Classification/severity badges are in `features/compare/classification.tsx` (constants, `rank()` and `scoreBand()` in `classification-meta.ts`; score meter/breakdown in `ScoreCard.tsx`) — reuse them rather than re-deriving colours. Pages go in `features/<feature>/`, shared primitives in `components/ui/`, routes in `routes.tsx`, sidebar items in `layouts/AppLayout.tsx` (`NAV`).
- Dark mode is Tailwind `class` strategy: `theme/ThemeProvider.tsx` toggles `.dark` on `<html>` and persists to `localStorage['apiguardian.theme']`; an inline script in `index.html` applies it before first paint. Hooks/constants live in `theme/theme-context.ts` (keeps react-refresh lint rule happy).

## Formatting

- Not every file in the repo is Prettier-formatted. Run Prettier only on the files you changed (`npx prettier --write path/to/file.ts`), never on a whole directory, or unrelated files get reformatted.

## Testing notes

- Backend tests use `tests/setup.ts` (sets `NODE_ENV=test`, silences logging). When mocking Prisma calls that should reject, use a plain function, not `vi.fn().mockRejectedValue` — vitest 3 reports the spy's rejected result as a test failure.
- Integration tests run against a real MySQL database `apiguardian_test` (derived from `backend/.env`'s `DATABASE_URL`, or `TEST_DATABASE_URL`). `tests/global-setup.ts` runs `prisma migrate deploy` on it; call `resetDb()` from `tests/helpers/db.ts` in `beforeEach`. Files run serially (`fileParallelism: false`). MySQL must be running for `npm test`.
- `tests/helpers/test-env.ts` supplies test secrets and fake GitHub OAuth credentials; GitHub HTTP calls are faked with `vi.stubGlobal('fetch', ...)`.
- Frontend: `src/test/utils.tsx` has `renderApp(path)` (real routes + providers in a memory router) and `mockApi({'POST /api/auth/login': {...}})` to stub fetch.
