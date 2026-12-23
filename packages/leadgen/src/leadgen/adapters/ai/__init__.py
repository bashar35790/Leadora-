"""AI qualification provider adapters and fallback chain."""
from .base import (
    QUALIFICATION_RESPONSE_JSON_SCHEMA,
    QUALIFICATION_SYSTEM_INSTRUCTION,
    AiProviderError,
    AiProviderErrorKind,
    AiQualificationProvider,
    assert_no_hallucinated_contacts,
    build_qualification_prompt,
    parse_ai_response_json,
    validate_provider_output,
)
from .chain import AiProviderChain, AiProviderChainOutcome
from .gemini import GeminiProvider
from .grok import GrokProvider
from .mock_ai import MockAiQualificationProvider
from .openai_compat import OpenAiCompatibleProvider

__all__ = [
    "AiProviderChain",
    "AiProviderChainOutcome",
    "AiProviderError",
    "AiProviderErrorKind",
    "AiQualificationProvider",
    "GeminiProvider",
    "GrokProvider",
    "MockAiQualificationProvider",
    "OpenAiCompatibleProvider",
    "QUALIFICATION_RESPONSE_JSON_SCHEMA",
    "QUALIFICATION_SYSTEM_INSTRUCTION",
    "assert_no_hallucinated_contacts",
    "build_qualification_prompt",
    "parse_ai_response_json",
    "validate_provider_output",
]
