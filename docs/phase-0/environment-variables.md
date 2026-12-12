# Environment Variables — Gate 1

**Status:** Gate 1 local foundation only. No server, Supabase project, AI provider, queue, or deployment exists.

## Browser-safe variables (web)

Only variables prefixed with `VITE_` are exposed to browser code by Vite.

| Variable | Required | Example | Notes |
|---|---|---|---|
| `VITE_APP_NAME` | No | `FormPilot AI` | Display name only |
| `VITE_APP_ENV` | No | `development` | `development`, `test`, or `production` |

**Never** place a service-role key, database password, private key, AI provider key, or queue credential in a `VITE_` variable.

## API variables (future, server-only)

These are documented for the future trusted API. They are not used by Gate 1 and must never be exposed to the web bundle.

| Variable | Required | Example placeholder | Notes |
|---|---|---|---|
| `NODE_ENV` | No | `development` | Runtime mode |
| `PORT` | No | `3000` | API port |
| `SUPABASE_URL` | Yes (future) | `https://example.supabase.co` | Server-side only |
| `SUPABASE_ANON_KEY` | Yes (future) | placeholder | Server-side only |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes (future) | placeholder | Never in browser code |
| `AI_PROVIDER_API_KEY` | Optional (future) | placeholder | Server-side only |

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

- `packages/shared/src/env.ts` defines separate web, API, and worker schemas.
- `scripts/check-env-example.mjs` rejects server-secret-like `VITE_` names in `.env.example`.
- `scripts/check-vite-env.mjs` runs before the web build and rejects forbidden `VITE_` names from actual environment files/process env without printing values.
- `apps/web/src/config/env.ts` uses the shared web-only schema.
- No actual values or credentials are committed.
