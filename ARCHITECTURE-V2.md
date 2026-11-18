# B-records v2 architecture note

## Decisions

- **Backend and database:** Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2.0 in synchronous mode, psycopg 3, PostgreSQL 16, and Alembic. Synchronous SQL keeps request and transaction code straightforward for this workload; database access will remain behind services so async can be introduced if measured load requires it. Persist money and measured quantities with `NUMERIC`, and calendar dates with `DATE`.
- **Frontend:** Server-rendered Jinja2 pages, one responsive CSS file, and small native ES modules. The service worker and IndexedDB layer will treat local data as a cache and outbox; PostgreSQL remains authoritative. Broiler and layer engines, routes, schemas, templates, and tables stay separate. Shared code contains only infrastructure and genuinely shared records.
- **Identity and tenant security:** Argon2 password hashes; secure, HttpOnly, SameSite=Lax cookie sessions with CSRF protection; farm membership and batch-scoped worker access. Money-free worker projections are enforced in backend schemas/services before data reaches templates or sync payloads.
- **Offline records and sync:** Client-generated UUIDv7 IDs, IndexedDB cache and ordered outbox, idempotent push operations, per-farm pull cursors, field-level merges, explicit conflicts, and soft deletes. Each module's Python engine is authoritative online; an independent JavaScript mirror enables offline preview and is compared through shared golden fixtures.
- **Exports and charts:** openpyxl and python-docx for online owner/manager exports; browser print for PDF to avoid a server-side rendering dependency. Small inline SVG charts have no charting dependency.
- **Deployment and operations:** Docker Compose runs the app and PostgreSQL locally. Environment configuration uses pydantic-settings. Ruff, mypy, pytest, and real-Postgres tests are part of release checks. Keep the requested Vercel/Render/Neon services: Vercel is the public same-origin reverse proxy, Render runs FastAPI/Jinja and the API, and Neon is PostgreSQL. This retains server-rendered pages and secure same-origin cookie sessions without exposing database secrets in browser code.

## Changes from the current implementation

The current code is a dependency-free HTTP server with SQLite and a browser app that syncs a single active batch and local-storage keys. It is being replaced by the versioned FastAPI application, tenant accounts, normalized module tables, and an offline outbox. The previous static Vercel + SQLite/Render split is replaced by a Vercel proxy to the Render web service, with Neon as the cloud source of truth. The legacy HTML is retained at `legacy/reference/B-records.html` until its data and formulas have been captured in fixtures; it will not remain the production application.

## Reference check / open blocker

The supplied rebuild prompt describes a reference `B-records.html` of roughly 433 KB and 8,400 lines. The repository's `backend/app/B-records.html` is about 104 KB and 1,196 lines. Since the prompt says to stop and ask when its formulas and the reference disagree, this architecture note is complete, but module engines and golden fixtures should wait until the intended full reference file is supplied or confirmed as unnecessary.
