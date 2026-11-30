# FloodIQ — Full-Stack Container (FastAPI backend + static-exported Next.js frontend)
# Works as a single web service on Render/Fly/Railway or inside docker-compose.
FROM node:22-slim AS frontend-builder

WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./

ENV NEXT_STATIC_EXPORT=true \
    NEXT_PUBLIC_API_URL=same-origin
RUN npm run build

FROM python:3.11-slim

WORKDIR /app

# System deps kept minimal; scikit-learn/pandas wheels are prebuilt.
RUN pip install --no-cache-dir --upgrade pip

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .
COPY --from=frontend-builder /frontend/out ./frontend_out

# Train the flood-likelihood model at build time so the artifact ships in the image.
RUN python train_model.py || echo "Model training skipped (dataset missing at build)"

RUN mkdir -p /data

ENV OFFLINE_MODE=true \
    DATABASE_PATH=/data/floodiq.db

# Persist the SQLite DB outside the container layer.
VOLUME ["/data"]

EXPOSE 8000
CMD ["sh", "-c", "uvicorn api:app --host 0.0.0.0 --port ${PORT:-8000}"]
