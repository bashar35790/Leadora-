"""Discovery job routes: /api/v1/discovery/*."""
from __future__ import annotations

import math
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from leadgen.db import JobRun, SearchJob, new_uuid
from leadgen.models import JobStage, JobStatus, JobType

from ..audit import record_audit_log
from ..deps import CurrentUser, get_db, require_member_or_admin
from ..errors import AppError
from ..queue_client import QUEUE_DISCOVERY, build_discovery_job_id, queue_client
from ..serializers import serialize_job_run, serialize_search_job

router = APIRouter(prefix="/api/v1/discovery", tags=["discovery"])


class CreateSearchJobRequest(BaseModel):
    category: str = Field(min_length=2, max_length=100)
    location: str = Field(min_length=2, max_length=100)
    keywords: list[str] = Field(default_factory=list)
    leadLimit: int = Field(default=50, ge=5, le=200)
    requireFacebook: bool = True
    requirePhone: bool = False
    noWebsiteOnly: bool = True
    includeUnknownWebsite: bool = False


def _normalize_keywords(keywords: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for kw in keywords:
        trimmed = kw.strip()
        if trimmed and trimmed.lower() not in seen:
            seen.add(trimmed.lower())
            out.append(trimmed)
    return out


def _validate_uuid(raw_id: str, label: str = "Search job ID") -> str:
    try:
        return str(uuid.UUID(raw_id))
    except ValueError as exc:
        raise AppError(f"{label} must be a valid UUID", 400, "VALIDATION_ERROR") from exc


@router.post("/search", status_code=202)
def create_discovery_search_job(
    body: CreateSearchJobRequest,
    user: CurrentUser = Depends(require_member_or_admin),
    db: Session = Depends(get_db),
):
    job = SearchJob(
        id=new_uuid(),
        category=body.category.strip(),
        location=body.location.strip(),
        keywords=_normalize_keywords(body.keywords),
        leadLimit=body.leadLimit,
        requireFacebook=body.requireFacebook,
        requirePhone=body.requirePhone,
        noWebsiteOnly=body.noWebsiteOnly,
        includeUnknownWebsite=body.includeUnknownWebsite,
        createdById=user.id,
    )
    db.add(job)
    db.flush()

    det_id = build_discovery_job_id(job.id)
    run = JobRun(
        id=new_uuid(),
        searchJobId=job.id,
        jobType=JobType.DISCOVER_BUSINESSES,
        bullmqJobId=det_id,
        status=JobStatus.PENDING,
        attempts=0,
    )
    db.add(run)
    db.commit()

    try:
        enqueued = queue_client.enqueue(
            QUEUE_DISCOVERY,
            job_id=det_id,
            payload={"searchJobId": job.id, "bullmqJobId": det_id},
        )
    except Exception as exc:
        now = datetime.now(timezone.utc)
        job.status = JobStatus.FAILED
        job.stage = JobStage.QUEUED
        job.errorMessage = str(exc)[:2000]
        job.completedAt = now
        run.status = JobStatus.FAILED
        run.finishedAt = now
        run.errorMessage = str(exc)[:2000]
        db.commit()
        raise AppError(
            "Discovery queue is unavailable; the search job was marked failed",
            503,
            "QUEUE_UNAVAILABLE",
        ) from exc

    return {
        "success": True,
        "data": {
            "job": serialize_search_job(job),
            "enqueued": enqueued,
        },
    }


@router.get("/jobs")
def list_discovery_search_jobs(
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=20, ge=1, le=100),
    status: JobStatus | None = None,
    stage: JobStage | None = None,
    user: CurrentUser = Depends(require_member_or_admin),
    db: Session = Depends(get_db),
):
    stmt = select(SearchJob).where(SearchJob.createdById == user.id)
    count_stmt = select(func.count()).select_from(SearchJob).where(SearchJob.createdById == user.id)
    if status is not None:
        stmt = stmt.where(SearchJob.status == status)
        count_stmt = count_stmt.where(SearchJob.status == status)
    if stage is not None:
        stmt = stmt.where(SearchJob.stage == stage)
        count_stmt = count_stmt.where(SearchJob.stage == stage)

    total = db.scalar(count_stmt) or 0
    jobs = list(
        db.scalars(
            stmt.order_by(SearchJob.createdAt.desc())
            .offset((page - 1) * limit)
            .limit(limit)
        ).all()
    )
    total_pages = math.ceil(total / limit) if limit else 0
    return {
        "success": True,
        "data": {
            "jobs": [serialize_search_job(j) for j in jobs],
            "pagination": {
                "total": total,
                "page": page,
                "limit": limit,
                "totalPages": total_pages,
                "hasNextPage": page < total_pages,
                "hasPrevPage": page > 1,
            },
        },
    }


@router.get("/jobs/{job_id}")
def get_discovery_search_job(
    job_id: str,
    user: CurrentUser = Depends(require_member_or_admin),
    db: Session = Depends(get_db),
):
    valid_id = _validate_uuid(job_id)
    job = db.scalar(
        select(SearchJob)
        .options(selectinload(SearchJob.jobRuns), selectinload(SearchJob.createdBy))
        .where(SearchJob.id == valid_id, SearchJob.createdById == user.id)
    )
    if job is None:
        raise AppError("Search job not found", 404, "SEARCH_JOB_NOT_FOUND")
    return {"success": True, "data": {"job": serialize_search_job(job, include_relations=True)}}


@router.post("/jobs/{job_id}/retry", status_code=202)
def retry_discovery_search_job(
    job_id: str,
    request: Request,
    user: CurrentUser = Depends(require_member_or_admin),
    db: Session = Depends(get_db),
):
    valid_id = _validate_uuid(job_id)
    job = db.scalar(
        select(SearchJob)
        .options(selectinload(SearchJob.jobRuns))
        .where(SearchJob.id == valid_id, SearchJob.createdById == user.id)
    )
    if job is None:
        raise AppError("Search job not found", 404, "SEARCH_JOB_NOT_FOUND")

    if job.status not in (JobStatus.FAILED, JobStatus.PARTIAL):
        raise AppError("Only failed or partial search jobs can be retried", 409, "JOB_NOT_RETRYABLE")

    existing_ids = {r.bullmqJobId for r in job.jobRuns}
    run_num = max(2, len(job.jobRuns) + 1)
    det_id = build_discovery_job_id(job.id, run_num)
    while det_id in existing_ids:
        run_num += 1
        det_id = build_discovery_job_id(job.id, run_num)

    job.status = JobStatus.PENDING
    job.stage = JobStage.QUEUED
    job.progress = 0
    job.errorMessage = None
    job.startedAt = None
    job.completedAt = None

    run = JobRun(
        id=new_uuid(),
        searchJobId=job.id,
        jobType=JobType.DISCOVER_BUSINESSES,
        bullmqJobId=det_id,
        status=JobStatus.PENDING,
        attempts=0,
    )
    db.add(run)
    record_audit_log(
        db,
        request=request,
        user_id=user.id,
        action="JOB_RETRIED",
        entity_type="SEARCH_JOB",
        entity_ids=[job.id],
        metadata={"runNumber": run_num, "bullmqJobId": det_id},
    )
    db.commit()

    try:
        enqueued = queue_client.enqueue(
            QUEUE_DISCOVERY,
            job_id=det_id,
            payload={"searchJobId": job.id, "bullmqJobId": det_id, "runNumber": run_num},
        )
    except Exception as exc:
        now = datetime.now(timezone.utc)
        job.status = JobStatus.FAILED
        job.stage = JobStage.QUEUED
        job.errorMessage = str(exc)[:2000]
        job.completedAt = now
        run.status = JobStatus.FAILED
        run.finishedAt = now
        run.errorMessage = str(exc)[:2000]
        db.commit()
        raise AppError(
            "Discovery queue is unavailable; the search job retry was marked failed",
            503,
            "QUEUE_UNAVAILABLE",
        ) from exc

    return {
        "success": True,
        "data": {
            "job": serialize_search_job(job),
            "jobRun": serialize_job_run(run),
            "enqueued": enqueued,
        },
    }
