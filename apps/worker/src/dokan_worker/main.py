"""Async Python Redis worker daemon consuming discovery, verification, qualification, and export queues."""
from __future__ import annotations

import asyncio
import json
import logging
import signal
import sys
from typing import Any

from redis import asyncio as aioredis

from leadgen.config import EnvSettings, get_settings
from leadgen.db import create_db_engine, create_session_factory
from leadgen.stages.qualify import QualificationRetryableError

from .processors.discovery import DiscoveryProcessor
from .processors.export import ExportProcessor
from .processors.qualification import QualificationProcessor
from .processors.verification import VerificationProcessor

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [DokanMela Worker] %(levelname)s %(message)s",
)
logger = logging.getLogger(__name__)

QUEUES = (
    "queue:discovery",
    "queue:verification",
    "queue:qualification",
    "queue:export",
)
MAX_JOB_ATTEMPTS = 3


def dispatch_job_sync(
    session_factory: Any,
    settings: EnvSettings,
    queue_name: str,
    envelope: dict[str, Any],
) -> None:
    payload = envelope.get("payload") or {}
    attempt = int(envelope.get("attempts", 0)) + 1
    with session_factory() as session:
        if queue_name == "queue:discovery":
            DiscoveryProcessor(session, settings=settings).process(payload, attempt_number=attempt)
        elif queue_name == "queue:verification":
            VerificationProcessor(session).process(payload, attempt_number=attempt)
        elif queue_name == "queue:qualification":
            QualificationProcessor(session, settings=settings).process(payload, attempt_number=attempt)
        elif queue_name == "queue:export":
            ExportProcessor(session, settings=settings).process(payload)
        else:
            logger.warning("Unknown queue name %s", queue_name)


async def run_worker(settings: EnvSettings | None = None) -> None:
    cfg = settings or get_settings()
    engine = create_db_engine(cfg.database_url)
    session_factory = create_session_factory(engine)
    redis = aioredis.from_url(cfg.redis_url, decode_responses=True)

    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    logger.info("Worker connected to Redis (%s) listening on %s", cfg.redis_url, ", ".join(QUEUES))

    async def requeue_with_backoff(queue_name: str, envelope: dict[str, Any], delay_s: float) -> None:
        await asyncio.sleep(delay_s)
        if not stop_event.is_set():
            await redis.rpush(queue_name, json.dumps(envelope))

    background_retries: set[asyncio.Task[None]] = set()

    try:
        while not stop_event.is_set():
            try:
                item = await redis.blpop(list(QUEUES), timeout=1)
            except Exception as exc:
                logger.error("Redis BLPOP failed: %s", exc)
                await asyncio.sleep(2.0)
                continue

            if item is None:
                continue

            queue_name, raw_json = item
            try:
                envelope = json.loads(raw_json)
            except json.JSONDecodeError:
                logger.error("Invalid JSON job on %s: %s", queue_name, raw_json[:200])
                continue

            job_id = envelope.get("id", "unknown")
            attempts = int(envelope.get("attempts", 0)) + 1
            logger.info("Processing %s job=%s (attempt %d/%d)", queue_name, job_id, attempts, MAX_JOB_ATTEMPTS)

            try:
                await asyncio.to_thread(dispatch_job_sync, session_factory, cfg, queue_name, envelope)
                logger.info("Completed %s job=%s", queue_name, job_id)
            except QualificationRetryableError as exc:
                if attempts < MAX_JOB_ATTEMPTS:
                    envelope["attempts"] = attempts
                    delay = min(30.0, 2.0**attempts)
                    logger.warning("Retrying %s job=%s in %.1fs: %s", queue_name, job_id, delay, exc)
                    task = asyncio.create_task(requeue_with_backoff(queue_name, envelope, delay))
                    background_retries.add(task)
                    task.add_done_callback(background_retries.discard)
                else:
                    logger.error("Exhausted retries for %s job=%s: %s", queue_name, job_id, exc)
            except Exception as exc:
                logger.exception("Failed %s job=%s: %s", queue_name, job_id, exc)
    finally:
        for task in list(background_retries):
            task.cancel()
        await redis.aclose()
        engine.dispose()
        logger.info("Worker shut down cleanly.")


def main() -> None:
    try:
        asyncio.run(run_worker())
    except KeyboardInterrupt:
        sys.exit(0)


if __name__ == "__main__":
    main()
