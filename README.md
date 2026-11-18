# B-records ERP

The app is a static frontend with a Python JSON API. For production, host the frontend on Vercel, the API on Render, and use Neon PostgreSQL for persistence. Local development still works with SQLite and Python 3.10+.

## Local development

```powershell
python -m backend.server
```

Open `http://127.0.0.1:8000`. Without `DATABASE_URL`, the backend creates `data/b_records.sqlite3` locally.

## Deploy

### 1. Neon database

Create a Neon project and copy its pooled PostgreSQL connection string. Set it as `DATABASE_URL` on Render. Treat this value as a secret; do not put it in the frontend.

### 2. Render API

Create a **Web Service** from this repository, using the included `render.yaml` (or enter these values manually):

- Runtime: Python
- Build command: `pip install -r requirements.txt`
- Start command: `python -m backend.server`
- Health check path: `/api/health`
- Environment: `DATABASE_URL` = Neon connection string; `FRONTEND_ORIGINS` = the Vercel URL, e.g. `https://your-app.vercel.app` (comma-separated if using multiple frontend domains)

After deploy, check `https://<your-render-service>/api/health` and copy the service origin.

### 3. Vercel frontend

Import the repository into Vercel and set **Root Directory** to `frontend`. It is a static site, so no build command is required. Before deploying, set `window.B_RECORDS_API_URL` in `frontend/config.js` to your Render service origin, e.g. `https://b-records-api.onrender.com` (no trailing slash). Commit this URL and redeploy. The API origin is public; database credentials stay only in Render.

If you change the Vercel domain, update Render's `FRONTEND_ORIGINS` value and redeploy the Render service so browser requests pass CORS checks.

## Project layout

- `frontend/index.html` is the Vercel entry page, with app assets in `frontend/batches/broilers/`.
- `frontend/config.js` configures the public Render API origin.
- `backend/server.py` serves the JSON API and local development page.
- `backend/records.py` stores data in Neon PostgreSQL when `DATABASE_URL` is set, otherwise SQLite locally.
- `render.yaml` configures the Render service.
