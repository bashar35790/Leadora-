import { AiProviderError, classifyAiProviderError } from './ai.interface.js';

export interface OpenAiCompatibleChatOptions {
  providerName: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRateLimitRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

interface OpenAiChatResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }> | null;
      refusal?: string | null;
    };
  }>;
  error?: { message?: string; type?: string; code?: string | number };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function buildOpenAiChatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

function readContent(payload: OpenAiChatResponse): string | null {
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    const joined = content
      .map(part => (typeof part.text === 'string' ? part.text : ''))
      .join('')
      .trim();
    return joined || null;
  }
  return null;
}

/**
 * Shared OpenAI-compatible chat-completions client used by Grok and the
 * generic env-configured provider. Throws classified `AiProviderError`s.
 */
export async function callOpenAiCompatibleChat(
  options: OpenAiCompatibleChatOptions
): Promise<{ content: string; raw: unknown }> {
  const { providerName, baseUrl, apiKey, model, systemPrompt, userPrompt } =
    options;
  if (!baseUrl.trim() || !apiKey.trim() || !model.trim()) {
    throw new AiProviderError(
      `${providerName} is missing required base URL, API key, or model configuration`,
      'CONFIG',
      { providerName }
    );
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const timeoutMs = Math.max(1, options.timeoutMs ?? 30_000);
  const maxRetries = Math.max(0, Math.trunc(options.maxRateLimitRetries ?? 2));
  const baseBackoffMs = Math.max(0, options.baseBackoffMs ?? 500);
  const maxBackoffMs = Math.max(baseBackoffMs, options.maxBackoffMs ?? 4000);
  const url = buildOpenAiChatCompletionsUrl(baseUrl);
  let attempt = 0;

  for (;;) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey.trim()}`,
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: model.trim(),
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.2,
          response_format: { type: 'json_object' },
        }),
        signal: controller.signal,
      });

      const bodyText = await response.text();
      let payload: OpenAiChatResponse = {};
      try {
        payload = bodyText ? (JSON.parse(bodyText) as OpenAiChatResponse) : {};
      } catch {
        payload = {};
      }

      if (!response.ok) {
        const message =
          payload.error?.message ??
          bodyText.slice(0, 300) ??
          `HTTP ${response.status}`;
        if (response.status === 429) {
          throw new AiProviderError(
            `${providerName} quota or rate limit exceeded: ${message}`,
            'QUOTA',
            { providerName, status: 429 }
          );
        }
        if (response.status >= 400 && response.status < 500) {
          throw new AiProviderError(
            `${providerName} rejected the request (${response.status}): ${message}`,
            'BAD_REQUEST',
            { providerName, status: response.status }
          );
        }
        throw new AiProviderError(
          `${providerName} server error (${response.status}): ${message}`,
          'SERVER',
          { providerName, status: response.status }
        );
      }

      if (payload.error) {
        const code =
          typeof payload.error.code === 'number'
            ? payload.error.code
            : undefined;
        if (code && code >= 400 && code < 500 && code !== 429) {
          throw new AiProviderError(
            `${providerName} rejected the request: ${payload.error.message ?? payload.error.type ?? 'unknown error'}`,
            'BAD_REQUEST',
            { providerName, status: code, rawResponse: payload }
          );
        }
        throw new AiProviderError(
          `${providerName} provider error: ${payload.error.message ?? payload.error.type ?? 'unknown error'}`,
          code === 429 ? 'QUOTA' : 'SERVER',
          { providerName, status: code, rawResponse: payload }
        );
      }

      const content = readContent(payload);
      if (!content) {
        throw new AiProviderError(
          `${providerName} returned an empty response content`,
          'SCHEMA_INVALID',
          { providerName, rawResponse: payload }
        );
      }

      return { content, raw: payload };
    } catch (error) {
      const classified = classifyAiProviderError(error, providerName);
      if (classified.kind === 'QUOTA' && attempt < maxRetries) {
        const delay = Math.min(maxBackoffMs, baseBackoffMs * 2 ** attempt);
        attempt += 1;
        await sleep(delay);
        continue;
      }
      throw classified;
    } finally {
      clearTimeout(timer);
    }
  }
}
