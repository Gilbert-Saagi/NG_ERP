# B-records v2

B-records v2 is an offline-first poultry batch records app for Ugandan farms. The rebuild uses FastAPI, PostgreSQL, server-rendered Jinja2, and small vanilla JavaScript modules. Broiler and layer production logic will live in separate modules. PostgreSQL is the source of truth; the phone stores an IndexedDB cache and unsent outbox.

## Current milestone

Milestones 1 and the first part of 2 are in progress: FastAPI app, account registration and sign-in, farm ownership, server-side sessions, CSRF checks, password reset by email, PostgreSQL migrations, installable shell, IndexedDB cache/outbox, idempotent batch-header push, per-farm change cursors, and field-level batch-header conflicts. Poultry record workflows and calculation engines remain subsequent milestones while the complete reference file is pending. The prior single-file app is retained at `legacy/reference/B-records.html` for data and formula migration.

## Run with Docker Compose

1. Copy `.env.example` to `.env` and replace `SECRET_KEY` with a random value of at least 32 bytes.
2. Run `docker compose up --build`.
3. Open <http://localhost:8000>. API docs are at <http://localhost:8000/api/docs>.

Compose starts PostgreSQL 16, applies Alembic migrations, then starts the web app. The database data is stored in the `postgres_data` volume.

## Run the app directly

Use Python 3.12. Install the project and development tools with `uv sync --group dev`, copy `.env.example` to `.env`, and start PostgreSQL (Docker Compose can run only the database with `docker compose up db -d`). Then run:

```powershell
uv run alembic upgrade head
uv run uvicorn app.main:app --reload
```

## Configuration

| Variable | Purpose |
| --- | --- |
| `APP_ENV` | `development` or `production`; production enables secure cookies and HTTPS redirects |
| `SECRET_KEY` | Random secret, at least 32 bytes in production |
| `DATABASE_URL` | SQLAlchemy URL, e.g. `postgresql+psycopg://user:pass@host/db` |
| `SESSION_TTL_DAYS` | Server-side session lifetime (default 90 days) |
| `PUBLIC_ORIGIN` | Public HTTPS origin used in password reset links |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` | SMTP delivery for password reset links |

In development, a password reset link is printed to the server log if SMTP is not configured. In production, configure SMTP; reset links are not exposed in API responses.

## Deploy

Deploy the FastAPI/Jinja web service on Render and connect it to a Neon PostgreSQL database. Vercel is configured as the public same-origin proxy to the Render service so the Jinja pages and secure session cookies work under the Vercel domain. Do not put database credentials or `SECRET_KEY` in browser code.

## Backups

Schedule regular PostgreSQL backups using `pg_dump` and test restores into a separate database. Keep backup encryption and retention appropriate for farm business records. The deployment runbook will be expanded in the hardening milestone.
Run the foundation checks with `uv run pytest`. Before production deployment, also run formatting/type checks (`uv run ruff check .`, `uv run mypy app`) and the database-backed migration/auth suite added in the later hardening milestone.

## Vercel + Render + Neon deployment

1. Create a PostgreSQL database in Neon. Copy its connection URL. Keep the password private.
2. In Render, create a Web Service from this repository and use `render.yaml`. Set `DATABASE_URL` to the Neon URL (SQLAlchemy accepts the normal `postgresql://` connection format). Configure SMTP values if you want password-reset emails delivered.
3. Once Render gives you the service URL, set `PUBLIC_ORIGIN` in Render to the Vercel project domain, such as `https://b-records.vercel.app`.
4. Replace `REPLACE-WITH-RENDER-SERVICE` in `vercel.json` with the Render service hostname only, then commit and push.
5. In Vercel, import the repository with the repository root as the project root and the **Other** framework preset. No build command is needed. Deploy; Vercel forwards page, static asset, and API requests to Render under one browser origin.
6. Open the Vercel URL, create an account, and verify `/api/health` returns `{"status":"ok","service":"b-records"}`. The first Render deploy applies the Alembic migration.

This Vercel setup is a reverse-proxy deployment to preserve the prompt's Jinja-rendered pages and same-origin session cookies. Render runs both the rendered pages and API code; Neon stores the data. Never add `DATABASE_URL` or `SECRET_KEY` to Vercel or frontend JavaScript.
