"""Typer CLI for DokanMela Lead Finder (following lead-generation/src/leadgen/cli.py)."""
from __future__ import annotations

from pathlib import Path

import typer
from sqlalchemy import func, select

from .adapters.overture import iter_places, resolve_release, row_to_business
from .config import PipelineConfig, get_settings, load_pipeline_config
from .db import Lead, SearchJob, create_db_engine, create_session_factory, init_db, seed_db
from .stages.discover import DiscoveryIngestionService
from .stages.export import serialize_csv_header, serialize_csv_rows

app = typer.Typer(help="DokanMela Lead Finder CLI", no_args_is_help=True)


@app.command("init-db")
def init_db_cmd() -> None:
    """Create PostgreSQL enum types and all 15 tables."""
    engine = create_db_engine()
    init_db(engine)
    typer.echo("PostgreSQL schema initialized.")


@app.command("seed")
def seed_cmd() -> None:
    """Seed initial admin user, default settings, and 5 Bangladeshi merchant leads."""
    settings = get_settings()
    engine = create_db_engine(settings.database_url)
    init_db(engine)
    factory = create_session_factory(engine)
    with factory() as session:
        result = seed_db(session, settings)
    typer.echo(
        f"Seeded admin={result['admin_email']} (leads_created={result['leads_created']})"
    )


@app.command("discover-overture")
def discover_overture_cmd(
    config: Path = typer.Option(Path("config.example.yaml"), "--config", "-c", help="Path to config YAML"),
    dry_run: bool = typer.Option(False, "--dry-run", help="Show release & bbox without querying"),
    limit: int = typer.Option(50, "--limit", help="Stop after N matching leads"),
) -> None:
    """Discover storefront businesses for free from Overture Maps S3 Parquet via DuckDB."""
    cfg: PipelineConfig = load_pipeline_config(config)
    release = resolve_release(cfg.overture.release)
    bbox_str = ", ".join(f"{v:.2f}" for v in cfg.overture.bbox)
    typer.echo(f"Overture release: {release} (bbox: {bbox_str})")
    if dry_run:
        typer.echo("Dry run: dataset not queried.")
        return

    engine = create_db_engine()
    init_db(engine)
    factory = create_session_factory(engine)
    matched = []
    for row in iter_places(cfg.overture.bbox, release):
        biz = row_to_business(
            row,
            cfg.scope.category_items(),
            area_labels=cfg.overture.area_labels,
            city=cfg.scope.city,
        )
        if biz is not None and not biz.is_closed and not biz.has_website_listed:
            matched.append(biz)
            if limit and len(matched) >= limit:
                break

    settings = get_settings()
    with factory() as session:
        job = SearchJob(
            category="Overture Maps",
            location=cfg.scope.city,
            keywords=[],
            leadLimit=limit,
            createdById=seed_db(session, settings)["admin_id"],
        )
        session.add(job)
        session.flush()
        summary = DiscoveryIngestionService(session).ingest(
            search_job_id=job.id,
            created_by_id=job.createdById,
            provider_name="OVERTURE",
            businesses=matched,
        )
        session.commit()
    typer.echo(f"Overture ingested: processed={summary.processed}, created={summary.created}, matched={summary.matched}")


@app.command("stats")
def stats_cmd() -> None:
    """Show lead and search job counts in PostgreSQL."""
    engine = create_db_engine()
    factory = create_session_factory(engine)
    with factory() as session:
        total_leads = session.scalar(select(func.count()).select_from(Lead)) or 0
        total_jobs = session.scalar(select(func.count()).select_from(SearchJob)) or 0
    typer.echo(f"Leads: {total_leads}, SearchJobs: {total_jobs}")


@app.command("export")
def export_cmd(out: Path = typer.Option(Path("data/leads.csv"), "--out", "-o")) -> None:
    """Export all leads to a 14-column CSV file."""
    engine = create_db_engine()
    factory = create_session_factory(engine)
    with factory() as session:
        leads = list(session.scalars(select(Lead).order_by(Lead.totalScore.desc())).all())
        content = serialize_csv_header() + serialize_csv_rows(leads)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(content, encoding="utf-8-sig")
    typer.echo(f"Exported {len(leads)} leads to {out}")


if __name__ == "__main__":
    app()
