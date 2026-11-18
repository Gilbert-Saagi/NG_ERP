FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv/b-records
COPY pyproject.toml ./
COPY app ./app
RUN pip install --no-cache-dir .
COPY migrations ./migrations
COPY alembic.ini ./
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
