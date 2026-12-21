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
- No Docker or local MySQL installed; `DATABASE_URL` in `backend/.env` must point at a reachable MySQL 8. Without it the app still boots and `/api/health` reports `db: "down"` with 503.

## Architecture

Backend (`backend/src`):
- `app.ts` builds the Express app (`createApp()`, used directly by Supertest); `server.ts` only listens.
- `lib/config.ts` validates env with Zod at import time — add new env vars there, not via raw `process.env`.
- Errors: throw `AppError` (`lib/errors.ts`) from anywhere; `middleware/error.ts` turns it (and `ZodError`) into `{ error: { code, message, details } }`. Express 5 forwards async rejections automatically — no try/catch wrappers.
- Feature code lives in `modules/<feature>/` (routes, controller, service, zod schema) mounted under `/api/<feature>` in `app.ts`.
- `engine/` is the comparison engine: pure functions, no Prisma/Express imports, because the CI CLI (`src/cli`) reuses it. Pipeline: normalize spec → diff → rule table (classification, severity, explanation, migration) → score with stored breakdown.
- `prisma/schema.prisma` holds the full data model. MySQL constraints: indexed/unique strings need `@db.VarChar(n)` (≤191 for utf8mb4 unique), raw specs are `@db.LongText`. Secrets (GitHub tokens, webhook secrets) are stored encrypted; refresh tokens and API keys stored only as hashes. `AuditLog.projectId` intentionally has no FK.

Frontend (`frontend/src`):
- `@/` aliases `src/`. `api/client.ts` `apiFetch` always calls relative `/api/...` with cookies and throws `ApiError` mirroring the backend error shape; per-feature TanStack Query hooks live in `api/`.
- Pages go in `features/<feature>/`, shared primitives in `components/ui/`, routes in `routes.tsx`, sidebar items in `layouts/AppLayout.tsx` (`NAV`).
- Dark mode is Tailwind `class` strategy: `theme/ThemeProvider.tsx` toggles `.dark` on `<html>` and persists to `localStorage['apiguardian.theme']`; an inline script in `index.html` applies it before first paint. Hooks/constants live in `theme/theme-context.ts` (keeps react-refresh lint rule happy).

## Testing notes

- Backend tests use `tests/setup.ts` (sets `NODE_ENV=test`, silences logging). When mocking Prisma calls that should reject, use a plain function, not `vi.fn().mockRejectedValue` — vitest 3 reports the spy's rejected result as a test failure.
- Integration tests that hit a real DB use a separate `apiguardian_test` database.
