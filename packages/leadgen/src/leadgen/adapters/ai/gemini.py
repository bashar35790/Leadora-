"""Google Gemini qualification provider using env-configured GEMINI_API_KEY and GEMINI_MODEL."""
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

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta"


class GeminiProvider:
    name = "GEMINI"
    provider_name = "gemini"

    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        http_client: httpx.Client | None = None,
        quota: ProviderQuota | None = None,
        max_429_retries: int = 1,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        if not api_key.strip() or not model.strip():
            raise ValueError("GEMINI_API_KEY and GEMINI_MODEL are required for GeminiProvider")
        self.api_key = api_key.strip()
        cleaned_model = model.strip()
        self.model_name = cleaned_model[len("models/") :] if cleaned_model.startswith("models/") else cleaned_model
        self._client = http_client or httpx.Client(timeout=30.0)
        self.quota = quota
        self.max_429_retries = max(0, max_429_retries)
        self._sleep = sleep

    def qualify(self, input_data: QualificationInput) -> QualificationProviderOutput:
        if self.quota is not None:
            q_res = self.quota.consume(self.provider_name)
            if not q_res.allowed:
                raise AiProviderError(
                    "Gemini daily quota exhausted",
                    AiProviderErrorKind.QUOTA,
                    provider_name=self.provider_name,
                    status_code=429,
                )

        url = f"{GEMINI_API_BASE}/models/{self.model_name}:generateContent"
        payload: dict[str, Any] = {
            "systemInstruction": {"parts": [{"text": QUALIFICATION_SYSTEM_INSTRUCTION}]},
            "contents": [{"role": "user", "parts": [{"text": build_qualification_prompt(input_data)}]}],
            "generationConfig": {
                "temperature": 0.2,
                "responseMimeType": "application/json",
            },
        }

        for attempt in range(self.max_429_retries + 1):
            try:
                resp = self._client.post(url, params={"key": self.api_key}, json=payload)
            except httpx.TimeoutException as exc:
                raise AiProviderError(
                    f"Gemini request timed out: {exc}",
                    AiProviderErrorKind.TIMEOUT,
                    provider_name=self.provider_name,
                ) from exc
            except httpx.HTTPError as exc:
                raise AiProviderError(
                    f"Gemini network error: {exc}",
                    AiProviderErrorKind.NETWORK,
                    provider_name=self.provider_name,
                ) from exc

            if resp.status_code == 429:
                if attempt < self.max_429_retries:
                    self._sleep(min(4.0, 1.0 * (2**attempt)))
                    continue
                raise AiProviderError(
                    f"Gemini quota/rate limit exceeded (429): {resp.text[:300]}",
                    AiProviderErrorKind.QUOTA,
                    provider_name=self.provider_name,
                    status_code=429,
                )

            if resp.status_code >= 500:
                raise AiProviderError(
                    f"Gemini server error ({resp.status_code}): {resp.text[:300]}",
                    AiProviderErrorKind.SERVER,
                    provider_name=self.provider_name,
                    status_code=resp.status_code,
                )

            if resp.status_code >= 400:
                raise AiProviderError(
                    f"Gemini bad request ({resp.status_code}): {resp.text[:300]}",
                    AiProviderErrorKind.BAD_REQUEST,
                    provider_name=self.provider_name,
                    status_code=resp.status_code,
                )

            data = resp.json() or {}
            candidates = data.get("candidates") or []
            parts = ((candidates[0].get("content") or {}).get("parts") or []) if candidates else []
            text = (parts[0].get("text") or "") if parts else ""
            parsed = parse_ai_response_json(text, self.provider_name)
            return validate_provider_output(
                parsed,
                input_data,
                self.provider_name,
                self.model_name,
                {"provider": self.provider_name, "model": self.model_name, "response": parsed},
            )

        raise AiProviderError("Gemini retries exhausted", AiProviderErrorKind.QUOTA, provider_name=self.provider_name, status_code=429)
