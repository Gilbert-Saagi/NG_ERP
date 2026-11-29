# SAAGI Poultry Management

SAAGI is a minimal poultry flock register for broilers, layers, and breeders. The current workspace uses a dark green theme and saves flock setup records in the browser on the current device. Sign-in and cloud sync are intentionally paused while the production workflows are being rebuilt from `legacy/reference/B-records.html`.

## Current flock register

- Filter the register by broiler, layer, or breeder.
- Create a flock with its type, name, placement date, starting bird count, and house or pen.
- See the active flock and starting bird totals at a glance.
- Records stay in this browser’s IndexedDB. They are not yet synced to Neon or shared between devices.
- Open a broiler batch to use Today, Batch Setup, Feed Program, Daily Record, Medication Log, Operational Costs, Sales, and Batch Report.

## Run locally

Use Python 3.12. Install the project with `pip install .`, configure `DATABASE_URL` for PostgreSQL, and start the app:

```powershell
alembic upgrade head
uvicorn app.main:app --reload
```

Open <http://localhost:8000>. PostgreSQL remains available for the backend and later account/sync work. Docker Compose is also provided for a local PostgreSQL instance.

## Deployment

The deployed architecture uses Render for the FastAPI service, Neon for PostgreSQL, and Vercel as a same-origin proxy. The Vercel project imports this repository at its root with the **Other** framework preset. `vercel.json` forwards all paths to the Render web service. Keep database credentials and `SECRET_KEY` in Render only.

The Render start command applies Alembic migrations before starting Uvicorn. `/api/health` checks the database connection.

## Reference system

`legacy/reference/B-records.html` is retained as a reference for the older offline broiler and layer workflows. Broiler entries currently save locally; the layer and breeder workspaces and their production records remain to be migrated.
