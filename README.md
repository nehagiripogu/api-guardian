# API Guardian

**Intelligent API Evolution and Breaking Change Management Platform.**

Upload OpenAPI/Swagger specifications, keep every version, compare any two, and find out exactly what breaks, how badly, and which consumer applications are affected.

> Status: under active development, built phase by phase. Phases 1–3 (setup, authentication and access control, project management) are complete.

## Tech stack

| Layer    | Technology |
| -------- | ---------- |
| Frontend | React 18, TypeScript, Vite 6, Tailwind CSS 3, React Router, TanStack Query |
| Backend  | Node.js 22, Express 5, TypeScript, Zod, Pino |
| Database | MySQL 8 with Prisma ORM |
| Testing  | Vitest, Testing Library, Supertest, Playwright |

## Repository layout

```
backend/    Express API, Prisma schema, comparison engine, CLI
frontend/   React single-page app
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
- Inside a project, **Owners** manage members, archive/restore and delete the project; **Maintainers** edit project details; **Viewers** have read-only access. Archived projects are read-only until an owner restores them.

### Optional: Sign in with GitHub

1. On GitHub: *Settings → Developer settings → OAuth Apps → New OAuth App*.
2. Homepage URL `http://localhost:5173`, callback URL `http://localhost:4000/api/auth/github/callback`.
3. Put the client ID and a generated client secret into `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` in `backend/.env` and restart. The GitHub button appears automatically.

## Testing

Tests need MySQL running. Backend integration tests use a separate `apiguardian_test` database (created and migrated automatically), never your dev data.

## Scripts

| Command | What it does |
| ------- | ------------ |
| `npm run dev` | Run backend and frontend with hot reload |
| `npm run typecheck` | Type-check both apps |
| `npm run lint` | Lint both apps |
| `npm test` | Run all unit and integration tests |
| `npm run build` | Production build of both apps |

## Roadmap

1. ~~Architecture and project setup~~
2. ~~Authentication and role-based access control~~
3. ~~Project management~~
4. Specification upload and version management
5. Comparison engine
6. Breaking-change classification and severity
7. Compatibility scoring
8. Consumer tracking and impact analysis
9. Migration recommendations
10. Dashboard and charts
11. GitHub integration, webhooks, CI checks
12. PDF / JSON / CSV reports
13. Test coverage pass
14. Docker and deployment
