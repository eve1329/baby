# Environment Configuration

This directory defines the checked-in environment templates used by both the API
and the mobile app.

## Files

- `dev.env`: local development defaults. Safe to run against the local API and
  PostgreSQL instance used by the current MVP.
- `staging.env`: staging placeholders. Replace the example hosts and secrets
  with real staging values through local override files or shell environment
  variables.
- `production.env`: production placeholders. Replace the example hosts and
  secrets before building or deploying production artifacts.

## Override order

The project loads env values in this order:

1. `config/environments/<env>.env`
2. `config/environments/<env>.local.env`
3. Shell environment variables that already exist before running the command

That means:

- checked-in files provide stable defaults
- untracked `*.local.env` files let each machine store secrets or real hostnames
- one-off shell exports still win over both

Example local override file:

```env
AUTH_TOKEN_SECRET=my-real-staging-secret
DATABASE_URL=postgresql://postgres:postgres@db.internal:5432/baby_staging
MOBILE_API_BASE_URL_IOS=https://staging-api.baby.internal
MOBILE_API_BASE_URL_ANDROID=https://staging-api.baby.internal
MOBILE_WS_BASE_URL_IOS=wss://staging-api.baby.internal
MOBILE_WS_BASE_URL_ANDROID=wss://staging-api.baby.internal
```
