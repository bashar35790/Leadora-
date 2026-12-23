FROM python:3.12-slim

ARG INSTALL_PLAYWRIGHT=false
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    ENABLE_BROWSER_INSPECTION=false

WORKDIR /app

COPY packages/leadgen /app/packages/leadgen
COPY apps/worker /app/apps/worker

RUN pip install --no-cache-dir -e /app/packages/leadgen -e /app/apps/worker && \
    if [ "$INSTALL_PLAYWRIGHT" = "true" ]; then \
      pip install --no-cache-dir playwright && \
      playwright install chromium --with-deps || true; \
    fi

CMD ["python", "-m", "dokan_worker.main"]
