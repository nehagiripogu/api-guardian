# API Guardian

**Intelligent API Evolution and Breaking Change Management Platform.**

Upload OpenAPI/Swagger specifications, keep every version, compare any two, and find out exactly what breaks, how badly, and which consumer applications are affected.

> Status: under active development, built phase by phase. Phases 1–9 (setup, authentication and access control, project management, spec upload and versions, comparison engine, breaking-change classification, compatibility scoring, consumer impact analysis, migration recommendations) are complete.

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

## Migration guide

Every breaking or potentially breaking change shows **What to do**: a concrete instruction for client developers ("Include the field "currency" in the request body in every request"). The **Migration guide** tab on a comparison collects them into a checklist grouped by endpoint (required changes, things to review, deprecations), adds suggestions for the API team on how each break could have been avoided, and can be copied or downloaded as Markdown for a pull request or wiki.

## Consumers and impact

The **Consumers** tab records the apps and services that call an API and the endpoints each one uses, written as patterns:

| Pattern | Matches |
|---|---|
| `GET /orders/{id}` | that endpoint (parameter names don't need to match the spec) |
| `GET /orders/*` | any single segment after `/orders/` |
| `* /orders/**` | every method on `/orders` and everything below it |

Patterns that match nothing in the latest version are flagged. Every comparison then shows **Impact on consumers**: who is affected, how badly (worst classification and severity), on which endpoints, and a filter to see only the changes that reach one consumer. API-wide changes, such as a removed server or security scheme, reach every consumer. Non-breaking and documentation changes never count.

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
4. ~~Specification upload and version management~~
5. ~~Comparison engine~~
6. ~~Breaking-change classification and severity~~
7. ~~Compatibility scoring~~
8. ~~Consumer tracking and impact analysis~~
9. ~~Migration recommendations~~
10. Dashboard and charts
11. GitHub integration, webhooks, CI checks
12. PDF / JSON / CSV reports
13. Test coverage pass
14. Docker and deployment
