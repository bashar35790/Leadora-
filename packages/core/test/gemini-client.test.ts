import { describe, expect, it, vi } from 'vitest';
import { GoogleGenAI } from '@google/genai';
import {
  GEMINI_MODEL_PATTERN,
  GeminiClientService,
  GeminiConfigurationError,
  createGeminiClient,
  resolveGeminiApiKey,
  resolveGeminiModel,
} from '../src/providers/ai/gemini-client.js';

const LIVE_ENV: NodeJS.ProcessEnv = {
  GEMINI_MODEL: 'gemini-2.5-flash',
  GEMINI_API_KEY: 'test-key',
};

function fakeSdk(): GoogleGenAI {
  return {} as GoogleGenAI;
}

describe('resolveGeminiModel', () => {
  it('reads the model dynamically with no hardcoded fallback', () => {
    expect(resolveGeminiModel({ GEMINI_MODEL: 'custom-gemini-x' })).toBe(
      'custom-gemini-x'
    );
    expect(() => resolveGeminiModel({})).toThrow(GeminiConfigurationError);
    expect(() => resolveGeminiModel({})).toThrow(
      /GEMINI_MODEL is not configured/i
    );
  });

  it('trims whitespace and strips an optional models/ prefix', () => {
    expect(resolveGeminiModel({ GEMINI_MODEL: '  gemini-2.5-flash  ' })).toBe(
      'gemini-2.5-flash'
    );
    expect(resolveGeminiModel({ GEMINI_MODEL: 'models/gemini-2.5-pro' })).toBe(
      'gemini-2.5-pro'
    );
  });

  it('rejects malformed model identifiers', () => {
    for (const value of [
      'gemini 2.5 flash',
      '../secrets',
      'model!',
      'models/',
      'x'.repeat(200),
    ]) {
      expect(() => resolveGeminiModel({ GEMINI_MODEL: value })).toThrow(
        /not a valid Gemini model identifier/i
      );
    }
  });

  it('accepts realistic Gemini model IDs and rejects whitespace', () => {
    expect(GEMINI_MODEL_PATTERN.test('gemini-2.5-flash')).toBe(true);
    expect(GEMINI_MODEL_PATTERN.test('gemini-3-pro-preview')).toBe(true);
    expect(GEMINI_MODEL_PATTERN.test('gemini 2.5 flash')).toBe(false);
  });
});

describe('resolveGeminiApiKey', () => {
  it('returns the trimmed API key in live mode', () => {
    expect(resolveGeminiApiKey({ GEMINI_API_KEY: '  secret-key  ' })).toBe(
      'secret-key'
    );
  });

  it('throws a clean error when the API key is missing', () => {
    expect(() => resolveGeminiApiKey({})).toThrow(GeminiConfigurationError);
    expect(() => resolveGeminiApiKey({})).toThrow(
      /GEMINI_API_KEY is not configured/i
    );
    expect(() => resolveGeminiApiKey({ GEMINI_API_KEY: '   ' })).toThrow(
      /live mode/i
    );
  });

  it('allows an absent key when explicitly permitted', () => {
    expect(resolveGeminiApiKey({}, { allowMissing: true })).toBeNull();
  });
});

describe('GeminiClientService initialization', () => {
  it('reports unavailable when the model is missing without failing construction', () => {
    const service = new GeminiClientService({
      env: { GEMINI_API_KEY: 'test-key' },
    });

    expect(service.isConfigured).toBe(false);
    expect(service.isUnavailable).toBe(true);
    expect(() => service.model).toThrow(/GEMINI_MODEL is not configured/i);
  });

  it('re-resolves the model on every access', () => {
    const env: NodeJS.ProcessEnv = { ...LIVE_ENV };
    const service = new GeminiClientService({
      env,
      sdkFactory: fakeSdk,
    });

    expect(service.model).toBe('gemini-2.5-flash');
    env.GEMINI_MODEL = 'gemini-3-pro-preview';
    expect(service.model).toBe('gemini-3-pro-preview');
  });

  it('throws a clean error when GEMINI_API_KEY is missing in live mode', () => {
    const sdkFactory = vi.fn(fakeSdk);
    const service = new GeminiClientService({
      env: { GEMINI_MODEL: 'gemini-2.5-flash' },
      sdkFactory,
    });

    expect(service.mockMode).toBe(false);
    expect(service.hasApiKey).toBe(false);
    expect(() => service.getClient()).toThrow(GeminiConfigurationError);
    expect(() => service.getClient()).toThrow(
      /GEMINI_API_KEY is not configured/i
    );
    expect(sdkFactory).not.toHaveBeenCalled();
  });

  it('constructs in mock mode without a key but refuses a live client', () => {
    const sdkFactory = vi.fn(fakeSdk);
    const service = new GeminiClientService({
      env: {
        GEMINI_MODEL: 'gemini-2.5-flash',
        USE_MOCK_PROVIDERS: 'true',
      },
      sdkFactory,
    });

    expect(service.mockMode).toBe(true);
    expect(service.hasApiKey).toBe(false);
    expect(() => service.getClient()).toThrow(/mock AI provider/i);
    expect(sdkFactory).not.toHaveBeenCalled();
  });

  it('creates the SDK client lazily and caches it', () => {
    const sdk = fakeSdk();
    const sdkFactory = vi.fn(() => sdk);
    const service = new GeminiClientService({
      env: { ...LIVE_ENV, GEMINI_API_KEY: '  secret-key  ' },
      sdkFactory,
    });

    expect(sdkFactory).not.toHaveBeenCalled();
    expect(service.getClient()).toBe(sdk);
    expect(service.getClient()).toBe(sdk);
    expect(sdkFactory).toHaveBeenCalledTimes(1);
    expect(sdkFactory).toHaveBeenCalledWith('secret-key');
  });

  it('initializes the official Google GenAI client by default', () => {
    const service = new GeminiClientService({ env: { ...LIVE_ENV } });

    expect(service.getClient()).toBeInstanceOf(GoogleGenAI);
  });
});

describe('createGeminiClient', () => {
  it('returns an eagerly created SDK client', () => {
    const sdk = fakeSdk();
    const sdkFactory = vi.fn(() => sdk);

    expect(createGeminiClient({ env: { ...LIVE_ENV }, sdkFactory })).toBe(sdk);
    expect(sdkFactory).toHaveBeenCalledWith('test-key');
  });

  it('throws when live credentials are missing', () => {
    expect(() =>
      createGeminiClient({ env: { GEMINI_MODEL: 'gemini-2.5-flash' } })
    ).toThrow(/GEMINI_API_KEY is not configured/i);
  });
});
