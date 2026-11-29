# FloodIQ — Backend (FastAPI) container
# Demo default is SQLite (offline). For cloud, set DATABASE_PATH to a mounted
# volume, or run the Postgres profile in docker-compose and point the app at it
# (see DEPLOYMENT.md — Postgres support is a documented migration path).
FROM python:3.11-slim

WORKDIR /app

# System deps kept minimal; scikit-learn/pandas wheels are prebuilt.
RUN pip install --no-cache-dir --upgrade pip

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Train the flood-likelihood model at build time so the artifact ships in the image.
RUN python train_model.py || echo "Model training skipped (dataset missing at build)"

ENV OFFLINE_MODE=true \
    DATABASE_PATH=/data/floodiq.db

# Persist the SQLite DB outside the container layer.
VOLUME ["/data"]

EXPOSE 8000
CMD ["sh", "-c", "uvicorn api:app --host 0.0.0.0 --port ${PORT:-8000}"]
