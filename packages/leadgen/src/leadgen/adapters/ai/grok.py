"""xAI Grok qualification provider configured via XAI_API_KEY, XAI_BASE_URL, XAI_MODEL."""
from __future__ import annotations

import time
from collections.abc import Callable

import httpx

from ...budget import ProviderQuota
from .openai_compat import OpenAiCompatibleProvider


class GrokProvider(OpenAiCompatibleProvider):
    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        base_url: str = "https://api.x.ai/v1",
        http_client: httpx.Client | None = None,
        quota: ProviderQuota | None = None,
        max_429_retries: int = 1,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        super().__init__(
            provider_name="grok",
            api_key=api_key,
            base_url=base_url,
            model=model,
            http_client=http_client,
            quota=quota,
            max_429_retries=max_429_retries,
            sleep=sleep,
        )
