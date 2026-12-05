// An OpenAI-compatible adapter: Chat Completions with a JSON schema response format (OpenAI, Gemini's compatible
// endpoint, OpenRouter, Ollama, vLLM). Plain fetch, no SDK, optional ApiMeter and reasoning_effort.
import { z } from 'zod';
import type { ApiMeter } from './anthropic.ts';
import type { Complete } from './complete.ts';

export interface OpenAICompatibleOptions {
  baseUrl: string;                 // e.g. https://api.openai.com/v1
  model: string;
  apiKey?: string;
  effort?: 'low' | 'medium' | 'high';
  meter?: ApiMeter;
  strict?: boolean;                // strict schema mode; off by default, since optional fields break it on some servers
  fetch?: typeof fetch;
}

export class ModelError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

interface OpenAIUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  cost?: number;                   // OpenRouter returns exact USD cost directly
  prompt_tokens_details?: { cached_tokens?: number };
}

export function openaiCompatibleComplete(o: OpenAICompatibleOptions): Complete {
  const call = o.fetch ?? fetch;
  return async ({ system, user, images = [], schema }) => {
    o.meter?.check();
    const body: Record<string, unknown> = {
      model: o.model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: [
          ...images.map((data) => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${data}` } })),
          { type: 'text', text: user },
        ] },
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'answer', schema: z.toJSONSchema(schema, { target: 'draft-7' }), strict: o.strict ?? false } },
      ...(o.effort ? { reasoning_effort: o.effort } : {}),
    };
    const res = await call(`${o.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}) },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (res.status === 429) throw new ModelError('rate limited: stop live work and try later', 429);
    if (res.status === 401 || res.status === 403) throw new ModelError('not signed in: check the API key', res.status);
    if (!res.ok) throw new ModelError(`HTTP ${res.status}: ${text.slice(0, 300)}`, res.status);
    const json = JSON.parse(text) as {
      model?: string;
      usage?: OpenAIUsage;
      choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[];
    };
    if (o.meter && json.usage) {
      const cached = json.usage.prompt_tokens_details?.cached_tokens ?? 0;
      const uncached = Math.max(0, (json.usage.prompt_tokens ?? 0) - cached);
      const u = { input_tokens: uncached, output_tokens: json.usage.completion_tokens ?? 0, cache_read_input_tokens: cached };
      if (typeof json.usage.cost === 'number') o.meter.recordUsd(json.model ?? o.model, json.usage.cost, u);
      else o.meter.record(o.model, u);
    }
    const msg = json.choices?.[0]?.message;
    if (msg?.refusal) throw new ModelError(`the model declined: ${msg.refusal}`);
    if (!msg?.content) throw new ModelError(`no content (finish reason ${json.choices?.[0]?.finish_reason ?? 'unknown'})`);
    // Some servers wrap JSON in a code fence; take what's inside.
    const raw = msg.content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1');
    const parsed = schema.safeParse(JSON.parse(raw));
    if (!parsed.success) throw new ModelError(`the answer didn't match the schema: ${parsed.error.message.slice(0, 300)}`);
    return { value: parsed.data, model: json.model ?? o.model };
  };
}
