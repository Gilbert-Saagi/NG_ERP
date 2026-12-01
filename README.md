# SAAGI Farm Records

SAAGI is an offline-capable farm records workspace for broilers, layers, breeders, pigs, and goats.

## Shared farm records

- The new interface is the default at `/` and is also available at `/successor`. It saves raw unit, daily, event, and ledger records to IndexedDB first, then syncs them to PostgreSQL.
- Changes made by another farm member are fetched when the app opens, when it returns to the foreground, and every 20 seconds while it is open.
- Every shared record stores the last editor and update time for debugging.
- The first farm member creates an account at `/register`. From Home, choose **Share farm** to create a one-use invitation link that expires after seven days. A new or existing user can create an account or sign in from that link to join the same farm.
- Invitees receive the worker role. Workers can enter daily and health/event records; they cannot edit unit setup or view money records.
- The previous screens remain temporarily reachable at `/classic` and `/broilers` while their workflows are migrated into the new interface. They are not used by the successor UI.

## Run locally

Use Python 3.12, configure `DATABASE_URL` for PostgreSQL, and run the migrations before starting the app:

~~~powershell
pip install .
alembic upgrade head
uvicorn app.main:app --reload
~~~

Open <http://localhost:8000>. The first migration creates the account and farm tables; later migrations create shared record storage.

## Deployment

The hosted architecture uses Render for the FastAPI service, PostgreSQL for shared records, and Vercel as a same-origin proxy. Configure `DATABASE_URL`, `SECRET_KEY`, and `PUBLIC_ORIGIN` in Render. The Render start command applies migrations before starting Uvicorn.

The Render service currently uses the free plan and sleeps after inactivity. The first request after sleep waits for the service to wake; an always-on plan avoids that delay.

## Reference

`legacy/reference/B-records.html` is retained as the source for the original broiler and layer calculations. Formula parity is being migrated in later implementation phases.
