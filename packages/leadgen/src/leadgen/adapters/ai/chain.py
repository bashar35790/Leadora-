"""AI provider fallback chain with cooldowns, call pacing, and bad-request halt."""
from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass, field

from ...budget import ProviderQuota
from ...config import EnvSettings, get_settings
from ...models import QualificationInput, QualificationProviderOutput
from .base import AiProviderError, AiProviderErrorKind, AiQualificationProvider
from .gemini import GeminiProvider
from .grok import GrokProvider
from .mock_ai import MockAiQualificationProvider
from .openai_compat import OpenAiCompatibleProvider


@dataclass
class AiAttemptRecord:
    provider_name: str
    status: str  # SUCCESS | SKIPPED_COOLDOWN | FAILED
    error_kind: str | None = None
    message: str | None = None


@dataclass
class AiProviderChainOutcome:
    ok: bool
    reason: str | None = None  # BAD_REQUEST | ALL_FAILED
    message: str = ""
    result: QualificationProviderOutput | None = None
    provider_name: str | None = None
    model_name: str | None = None
    bug: AiProviderError | None = None
    attempts: list[AiAttemptRecord] = field(default_factory=list)


def create_configured_ai_providers(
    settings: EnvSettings | None = None,
    *,
    quota: ProviderQuota | None = None,
) -> list[AiQualificationProvider]:
    cfg = settings or get_settings()
    if cfg.use_mock_providers:
        return [MockAiQualificationProvider()]

    order = [item.strip().lower() for item in cfg.ai_provider_order.split(",") if item.strip()]
    providers: list[AiQualificationProvider] = []
    seen: set[str] = set()

    for token in order:
        if token in seen:
            continue
        seen.add(token)
        if token == "gemini":
            if cfg.gemini_api_key and cfg.gemini_model:
                providers.append(
                    GeminiProvider(api_key=cfg.gemini_api_key, model=cfg.gemini_model, quota=quota)
                )
        elif token in ("grok", "xai"):
            if cfg.xai_api_key and cfg.xai_model and cfg.xai_base_url:
                providers.append(
                    GrokProvider(
                        api_key=cfg.xai_api_key,
                        model=cfg.xai_model,
                        base_url=cfg.xai_base_url,
                        quota=quota,
                    )
                )
        elif token in ("openai_compat", "openai", (cfg.openai_compat_name or "").lower()):
            if (
                cfg.openai_compat_name
                and cfg.openai_compat_base_url
                and cfg.openai_compat_api_key
                and cfg.openai_compat_model
            ):
                providers.append(
                    OpenAiCompatibleProvider(
                        provider_name=cfg.openai_compat_name,
                        api_key=cfg.openai_compat_api_key,
                        base_url=cfg.openai_compat_base_url,
                        model=cfg.openai_compat_model,
                        quota=quota,
                    )
                )
    return providers


class AiProviderChain:
    def __init__(
        self,
        *,
        providers: list[AiQualificationProvider] | None = None,
        quota: ProviderQuota | None = None,
        settings: EnvSettings | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.settings = settings or get_settings()
        self.quota = quota
        self.providers = (
            providers
            if providers is not None
            else create_configured_ai_providers(self.settings, quota=self.quota)
        )
        self._sleep = sleep
        self._call_delay_s = max(0.0, self.settings.ai_call_delay_ms / 1000.0)

    def qualify(self, input_data: QualificationInput) -> AiProviderChainOutcome:
        if not self.providers:
            return AiProviderChainOutcome(
                ok=False,
                reason="ALL_FAILED",
                message="No AI providers are configured with credentials and model IDs.",
            )

        attempts: list[AiAttemptRecord] = []
        called_count = 0

        for provider in self.providers:
            pname = provider.provider_name
            if self.quota is not None and self.quota.is_in_cooldown(pname):
                attempts.append(AiAttemptRecord(provider_name=pname, status="SKIPPED_COOLDOWN"))
                continue

            if called_count > 0 and self._call_delay_s > 0:
                self._sleep(self._call_delay_s)
            called_count += 1

            try:
                output = provider.qualify(input_data)
                attempts.append(AiAttemptRecord(provider_name=pname, status="SUCCESS"))
                return AiProviderChainOutcome(
                    ok=True,
                    result=output,
                    provider_name=output.providerName,
                    model_name=output.modelName,
                    attempts=attempts,
                )
            except AiProviderError as exc:
                attempts.append(
                    AiAttemptRecord(
                        provider_name=pname,
                        status="FAILED",
                        error_kind=exc.kind.value,
                        message=str(exc),
                    )
                )
                if exc.kind == AiProviderErrorKind.BAD_REQUEST:
                    return AiProviderChainOutcome(
                        ok=False,
                        reason="BAD_REQUEST",
                        message=str(exc),
                        bug=exc,
                        attempts=attempts,
                    )
                if exc.kind == AiProviderErrorKind.QUOTA and self.quota is not None:
                    self.quota.set_cooldown(pname)
            except Exception as exc:
                attempts.append(
                    AiAttemptRecord(
                        provider_name=pname,
                        status="FAILED",
                        error_kind="UNEXPECTED",
                        message=str(exc),
                    )
                )

        return AiProviderChainOutcome(
            ok=False,
            reason="ALL_FAILED",
            message="All configured AI qualification providers failed.",
            attempts=attempts,
        )
