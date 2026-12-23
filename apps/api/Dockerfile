FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    API_PORT=5000

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*

COPY packages/leadgen /app/packages/leadgen
COPY apps/api /app/apps/api

RUN pip install --no-cache-dir -e /app/packages/leadgen -e /app/apps/api

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:5000/health || exit 1

CMD ["uvicorn", "dokan_api.main:app", "--host", "0.0.0.0", "--port", "5000"]
