"""Generic OpenAI-compatible chat completions qualification provider (used by Grok and OPENAI_COMPAT_*)."""
from __future__ import annotations

import time
from collections.abc import Callable
from typing import Any

import httpx

from ...budget import ProviderQuota
from ...models import QualificationInput, QualificationProviderOutput
from .base import (
    QUALIFICATION_SYSTEM_INSTRUCTION,
    AiProviderError,
    AiProviderErrorKind,
    build_qualification_prompt,
    parse_ai_response_json,
    validate_provider_output,
)


class OpenAiCompatibleProvider:
    def __init__(
        self,
        *,
        provider_name: str,
        api_key: str,
        base_url: str,
        model: str,
        http_client: httpx.Client | None = None,
        quota: ProviderQuota | None = None,
        max_429_retries: int = 1,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        if not provider_name.strip() or not api_key.strip() or not base_url.strip() or not model.strip():
            raise ValueError("provider_name, api_key, base_url, and model are required")
        self.provider_name = provider_name.strip().lower()
        self.name = self.provider_name.upper()
        self.api_key = api_key.strip()
        self.base_url = base_url.strip().rstrip("/")
        self.model_name = model.strip()
        self._client = http_client or httpx.Client(timeout=30.0)
        self.quota = quota
        self.max_429_retries = max(0, max_429_retries)
        self._sleep = sleep

    def qualify(self, input_data: QualificationInput) -> QualificationProviderOutput:
        if self.quota is not None:
            q_res = self.quota.consume(self.provider_name)
            if not q_res.allowed:
                raise AiProviderError(
                    f"{self.provider_name} daily quota exhausted",
                    AiProviderErrorKind.QUOTA,
                    provider_name=self.provider_name,
                    status_code=429,
                )

        endpoint = (
            self.base_url
            if self.base_url.endswith("/chat/completions")
            else f"{self.base_url}/chat/completions"
        )
        payload: dict[str, Any] = {
            "model": self.model_name,
            "temperature": 0.2,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": QUALIFICATION_SYSTEM_INSTRUCTION},
                {"role": "user", "content": build_qualification_prompt(input_data)},
            ],
        }
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

        for attempt in range(self.max_429_retries + 1):
            try:
                resp = self._client.post(endpoint, headers=headers, json=payload)
            except httpx.TimeoutException as exc:
                raise AiProviderError(
                    f"{self.provider_name} request timed out: {exc}",
                    AiProviderErrorKind.TIMEOUT,
                    provider_name=self.provider_name,
                ) from exc
            except httpx.HTTPError as exc:
                raise AiProviderError(
                    f"{self.provider_name} network error: {exc}",
                    AiProviderErrorKind.NETWORK,
                    provider_name=self.provider_name,
                ) from exc

            if resp.status_code == 429:
                if attempt < self.max_429_retries:
                    self._sleep(min(4.0, 1.0 * (2**attempt)))
                    continue
                raise AiProviderError(
                    f"{self.provider_name} rate limit exceeded (429): {resp.text[:300]}",
                    AiProviderErrorKind.QUOTA,
                    provider_name=self.provider_name,
                    status_code=429,
                )

            if resp.status_code >= 500:
                raise AiProviderError(
                    f"{self.provider_name} server error ({resp.status_code}): {resp.text[:300]}",
                    AiProviderErrorKind.SERVER,
                    provider_name=self.provider_name,
                    status_code=resp.status_code,
                )

            if resp.status_code >= 400:
                raise AiProviderError(
                    f"{self.provider_name} bad request ({resp.status_code}): {resp.text[:300]}",
                    AiProviderErrorKind.BAD_REQUEST,
                    provider_name=self.provider_name,
                    status_code=resp.status_code,
                )

            data = resp.json() or {}
            choices = data.get("choices") or []
            content = ((choices[0].get("message") or {}).get("content") or "") if choices else ""
            parsed = parse_ai_response_json(content, self.provider_name)
            return validate_provider_output(
                parsed,
                input_data,
                self.provider_name,
                self.model_name,
                {"provider": self.provider_name, "model": self.model_name, "response": parsed},
            )

        raise AiProviderError(
            f"{self.provider_name} retries exhausted",
            AiProviderErrorKind.QUOTA,
            provider_name=self.provider_name,
            status_code=429,
        )
