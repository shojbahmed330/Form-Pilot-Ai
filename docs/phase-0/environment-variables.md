# Environment Variables — Phase 1 Foundation

**Status:** Gate 1, Gate 2, and Gate 3 local foundations exist. The API requires all four server-side variables listed below; startup fails if any is missing or invalid. No Supabase project, AI provider, queue backend, or deployment exists.

## Browser-safe variables (web)

Only variables prefixed with `VITE_` are exposed to browser code by Vite.

| Variable | Required | Example | Notes |
|---|---|---|---|
| `VITE_APP_NAME` | No | `FormPilot AI` | Display name only |
| `VITE_APP_ENV` | No | `development` | `development`, `test`, or `production` |

**Never** place a service-role key, database password, private key, AI provider key, or queue credential in a `VITE_` variable.

## API variables (server-only, required)

These variables are required by the trusted API. The API startup fails fast if any is missing, empty, or invalid. They must never be exposed to the web bundle.

| Variable | Required | Example placeholder | Notes |
|---|---|---|---|
| `NODE_ENV` | **Yes** | `development` | `development`, `test`, or `production` |
| `HOST` | **Yes** | `0.0.0.0` | Non-empty listen host |
| `PORT` | **Yes** | `3000` | Integer from `1` to `65535` |
| `LOG_LEVEL` | **Yes** | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, or `silent` |

### Future server-only integrations (not used by Gate 2)

| Variable | Required | Example placeholder | Notes |
|---|---|---|---|
| `SUPABASE_URL` | Future | `https://example.supabase.co` | Server-side only |
| `SUPABASE_ANON_KEY` | Future | placeholder | Server-side only |
| `SUPABASE_SERVICE_ROLE_KEY` | Future | placeholder | Never in browser code |
| `AI_PROVIDER_API_KEY` | Future/optional | placeholder | Server-side only |

## Worker variables (future, server-only)

| Variable | Required | Example placeholder | Notes |
|---|---|---|---|
| `NODE_ENV` | No | `development` | Runtime mode |
| `WORKER_ID` | Yes (future) | `worker-local-1` | Authenticated worker identity |
| `QUEUE_DATABASE_URL` | Yes (future) | `postgresql://...` | Server-side only |
| `JOB_TOKEN_PUBLIC_KEY` | Yes (future) | placeholder | Public verification key |
| `JOB_TOKEN_ISSUER` | No | `formpilot-api` | Shared token contract |
| `JOB_TOKEN_AUDIENCE` | No | `formpilot-worker` | Shared token contract |

## Validation

- `apps/api/src/config/env.ts` requires `NODE_ENV`, `HOST`, `PORT`, and `LOG_LEVEL`; missing, empty, or invalid values fail startup.
- `packages/shared/src/env.ts` defines separate web, API, and worker schemas.
- `scripts/check-env-example.mjs` rejects server-secret-like `VITE_` names in `.env.example`.
- `scripts/check-vite-env.mjs` runs before the web build and rejects forbidden `VITE_` names from actual environment files/process env without printing values.
- `apps/web/src/config/env.ts` uses the shared web-only schema.
- No actual values or credentials are committed.
