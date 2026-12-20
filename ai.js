// AI chat providers for /ai. Uses native fetch (Node 18+) so no extra npm
// dependency is needed. Supports Google Gemini (free AI Studio key), Groq,
// OpenRouter, and any OpenAI-compatible endpoint via AI_BASE_URL.

const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const GEMINI_API_REVISION = '2026-05-20';

const DEFAULT_MODELS = Object.freeze({
  gemini: 'gemini-helium',
  groq: 'openai/gpt-oss-20b',
  openrouter: 'openrouter/free',
  openai: 'gpt-4o-mini',
});

const DEFAULT_BASE_URLS = Object.freeze({
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
});

const PROVIDER_ALIASES = {
  gemini: 'gemini',
  google: 'gemini',
  'google-gemini': 'gemini',
  'google-ai': 'gemini',
  groq: 'groq',
  openrouter: 'openrouter',
  'open-router': 'openrouter',
  openai: 'openai',
  'openai-compatible': 'openai',
  compatible: 'openai',
  custom: 'openai',
};

const PROVIDER_LABELS = {
  gemini: 'Google Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  openai: 'OpenAI-compatible',
};

class AiError extends Error {
  constructor(message, { code = 'ai', status = null, detail = '' } = {}) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.status = status;
    this.detail = detail || message;
  }
}

function cleanSecret(value) {
  return String(value || '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim();
}

function normalizeProviderName(value) {
  const key = String(value || '')
    .trim()
    .toLowerCase();
  if (!key) return '';
  return PROVIDER_ALIASES[key] || '';
}

function resolveProvider(settings = {}) {
  const rawProvider = String(settings.provider || '').trim();
  const explicit = normalizeProviderName(rawProvider);
  if (rawProvider && !explicit) {
    return {
      error: `Unknown \`AI_PROVIDER\` “${rawProvider.slice(0, 40)}”. Use \`gemini\`, \`groq\`, \`openrouter\`, or \`openai\`.`,
    };
  }
  if (explicit) return { provider: explicit };

  const apiKey = cleanSecret(settings.apiKey);
  if (String(settings.baseUrl || '').trim()) return { provider: 'openai' };
  if (/^gsk_/i.test(apiKey)) return { provider: 'groq' };
  if (/^sk-or-/i.test(apiKey)) return { provider: 'openrouter' };
  return { provider: 'gemini' };
}

function resolveModel(provider, model) {
  return (
    String(model || '').trim() ||
    DEFAULT_MODELS[provider] ||
    DEFAULT_MODELS.openai
  );
}

function resolveBaseUrl(provider, baseUrl) {
  const raw = String(baseUrl || '').trim();
  const base = raw || DEFAULT_BASE_URLS[provider] || DEFAULT_BASE_URLS.openai;
  return base.replace(/\/+$/, '');
}

function providerLabel(provider) {
  return PROVIDER_LABELS[provider] || provider;
}

function errorDetail(data, fallbackText) {
  const candidates = Array.isArray(data) ? data : [data];
  for (const item of candidates) {
    if (!item) continue;
    if (typeof item === 'string' && item.trim()) return item.trim();
    if (typeof item !== 'object') continue;
    const err = item.error;
    if (typeof err === 'string' && err.trim()) return err.trim();
    if (err && typeof err === 'object') {
      if (typeof err.message === 'string' && err.message.trim()) return err.message.trim();
      if (Array.isArray(err.details)) {
        for (const detail of err.details) {
          if (detail && typeof detail.message === 'string' && detail.message.trim()) {
            return detail.message.trim();
          }
        }
      }
      if (err.error && typeof err.error.message === 'string') return err.error.message.trim();
    }
    if (typeof item.message === 'string' && item.message.trim()) return item.message.trim();
  }
  return String(fallbackText || '').trim();
}

async function fetchJson(url, options, timeoutMs, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  let response;
  let raw = '';
  try {
    response = await fetchImpl(url, { ...options, signal: controller.signal });
    raw = await response.text();
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new AiError('The AI took too long to answer. Try again in a moment.', {
        code: 'timeout',
        detail: `Request timed out after ${timeoutMs}ms`,
      });
    }
    throw new AiError(
      'I couldn’t reach the AI service. Check the server connection and try again.',
      { code: 'network', detail: String(error?.message || error) },
    );
  } finally {
    clearTimeout(timer);
  }

  let data = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const detail = errorDetail(data, raw) || response.statusText || 'Request failed';
    const detailText = String(detail);
    const matchable = `${detailText} ${String(raw).slice(0, 1000)}`;
    let message = `The AI request was rejected (HTTP ${response.status}). Check the AI configuration and try again.`;
    if (response.status === 401 || response.status === 403) {
      message =
        'The AI API key was rejected or doesn’t have access. Check `AI_API_KEY` and its API restrictions.';
    } else if (response.status === 402) {
      message = 'The AI service quota or credits ran out. Check your provider account.';
    } else if (response.status === 429) {
      message = 'The AI service is rate-limited right now. Wait a bit and try again.';
    } else if (response.status === 404) {
      message =
        'The AI model or endpoint wasn’t found. Check `AI_PROVIDER`, `AI_MODEL`, and `AI_BASE_URL`.';
    } else if (
      response.status === 400 &&
      /API_KEY_INVALID|API key not valid|invalid api key|API key expired/i.test(matchable)
    ) {
      message =
        'The AI API key is invalid or expired. Copy a fresh key from the provider dashboard into `AI_API_KEY` and restart.';
    } else if (/SERVICE_DISABLED|has not been used in project|is disabled/i.test(matchable)) {
      message =
        'The AI API isn’t enabled for this key’s project. Enable the Generative Language API or create a new key in AI Studio.';
    }
    throw new AiError(message, {
      code: 'http',
      status: response.status,
      detail: `HTTP ${response.status}: ${detailText.slice(0, 500)}`,
    });
  }

  if (!data || typeof data !== 'object') {
    throw new AiError('The AI service sent an unexpected response. Try again.', {
      code: 'parse',
      detail: `Non-JSON response: ${String(raw).slice(0, 300)}`,
    });
  }

  const payload =
    Array.isArray(data) && data.length === 1 && data[0] && typeof data[0] === 'object'
      ? data[0]
      : data;

  if (payload.error) {
    throw new AiError('The AI service returned an error. Try again in a moment.', {
      code: 'provider',
      detail: String(errorDetail(payload, 'Provider returned an error')).slice(0, 500),
    });
  }

  return payload;
}

function extractGeminiReply(data) {
  const direct = data?.output_text ?? data?.outputText;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();

  const pieces = [];
  const steps = Array.isArray(data?.steps) ? data.steps : [];
  for (const step of steps) {
    if (!step || step.type !== 'model_output') continue;
    const content = step.content;
    if (typeof content === 'string') {
      pieces.push(content);
    } else if (Array.isArray(content)) {
      for (const part of content) {
        if (part && part.type === 'text' && typeof part.text === 'string') {
          pieces.push(part.text);
        }
      }
    }
  }
  const text = pieces.join('').trim();
  if (text) return text;

  const reason =
    data?.status || data?.incomplete_details?.reason || data?.finish_reason || 'empty response';
  throw new AiError('The AI didn’t return a text answer. Try rephrasing your question.', {
    code: 'empty',
    detail: `Gemini returned no text (${reason})`,
  });
}

async function askGemini({ settings, prompt, previousInteractionId, fetchImpl, timeoutMs }) {
  const model = settings.model;
  const body = {
    model,
    input: prompt,
    system_instruction: settings.systemPrompt,
    generation_config: { max_output_tokens: settings.maxTokens },
  };
  if (previousInteractionId) body.previous_interaction_id = previousInteractionId;

  const request = (payload) =>
    fetchJson(
      GEMINI_ENDPOINT,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': settings.apiKey,
          'Api-Revision': GEMINI_API_REVISION,
        },
        body: JSON.stringify(payload),
      },
      timeoutMs,
      fetchImpl,
    );

  let data;
  let restarted = false;
  try {
    data = await request(body);
  } catch (error) {
    // A saved interaction ID can expire or be cleared by the provider. Start a
    // fresh conversation once instead of making the user run /ai reset.
    if (
      previousInteractionId &&
      error instanceof AiError &&
      error.code === 'http' &&
      (error.status === 400 || error.status === 404)
    ) {
      const freshBody = { ...body };
      delete freshBody.previous_interaction_id;
      data = await request(freshBody);
      restarted = true;
    } else {
      throw error;
    }
  }

  const text = extractGeminiReply(data);
  return {
    text,
    provider: 'gemini',
    model,
    interactionId: typeof data.id === 'string' ? data.id : null,
    restarted,
  };
}

function extractOpenAiReply(data) {
  const choice = Array.isArray(data?.choices) ? data.choices[0] : null;
  let content = choice?.message?.content;
  if (Array.isArray(content)) {
    content = content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part.text === 'string') return part.text;
        return '';
      })
      .join('');
  }
  const text = typeof content === 'string' ? content.trim() : '';
  if (text) return text;

  if (choice?.finish_reason === 'content_filter') {
    throw new AiError('The AI declined to answer that. Try asking a different way.', {
      code: 'empty',
      detail: 'OpenAI-compatible response was blocked by content filter',
    });
  }
  throw new AiError('The AI didn’t return a text answer. Try rephrasing your question.', {
    code: 'empty',
    detail: `OpenAI-compatible response had no text (finish_reason: ${
      choice?.finish_reason || 'unknown'
    })`,
  });
}

async function askOpenAiCompatible({
  settings,
  provider,
  prompt,
  history,
  fetchImpl,
  timeoutMs,
}) {
  const baseUrl = resolveBaseUrl(provider, settings.baseUrl);
  const url = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const messages = [];
  if (settings.systemPrompt) {
    messages.push({ role: 'system', content: settings.systemPrompt });
  }
  for (const entry of Array.isArray(history) ? history : []) {
    if (!entry || typeof entry.content !== 'string' || !entry.content.trim()) continue;
    if (entry.role !== 'user' && entry.role !== 'assistant') continue;
    messages.push({ role: entry.role, content: entry.content });
  }
  messages.push({ role: 'user', content: prompt });

  const body = {
    model: settings.model,
    messages,
    temperature: 0.7,
  };
  if (provider === 'groq' || provider === 'openrouter') {
    body.max_completion_tokens = settings.maxTokens;
  } else {
    body.max_tokens = settings.maxTokens;
  }

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${settings.apiKey}`,
  };
  if (provider === 'openrouter') headers['X-Title'] = 'Potatoes INC. Discord Bot';

  const data = await fetchJson(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    },
    timeoutMs,
    fetchImpl,
  );

  return {
    text: extractOpenAiReply(data),
    provider,
    model: settings.model,
    interactionId: null,
    restarted: false,
  };
}

async function askAi({
  settings = {},
  prompt,
  history = [],
  previousInteractionId = null,
  fetchImpl = fetch,
} = {}) {
  const resolved = resolveProvider(settings);
  if (resolved.error) throw new AiError(resolved.error, { code: 'config' });

  const provider = resolved.provider;
  const apiKey = cleanSecret(settings.apiKey);
  if (!apiKey) {
    throw new AiError('AI chat isn’t configured yet. Add `AI_API_KEY` to the server variables.', {
      code: 'config',
    });
  }

  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) {
    throw new AiError('Give me something to answer.', { code: 'input' });
  }

  const maxTokensRaw = Number.parseInt(settings.maxTokens, 10);
  const maxTokens = Number.isFinite(maxTokensRaw)
    ? Math.min(4096, Math.max(64, maxTokensRaw))
    : 1024;
  const timeoutRaw = Number.parseInt(settings.timeoutMs, 10);
  const timeoutMs = Number.isFinite(timeoutRaw)
    ? Math.min(120_000, Math.max(3_000, timeoutRaw))
    : 30_000;

  const normalized = {
    apiKey,
    provider,
    model: resolveModel(provider, settings.model),
    baseUrl: settings.baseUrl,
    systemPrompt:
      String(settings.systemPrompt || '').trim() ||
      'You are a helpful, friendly AI assistant. Keep replies concise and suitable for a community chat.',
    maxTokens,
    timeoutMs,
  };

  if (provider === 'gemini') {
    return askGemini({
      settings: normalized,
      prompt: cleanPrompt,
      previousInteractionId,
      fetchImpl,
      timeoutMs,
    });
  }
  return askOpenAiCompatible({
    settings: normalized,
    provider,
    prompt: cleanPrompt,
    history,
    fetchImpl,
    timeoutMs,
  });
}

module.exports = {
  AiError,
  DEFAULT_MODELS,
  GEMINI_ENDPOINT,
  askAi,
  providerLabel,
  resolveBaseUrl,
  resolveModel,
  resolveProvider,
};
