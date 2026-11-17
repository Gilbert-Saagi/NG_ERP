# B-records ERP

The app keeps the original broiler and layer workflows while separating the page, styles, calculations, shared UI, and Python persistence layer.

## Run locally

With Python 3.10 or newer, run from the repository root:

```powershell
python -m backend.server
```

Then open `http://127.0.0.1:8000`. The server uses only Python's standard library and creates `data/b_records.sqlite3` automatically. Set `B_RECORDS_DB`, `B_RECORDS_HOST`, or `B_RECORDS_PORT` to change the database path or listener.

## Project layout

- `backend/server.py` serves the app and its JSON API.
- `backend/records.py` owns SQLite persistence for the active batch and app library/settings.
- `frontend/batches/broilers/index.html` is the app page.
- `frontend/batches/broilers/app.css` contains app styles.
- `frontend/batches/broilers/engines.js` contains broiler and layer calculations.
- `frontend/batches/broilers/app.js` contains shared app behavior and screens.

The browser retains its local/Android save as an offline fallback. When served by the Python app, the active batch, saved batch library, and app settings also sync to SQLite.
