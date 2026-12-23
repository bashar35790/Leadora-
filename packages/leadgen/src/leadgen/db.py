"""SQLAlchemy 2.0 ORM models (15 tables matching Prisma schema.prisma) and DB lifecycle."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

import bcrypt
from sqlalchemy import (
    Boolean,
    DateTime,
    Enum as SqlEnum,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    TypeDecorator,
    UniqueConstraint,
    create_engine,
    select,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, sessionmaker


class StringArray(TypeDecorator):
    """Uses native PostgreSQL TEXT[] in Postgres and JSON array in SQLite tests."""

    impl = JSON
    cache_ok = True

    def load_dialect_impl(self, dialect):
        if dialect.name == "postgresql":
            return dialect.type_descriptor(ARRAY(String))
        return dialect.type_descriptor(JSON())

from .config import EnvSettings, get_settings
from .models import (
    ContactType,
    JobStage,
    JobStatus,
    JobType,
    LeadStatus,
    QualificationStatus,
    Role,
    VerificationStatus,
    WebsiteStatus,
)
from .phone import normalize_bd_phone
from .text_utils import normalize_business_name


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_uuid() -> str:
    return str(uuid.uuid4())


def normalize_sqlalchemy_url(database_url: str) -> str:
    """Convert Prisma-style postgresql:// URLs to SQLAlchemy psycopg v3 URLs."""
    url = database_url.strip()
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://") :]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://") :]
    # Strip Prisma-specific ?schema=public query param for psycopg compatibility
    if "?schema=" in url:
        base, _, query = url.partition("?")
        parts = [p for p in query.split("&") if not p.startswith("schema=")]
        url = f"{base}?{'&'.join(parts)}" if parts else base
    return url


class Base(DeclarativeBase):
    pass


# Note: Enum names and table/column names match Prisma's PostgreSQL schema 1:1
# so both existing Prisma-migrated databases and fresh Python-created databases work seamlessly.
RoleSql = SqlEnum(Role, name="Role", create_type=True)
LeadStatusSql = SqlEnum(LeadStatus, name="LeadStatus", create_type=True)
WebsiteStatusSql = SqlEnum(WebsiteStatus, name="WebsiteStatus", create_type=True)
QualificationStatusSql = SqlEnum(QualificationStatus, name="QualificationStatus", create_type=True)
VerificationStatusSql = SqlEnum(VerificationStatus, name="VerificationStatus", create_type=True)
ContactTypeSql = SqlEnum(ContactType, name="ContactType", create_type=True)
JobTypeSql = SqlEnum(JobType, name="JobType", create_type=True)
JobStatusSql = SqlEnum(JobStatus, name="JobStatus", create_type=True)
JobStageSql = SqlEnum(JobStage, name="JobStage", create_type=True)


class User(Base):
    __tablename__ = "User"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    email: Mapped[str] = mapped_column(String, unique=True, nullable=False)
    passwordHash: Mapped[str] = mapped_column(String, nullable=False)
    name: Mapped[str] = mapped_column(String, nullable=False)
    role: Mapped[Role] = mapped_column(RoleSql, default=Role.MEMBER, nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    searchJobs: Mapped[list["SearchJob"]] = relationship(back_populates="createdBy")
    leads: Mapped[list["Lead"]] = relationship(back_populates="createdBy", cascade="all, delete-orphan")
    exportLogs: Mapped[list["ExportHistory"]] = relationship(back_populates="createdBy")
    notes: Mapped[list["LeadNote"]] = relationship(back_populates="user")
    activityLogs: Mapped[list["ActivityLog"]] = relationship(back_populates="user")


class SearchJob(Base):
    __tablename__ = "SearchJob"
    __table_args__ = (
        Index("SearchJob_status_createdAt_idx", "status", "createdAt"),
        Index("SearchJob_stage_idx", "stage"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    status: Mapped[JobStatus] = mapped_column(JobStatusSql, default=JobStatus.PENDING, nullable=False)
    stage: Mapped[JobStage] = mapped_column(JobStageSql, default=JobStage.QUEUED, nullable=False)
    category: Mapped[str] = mapped_column(String, nullable=False)
    location: Mapped[str] = mapped_column(String, nullable=False)
    keywords: Mapped[list[str]] = mapped_column(StringArray(), default=list, nullable=False)
    leadLimit: Mapped[int] = mapped_column(Integer, default=50, nullable=False)
    requireFacebook: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    requirePhone: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    noWebsiteOnly: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    includeUnknownWebsite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    progress: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    totalFound: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    qualifiedCount: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    errorMessage: Mapped[str | None] = mapped_column(Text, nullable=True)
    startedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    createdById: Mapped[str] = mapped_column(ForeignKey("User.id"), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    createdBy: Mapped["User"] = relationship(back_populates="searchJobs")
    jobRuns: Mapped[list["JobRun"]] = relationship(back_populates="searchJob", cascade="all, delete-orphan")
    leads: Mapped[list["SearchJobLead"]] = relationship(back_populates="searchJob", cascade="all, delete-orphan")


class JobRun(Base):
    __tablename__ = "JobRun"
    __table_args__ = (
        UniqueConstraint("searchJobId", "bullmqJobId", name="JobRun_searchJobId_bullmqJobId_key"),
        Index("JobRun_bullmqJobId_idx", "bullmqJobId"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    searchJobId: Mapped[str] = mapped_column(ForeignKey("SearchJob.id", ondelete="CASCADE"), nullable=False)
    jobType: Mapped[JobType] = mapped_column(JobTypeSql, nullable=False)
    bullmqJobId: Mapped[str] = mapped_column(String, nullable=False)
    status: Mapped[JobStatus] = mapped_column(JobStatusSql, default=JobStatus.PENDING, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    errorMessage: Mapped[str | None] = mapped_column(Text, nullable=True)
    errorStack: Mapped[str | None] = mapped_column(Text, nullable=True)
    startedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finishedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    searchJob: Mapped["SearchJob"] = relationship(back_populates="jobRuns")


class SearchJobLead(Base):
    __tablename__ = "SearchJobLead"
    __table_args__ = (
        UniqueConstraint("searchJobId", "leadId", name="SearchJobLead_searchJobId_leadId_key"),
        Index("SearchJobLead_leadId_idx", "leadId"),
        Index("SearchJobLead_searchJobId_idx", "searchJobId"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    searchJobId: Mapped[str] = mapped_column(ForeignKey("SearchJob.id", ondelete="CASCADE"), nullable=False)
    leadId: Mapped[str] = mapped_column(ForeignKey("Lead.id", ondelete="CASCADE"), nullable=False)
    isNew: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    discoveredAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    searchJob: Mapped["SearchJob"] = relationship(back_populates="leads")
    lead: Mapped["Lead"] = relationship(back_populates="searchJobs")


class Lead(Base):
    __tablename__ = "Lead"
    __table_args__ = (
        UniqueConstraint("createdById", "osmId", name="Lead_createdById_osmId_key"),
        UniqueConstraint("createdById", "facebookUrl", name="Lead_createdById_facebookUrl_key"),
        UniqueConstraint("createdById", "normalizedDomain", name="Lead_createdById_normalizedDomain_key"),
        UniqueConstraint("createdById", "normalizedPhone", name="Lead_createdById_normalizedPhone_key"),
        Index("Lead_createdById_idx", "createdById"),
        Index("Lead_createdById_totalScore_idx", "createdById", "totalScore"),
        Index("Lead_createdById_status_idx", "createdById", "status"),
        Index("Lead_normalizedName_city_idx", "normalizedName", "city"),
        Index("Lead_totalScore_idx", "totalScore"),
        Index("Lead_status_idx", "status"),
        Index("Lead_websiteStatus_idx", "websiteStatus"),
        Index("Lead_qualificationStatus_idx", "qualificationStatus"),
        Index("Lead_firstDiscoveredByJobId_idx", "firstDiscoveredByJobId"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    businessName: Mapped[str] = mapped_column(String, nullable=False)
    normalizedName: Mapped[str] = mapped_column(String, nullable=False)
    category: Mapped[str] = mapped_column(String, nullable=False)
    location: Mapped[str] = mapped_column(String, nullable=False)
    address: Mapped[str | None] = mapped_column(String, nullable=True)
    city: Mapped[str | None] = mapped_column(String, nullable=True)
    status: Mapped[LeadStatus] = mapped_column(LeadStatusSql, default=LeadStatus.NEW, nullable=False)
    createdById: Mapped[str | None] = mapped_column(ForeignKey("User.id", ondelete="CASCADE"), nullable=True)
    firstDiscoveredByJobId: Mapped[str | None] = mapped_column(String, nullable=True)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    osmId: Mapped[str | None] = mapped_column(String, nullable=True)
    qualificationStatus: Mapped[QualificationStatus] = mapped_column(
        QualificationStatusSql, default=QualificationStatus.PENDING, nullable=False
    )

    facebookUrl: Mapped[str | None] = mapped_column(String, nullable=True)
    facebookPageId: Mapped[str | None] = mapped_column(String, nullable=True)
    hasActiveFacebook: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    websiteUrl: Mapped[str | None] = mapped_column(String, nullable=True)
    normalizedDomain: Mapped[str | None] = mapped_column(String, nullable=True)
    websiteStatus: Mapped[WebsiteStatus] = mapped_column(WebsiteStatusSql, default=WebsiteStatus.UNKNOWN, nullable=False)
    websiteCheckedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    normalizedPhone: Mapped[str | None] = mapped_column(String, nullable=True)
    totalScore: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    createdBy: Mapped["User | None"] = relationship(back_populates="leads")
    searchJobs: Mapped[list["SearchJobLead"]] = relationship(back_populates="lead", cascade="all, delete-orphan")
    contacts: Mapped[list["LeadContact"]] = relationship(back_populates="lead", cascade="all, delete-orphan")
    sources: Mapped[list["LeadSource"]] = relationship(back_populates="lead", cascade="all, delete-orphan")
    scoreBreakdown: Mapped["LeadScore | None"] = relationship(back_populates="lead", uselist=False, cascade="all, delete-orphan")
    aiQualification: Mapped["AiQualification | None"] = relationship(back_populates="lead", uselist=False, cascade="all, delete-orphan")
    notes: Mapped[list["LeadNote"]] = relationship(back_populates="lead", cascade="all, delete-orphan")
    exportLogs: Mapped[list["ExportLeadItem"]] = relationship(back_populates="lead", cascade="all, delete-orphan")


class LeadContact(Base):
    __tablename__ = "LeadContact"
    __table_args__ = (
        UniqueConstraint("leadId", "type", "value", name="LeadContact_leadId_type_value_key"),
        Index("LeadContact_leadId_idx", "leadId"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    leadId: Mapped[str] = mapped_column(ForeignKey("Lead.id", ondelete="CASCADE"), nullable=False)
    type: Mapped[ContactType] = mapped_column(ContactTypeSql, nullable=False)
    value: Mapped[str] = mapped_column(String, nullable=False)
    verificationStatus: Mapped[VerificationStatus] = mapped_column(
        VerificationStatusSql, default=VerificationStatus.UNVERIFIED, nullable=False
    )
    sourceUrl: Mapped[str] = mapped_column(String, nullable=False)
    extractedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    lead: Mapped["Lead"] = relationship(back_populates="contacts")


class LeadSource(Base):
    __tablename__ = "LeadSource"
    __table_args__ = (
        Index("LeadSource_leadId_provider_idx", "leadId", "provider"),
        Index("LeadSource_externalId_idx", "externalId"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    leadId: Mapped[str] = mapped_column(ForeignKey("Lead.id", ondelete="CASCADE"), nullable=False)
    provider: Mapped[str] = mapped_column(String, nullable=False)
    externalId: Mapped[str | None] = mapped_column(String, nullable=True)
    sourceUrl: Mapped[str | None] = mapped_column(String, nullable=True)
    metadata_: Mapped[dict[str, Any] | None] = mapped_column("metadata", JSON, nullable=True)
    collectedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    refreshAfter: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    lead: Mapped["Lead"] = relationship(back_populates="sources")


class LeadScore(Base):
    __tablename__ = "LeadScore"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    leadId: Mapped[str] = mapped_column(ForeignKey("Lead.id", ondelete="CASCADE"), unique=True, nullable=False)
    activeFacebookScore: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    noWebsiteScore: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    phoneAvailableScore: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    emailAvailableScore: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    productActivityScore: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    onlineOrderingScore: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    totalScore: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    calculatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    lead: Mapped["Lead"] = relationship(back_populates="scoreBreakdown")


class AiQualification(Base):
    __tablename__ = "AiQualification"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    leadId: Mapped[str] = mapped_column(ForeignKey("Lead.id", ondelete="CASCADE"), unique=True, nullable=False)
    businessSummary: Mapped[str] = mapped_column(Text, nullable=False)
    identifiedProducts: Mapped[list[str]] = mapped_column(StringArray(), default=list, nullable=False)
    hasProductShowcase: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    productEvidenceSnippet: Mapped[str | None] = mapped_column(Text, nullable=True)
    productEvidenceUrl: Mapped[str | None] = mapped_column(String, nullable=True)
    hasOnlineOrdering: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    orderingEvidenceSnippet: Mapped[str | None] = mapped_column(Text, nullable=True)
    orderingEvidenceUrl: Mapped[str | None] = mapped_column(String, nullable=True)
    dokanMelaFitPitch: Mapped[str] = mapped_column(Text, nullable=False)
    recommendedOutreach: Mapped[str] = mapped_column(Text, nullable=False)
    outreachLanguage: Mapped[str] = mapped_column(String, default="bn", nullable=False)
    providerName: Mapped[str | None] = mapped_column(String, nullable=True)
    modelName: Mapped[str | None] = mapped_column(String, nullable=True)
    evidenceHash: Mapped[str | None] = mapped_column(String, nullable=True)
    rawModelResponse: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    qualifiedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    lead: Mapped["Lead"] = relationship(back_populates="aiQualification")


class LeadNote(Base):
    __tablename__ = "LeadNote"
    __table_args__ = (Index("LeadNote_leadId_createdAt_idx", "leadId", "createdAt"),)

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    leadId: Mapped[str] = mapped_column(ForeignKey("Lead.id", ondelete="CASCADE"), nullable=False)
    userId: Mapped[str] = mapped_column(ForeignKey("User.id"), nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    lead: Mapped["Lead"] = relationship(back_populates="notes")
    user: Mapped["User"] = relationship(back_populates="notes")


class ActivityLog(Base):
    __tablename__ = "ActivityLog"
    __table_args__ = (
        Index("ActivityLog_entityType_entityId_idx", "entityType", "entityId"),
        Index("ActivityLog_createdAt_idx", "createdAt"),
        Index("ActivityLog_userId_idx", "userId"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    userId: Mapped[str | None] = mapped_column(ForeignKey("User.id", ondelete="SET NULL"), nullable=True)
    action: Mapped[str] = mapped_column(String, nullable=False)
    entityType: Mapped[str] = mapped_column(String, nullable=False)
    entityId: Mapped[str] = mapped_column(String, nullable=False)
    metadata_: Mapped[dict[str, Any] | None] = mapped_column("metadata", JSON, nullable=True)
    ipAddress: Mapped[str | None] = mapped_column(String, nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    user: Mapped["User | None"] = relationship(back_populates="activityLogs")


class ExportHistory(Base):
    __tablename__ = "ExportHistory"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    spreadsheetId: Mapped[str] = mapped_column(String, nullable=False)
    sheetName: Mapped[str] = mapped_column(String, nullable=False)
    totalExported: Mapped[int] = mapped_column(Integer, nullable=False)
    createdById: Mapped[str] = mapped_column(ForeignKey("User.id"), nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    createdBy: Mapped["User"] = relationship(back_populates="exportLogs")
    exportedLeads: Mapped[list["ExportLeadItem"]] = relationship(back_populates="exportHistory", cascade="all, delete-orphan")


class ExportLeadItem(Base):
    __tablename__ = "ExportLeadItem"
    __table_args__ = (UniqueConstraint("exportId", "leadId", name="ExportLeadItem_exportId_leadId_key"),)

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    exportId: Mapped[str] = mapped_column(ForeignKey("ExportHistory.id", ondelete="CASCADE"), nullable=False)
    leadId: Mapped[str] = mapped_column(ForeignKey("Lead.id", ondelete="CASCADE"), nullable=False)
    exportedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    exportHistory: Mapped["ExportHistory"] = relationship(back_populates="exportedLeads")
    lead: Mapped["Lead"] = relationship(back_populates="exportLogs")


class SearchKeyword(Base):
    __tablename__ = "SearchKeyword"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_uuid)
    keyword: Mapped[str] = mapped_column(String, unique=True, nullable=False)
    category: Mapped[str] = mapped_column(String, nullable=False)
    suggestedBy: Mapped[str] = mapped_column(String, default="SYSTEM", nullable=False)
    usageCount: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class AppSetting(Base):
    __tablename__ = "AppSetting"

    key: Mapped[str] = mapped_column(String, primary_key=True)
    value: Mapped[Any] = mapped_column(JSON, nullable=False)
    updatedById: Mapped[str | None] = mapped_column(String, nullable=True)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


# ---------------------------------------------------------------------------
# Engine / Session Helpers & Initialization
# ---------------------------------------------------------------------------

def create_db_engine(database_url: str | None = None) -> Engine:
    settings = get_settings()
    raw_url = database_url or settings.database_url
    return create_engine(normalize_sqlalchemy_url(raw_url), pool_pre_ping=True)


def create_session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def init_db(engine: Engine) -> None:
    """Create all PostgreSQL enum types and 15 tables idempotently."""
    Base.metadata.create_all(bind=engine)


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=10)).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    if not password_hash:
        return False
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except ValueError:
        return False


def seed_db(session: Session, settings: EnvSettings | None = None) -> dict[str, Any]:
    """Seed initial admin user, AppSettings, and 5 Bangladeshi merchant leads.

    Strictly aborts in production if the default seed password is still configured.
    """
    cfg = settings or get_settings()
    if cfg.node_env == "production" and cfg.seed_admin_password == "change-me-in-production":
        raise RuntimeError(
            "CRITICAL SECURITY ERROR: Cannot seed default admin password in production environment. "
            "Set a strong SEED_ADMIN_PASSWORD."
        )

    admin_email = cfg.seed_admin_email.strip().lower()
    admin_user = session.scalar(select(User).where(User.email == admin_email))
    if admin_user is None:
        admin_user = User(
            id=new_uuid(),
            email=admin_email,
            name="DokanMela Administrator",
            passwordHash=hash_password(cfg.seed_admin_password),
            role=Role.ADMIN,
        )
        session.add(admin_user)
        session.flush()
    else:
        admin_user.role = Role.ADMIN
        admin_user.name = "DokanMela Administrator"

    for key, val in [
        ("outreachLanguage", "bn"),
        ("sheetsConfig", {"spreadsheetId": "", "defaultSheetName": "Leads"}),
    ]:
        existing_setting = session.get(AppSetting, key)
        if existing_setting is None:
            session.add(AppSetting(key=key, value=val, updatedById=admin_user.id))
        else:
            existing_setting.value = val
            existing_setting.updatedById = admin_user.id

    now = utcnow()
    mock_leads = [
        {
            "businessName": "আড়ং বুটিক ও হ্যান্ডিক্রাফটস",
            "category": "Clothing & Boutique",
            "city": "Dhaka",
            "location": "Dhanmondi, Dhaka, Bangladesh",
            "address": "House 42, Road 27, Dhanmondi, Dhaka 1209",
            "status": LeadStatus.NEW,
            "facebookUrl": "https://facebook.com/aarongbd",
            "facebookPageId": "100234567890123",
            "hasActiveFacebook": True,
            "websiteStatus": WebsiteStatus.NO_WEBSITE_FOUND,
            "phone": "01711001122",
            "email": "sales@aarong-crafts.local",
            "score": (20, 30, 15, 15, 10, 10, 100),
            "ai": {
                "businessSummary": "Traditional and contemporary Bangladeshi boutique showcasing handcrafted sarees, kurtis, and home décor with an active Facebook customer base.",
                "identifiedProducts": ["Jamdani Saree", "Silk Kurti", "Handmade Jewellery", "Clay Home Décor"],
                "hasProductShowcase": True,
                "productEvidenceSnippet": "Weekly live Facebook sessions showcasing new Eid collection with direct inbox ordering.",
                "productEvidenceUrl": "https://facebook.com/aarongbd/posts/101",
                "hasOnlineOrdering": True,
                "orderingEvidenceSnippet": "Orders accepted via Facebook inbox message and bKash merchant payment.",
                "orderingEvidenceUrl": "https://facebook.com/aarongbd/about",
                "dokanMelaFitPitch": "High volume of Facebook inbox orders causes lost sales and manual order tracking chaos during festival seasons. DokanMela provides an instant branded storefront with local bKash/Nagad checkout.",
                "recommendedOutreach": "ইনবক্সে অর্ডার সামলাতে হিমশিম খাচ্ছেন? আপনার বুটিকের জন্য নিজস্ব ব্র্যান্ডেড ই-কমার্স ওয়েবসাইট চালু করুন মাত্র ১০ মিনিটে।",
                "outreachLanguage": "bn",
            },
        },
        {
            "businessName": "মায়া কসমেটিকস ও বিউটি কেয়ার",
            "category": "Cosmetics & Skincare",
            "city": "Chattogram",
            "location": "GEC Circle, Chattogram, Bangladesh",
            "address": "Central Plaza, 2nd Floor, GEC Circle, Chattogram",
            "status": LeadStatus.REVIEWED,
            "facebookUrl": "https://facebook.com/mayacosmetics.ctg",
            "facebookPageId": "100567890123456",
            "hasActiveFacebook": True,
            "websiteStatus": WebsiteStatus.NO_WEBSITE_FOUND,
            "phone": "01819887766",
            "email": "maya.skincare.ctg@gmail.com",
            "score": (20, 30, 15, 15, 10, 0, 90),
            "ai": {
                "businessSummary": "Imported Korean and herbal skincare retailer operating a bustling retail shop in Chattogram and promoting heavily through Facebook video tutorials.",
                "identifiedProducts": ["Korean Sunscreen", "Snail Mucin Serum", "Whitening Cream"],
                "hasProductShowcase": True,
                "productEvidenceSnippet": "Regular photo uploads of authentic Korean skincare packages with price inquiries in comments.",
                "productEvidenceUrl": "https://facebook.com/mayacosmetics.ctg/photos",
                "hasOnlineOrdering": False,
                "orderingEvidenceSnippet": None,
                "orderingEvidenceUrl": None,
                "dokanMelaFitPitch": "Skincare shoppers demand product authenticity and ingredients lists. A dedicated DokanMela store establishes consumer trust over casual Facebook pages.",
                "recommendedOutreach": "কসমেটিকসের অথেন্টিসিটি বাড়াতে এবং দ্রুত ডেলিভারি নিশ্চিত করতে আপনার স্কিনকেয়ার শপের জন্য চালু করুন নিজস্ব ওয়েবসাইট।",
                "outreachLanguage": "bn",
            },
        },
        {
            "businessName": "পাখির বাসা গিফট কর্নার",
            "category": "Gifts & Souvenirs",
            "city": "Sylhet",
            "location": "Zindabazar, Sylhet, Bangladesh",
            "address": "City Center Mall, Zindabazar, Sylhet",
            "status": LeadStatus.NEW,
            "facebookUrl": "https://facebook.com/pakhirbasa.sylhet",
            "facebookPageId": "100890123456789",
            "hasActiveFacebook": True,
            "websiteStatus": WebsiteStatus.NO_WEBSITE_FOUND,
            "phone": "01912445566",
            "email": None,
            "score": (20, 30, 15, 0, 10, 0, 75),
            "ai": {
                "businessSummary": "Customized birthday gifts, acrylic customized frames, and Sylheti souvenirs sold primarily to diaspora families sending gifts to Sylhet.",
                "identifiedProducts": ["Custom Acrylic Photo Frames", "Handmade Chocolate Baskets", "Sylhet Tea Gift Boxes"],
                "hasProductShowcase": True,
                "productEvidenceSnippet": "Daily customer review photos and customized gifts showcased in Facebook albums.",
                "productEvidenceUrl": "https://facebook.com/pakhirbasa.sylhet/reviews",
                "hasOnlineOrdering": False,
                "orderingEvidenceSnippet": None,
                "orderingEvidenceUrl": None,
                "dokanMelaFitPitch": "Expatriates ordering gifts for families in Sylhet need seamless international card and mobile wallet checkout, which DokanMela provides out of the box.",
                "recommendedOutreach": "প্রবাসী ক্রেতাদের কাছ থেকে সরাসরি উপহারের অর্ডার নিতে চান? সহজে তৈরি করুন আপনার গিফট শপ ওয়েবসাইট।",
                "outreachLanguage": "bn",
            },
        },
        {
            "businessName": "রয়েল ফুটওয়্যার অ্যান্ড লেদার",
            "category": "Shoes & Footwear",
            "city": "Dhaka",
            "location": "Elephant Road, Dhaka, Bangladesh",
            "address": "Shop 14, Royal Plaza, Elephant Road, Dhaka",
            "status": LeadStatus.CONTACTED,
            "facebookUrl": "https://facebook.com/royalfootwear.bd",
            "facebookPageId": "100345678901234",
            "hasActiveFacebook": True,
            "websiteStatus": WebsiteStatus.UNKNOWN,
            "phone": "01611332211",
            "email": "contact@royalfootwear.local",
            "score": (20, 10, 15, 15, 10, 0, 70),
            "ai": {
                "businessSummary": "Local genuine leather shoe manufacturer and retailer offering formal men shoes, sandals, and belts with nationwide cash-on-delivery.",
                "identifiedProducts": ["Leather Loafers", "Formal Oxford Shoes", "Pure Leather Belts"],
                "hasProductShowcase": True,
                "productEvidenceSnippet": "Video reviews showcasing sole flexibility and leather grain with size chart in description.",
                "productEvidenceUrl": "https://facebook.com/royalfootwear.bd/videos",
                "hasOnlineOrdering": False,
                "orderingEvidenceSnippet": None,
                "orderingEvidenceUrl": None,
                "dokanMelaFitPitch": "Footwear requires clear size selectors, return policies, and stock inventory tracking that Facebook comments cannot handle reliably.",
                "recommendedOutreach": "জুতার সাইজ নির্বাচন ও স্টক ট্র্যাকিং নিয়ে ঝামেলা? ডকানমেলা দিয়ে পেয়ে যান অটোমেটেড ইনভেন্টরি ও সাইজ অপশন সমৃদ্ধ ই-কমার্স স্টোর।",
                "outreachLanguage": "bn",
            },
        },
        {
            "businessName": "স্বপ্ন জুয়েলার্স ও গোল্ড হাউস",
            "category": "Jewelry & Accessories",
            "city": "Rajshahi",
            "location": "Shaheb Bazar, Rajshahi, Bangladesh",
            "address": "Gold Market, Shaheb Bazar, Rajshahi",
            "status": LeadStatus.NEW,
            "facebookUrl": "https://facebook.com/swapnojewellers.raj",
            "facebookPageId": "100456789012345",
            "hasActiveFacebook": True,
            "websiteUrl": "https://swapnojewellers.com.bd",
            "normalizedDomain": "swapnojewellers.com.bd",
            "websiteStatus": WebsiteStatus.HAS_WEBSITE,
            "phone": "01715998877",
            "email": None,
            "score": (20, 0, 15, 0, 10, 0, 45),
            "ai": {
                "businessSummary": "Traditional gold and bridal jewelry house with physical showroom and active Facebook showcase, already operating an informational website.",
                "identifiedProducts": ["22K Gold Bridal Set", "Diamond Nose Pin", "Gold Plated Bangle"],
                "hasProductShowcase": True,
                "productEvidenceSnippet": "Regular photo updates of gold ornaments with Hallmark verification markings.",
                "productEvidenceUrl": "https://facebook.com/swapnojewellers.raj/posts/55",
                "hasOnlineOrdering": False,
                "orderingEvidenceSnippet": None,
                "orderingEvidenceUrl": None,
                "dokanMelaFitPitch": "Merchant already has an informational site, but lacks full e-commerce transactional checkout for ready-to-wear ornaments.",
                "recommendedOutreach": "Take your existing jewelry brand to the next level with integrated online payment and courier tracking.",
                "outreachLanguage": "en",
            },
        },
    ]

    created_count = 0
    for item in mock_leads:
        norm_phone = normalize_bd_phone(item["phone"])
        existing = session.scalar(
            select(Lead).where(
                Lead.createdById == admin_user.id,
                (Lead.facebookUrl == item["facebookUrl"]) | (Lead.normalizedPhone == norm_phone),
            )
        )
        if existing is None:
            fb, no_site, ph, em, prod, ord_, total = item["score"]
            lead = Lead(
                id=new_uuid(),
                createdById=admin_user.id,
                businessName=item["businessName"],
                normalizedName=normalize_business_name(item["businessName"]),
                category=item["category"],
                city=item["city"],
                location=item["location"],
                address=item["address"],
                status=item["status"],
                qualificationStatus=QualificationStatus.QUALIFIED,
                facebookUrl=item["facebookUrl"],
                facebookPageId=item["facebookPageId"],
                hasActiveFacebook=item["hasActiveFacebook"],
                websiteUrl=item.get("websiteUrl"),
                normalizedDomain=item.get("normalizedDomain"),
                websiteStatus=item["websiteStatus"],
                websiteCheckedAt=now,
                normalizedPhone=norm_phone,
                totalScore=total,
            )
            session.add(lead)
            session.flush()
            session.add(
                LeadScore(
                    id=new_uuid(),
                    leadId=lead.id,
                    activeFacebookScore=fb,
                    noWebsiteScore=no_site,
                    phoneAvailableScore=ph,
                    emailAvailableScore=em,
                    productActivityScore=prod,
                    onlineOrderingScore=ord_,
                    totalScore=total,
                    calculatedAt=now,
                )
            )
            ai_data = item["ai"]
            session.add(
                AiQualification(
                    id=new_uuid(),
                    leadId=lead.id,
                    businessSummary=ai_data["businessSummary"],
                    identifiedProducts=ai_data["identifiedProducts"],
                    hasProductShowcase=ai_data["hasProductShowcase"],
                    productEvidenceSnippet=ai_data["productEvidenceSnippet"],
                    productEvidenceUrl=ai_data["productEvidenceUrl"],
                    hasOnlineOrdering=ai_data["hasOnlineOrdering"],
                    orderingEvidenceSnippet=ai_data["orderingEvidenceSnippet"],
                    orderingEvidenceUrl=ai_data["orderingEvidenceUrl"],
                    dokanMelaFitPitch=ai_data["dokanMelaFitPitch"],
                    recommendedOutreach=ai_data["recommendedOutreach"],
                    outreachLanguage=ai_data["outreachLanguage"],
                    providerName="seed",
                    modelName="seed",
                    qualifiedAt=now,
                )
            )
            if norm_phone:
                session.add(
                    LeadContact(
                        id=new_uuid(),
                        leadId=lead.id,
                        type=ContactType.PHONE,
                        value=norm_phone,
                        verificationStatus=VerificationStatus.VERIFIED,
                        sourceUrl=item["facebookUrl"],
                        extractedAt=now,
                    )
                )
            if item.get("email"):
                session.add(
                    LeadContact(
                        id=new_uuid(),
                        leadId=lead.id,
                        type=ContactType.EMAIL,
                        value=item["email"],
                        verificationStatus=VerificationStatus.UNVERIFIED,
                        sourceUrl=item["facebookUrl"],
                        extractedAt=now,
                    )
                )
            session.add(
                LeadSource(
                    id=new_uuid(),
                    leadId=lead.id,
                    provider="FACEBOOK_DISCOVERY",
                    externalId=item["facebookPageId"],
                    sourceUrl=item["facebookUrl"],
                    metadata_={"category": item["category"], "city": item["city"]},
                    collectedAt=now,
                )
            )
            created_count += 1

    session.commit()
    return {"admin_email": admin_email, "admin_id": admin_user.id, "leads_created": created_count}
