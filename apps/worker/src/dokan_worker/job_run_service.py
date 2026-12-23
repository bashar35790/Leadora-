"""JobRun lifecycle tracking helper for worker processors."""
from __future__ import annotations

import traceback
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from leadgen.db import JobRun, new_uuid
from leadgen.models import JobStatus, JobType


class JobRunService:
    def __init__(self, session: Session) -> None:
        self.session = session

    def mark_started(
        self,
        *,
        search_job_id: str,
        job_type: JobType,
        bullmq_job_id: str,
        attempt_number: int = 1,
        now: datetime | None = None,
    ) -> JobRun:
        dt = now or datetime.now(timezone.utc)
        run = self.session.scalar(
            select(JobRun).where(
                JobRun.searchJobId == search_job_id,
                JobRun.bullmqJobId == bullmq_job_id,
            )
        )
        if run is None:
            run = JobRun(
                id=new_uuid(),
                searchJobId=search_job_id,
                jobType=job_type,
                bullmqJobId=bullmq_job_id,
                status=JobStatus.ACTIVE,
                attempts=attempt_number,
                startedAt=dt,
            )
            self.session.add(run)
        else:
            run.status = JobStatus.ACTIVE
            run.attempts = max(run.attempts, attempt_number)
            run.errorMessage = None
            run.errorStack = None
            if run.startedAt is None:
                run.startedAt = dt
        self.session.flush()
        return run

    def mark_completed(
        self, *, search_job_id: str, bullmq_job_id: str, now: datetime | None = None
    ) -> None:
        dt = now or datetime.now(timezone.utc)
        run = self.session.scalar(
            select(JobRun).where(
                JobRun.searchJobId == search_job_id,
                JobRun.bullmqJobId == bullmq_job_id,
            )
        )
        if run is not None:
            run.status = JobStatus.COMPLETED
            run.finishedAt = dt
            self.session.flush()

    def mark_failed(
        self,
        *,
        search_job_id: str,
        bullmq_job_id: str,
        error: Exception,
        now: datetime | None = None,
    ) -> None:
        dt = now or datetime.now(timezone.utc)
        run = self.session.scalar(
            select(JobRun).where(
                JobRun.searchJobId == search_job_id,
                JobRun.bullmqJobId == bullmq_job_id,
            )
        )
        if run is not None:
            run.status = JobStatus.FAILED
            run.errorMessage = str(error)[:2000]
            run.errorStack = traceback.format_exc()[:4000]
            run.finishedAt = dt
            self.session.flush()
