import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import multer from 'multer';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { diffSentences } from 'diff';
import { z } from 'zod';
import { GoogleGenAI } from '@google/genai';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Shared server-side Gemini client (API key stays strictly on server)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for transcription and TTS
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const ALLOWED_GEMINI_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-helium']);

// Track models whose daily free-tier quota is exhausted until resetAt (epoch ms)
// so saved user profiles/conversations referencing them immediately use DEFAULT_GEMINI_MODEL
// instead of failing every request with a 429 error.
const dailyQuotaExhaustedUntil = new Map<string, number>();

function markModelDailyExhausted(model: string, retryDelaySeconds: number | null) {
  const waitSec = retryDelaySeconds && retryDelaySeconds > 0 ? retryDelaySeconds : 60 * 60;
  dailyQuotaExhaustedUntil.set(model, Date.now() + waitSec * 1000);
}

function getModelExhaustedRemainingSec(model: string): number | null {
  const until = dailyQuotaExhaustedUntil.get(model);
  if (!until) return null;
  const remainingMs = until - Date.now();
  if (remainingMs <= 0) {
    dailyQuotaExhaustedUntil.delete(model);
    return null;
  }
  return Math.ceil(remainingMs / 1000);
}

function isOllamaModelId(modelId?: string): boolean {
  if (!modelId) return false;
  return modelId.startsWith('ollama-') || modelId.startsWith('ollama:');
}

function mapOllamaModelName(modelId: string): string {
  if (modelId.startsWith('ollama:')) return modelId.slice('ollama:'.length).trim() || 'llama3';
  if (modelId === 'ollama-qwen2') return 'qwen2.5';
  if (modelId === 'ollama-llama3') return 'llama3';
  return modelId.replace(/^ollama-/, '').trim() || 'llama3';
}

function resolveModel(requested?: string): {
  model: string;
  fallbackUsed: boolean;
  fallbackReason?: string;
  requestedModel: string;
} {
  const req = (requested || DEFAULT_GEMINI_MODEL).trim();
  if (ALLOWED_GEMINI_MODELS.has(req)) {
    if (req !== DEFAULT_GEMINI_MODEL) {
      const remainingSec = getModelExhaustedRemainingSec(req);
      if (remainingSec !== null) {
        return {
          model: DEFAULT_GEMINI_MODEL,
          fallbackUsed: true,
          fallbackReason: `${req} reached its daily free-tier limit (resets in ~${formatDuration(remainingSec)}). Using ${DEFAULT_GEMINI_MODEL}.`,
          requestedModel: req,
        };
      }
    }
    return { model: req, fallbackUsed: false, requestedModel: req };
  }
  const ollama = isOllamaModelId(req);
  return {
    model: DEFAULT_GEMINI_MODEL,
    fallbackUsed: ollama || req !== DEFAULT_GEMINI_MODEL,
    fallbackReason: ollama
      ? `Ollama unavailable · fell back to ${DEFAULT_GEMINI_MODEL}.`
      : `Model "${req}" unavailable · using ${DEFAULT_GEMINI_MODEL}.`,
    requestedModel: req,
  };
}

type QuotaType = 'daily' | 'per_minute' | 'tokens' | 'unknown' | 'none';

interface ParsedGeminiError {
  status: number;
  model: string;
  quotaType: QuotaType;
  retryDelaySeconds: number | null;
  retryable: boolean;
  message: string;
  rawMessage: string;
}

function getHeaderValue(headers: unknown, name: string): string | null {
  if (!headers) return null;
  const target = name.toLowerCase();
  if (typeof (headers as { get?: (k: string) => string | null }).get === 'function') {
    return (headers as { get: (k: string) => string | null }).get(name) ?? (headers as { get: (k: string) => string | null }).get(target);
  }
  if (typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
      if (k.toLowerCase() === target && v != null) return String(v);
    }
  }
  return null;
}

function parseRetryDelaySeconds(headers: unknown, rawMessage: string): number | null {
  const retryAfterHeader = getHeaderValue(headers, 'retry-after');
  if (retryAfterHeader) {
    const asNum = Number(retryAfterHeader);
    if (Number.isFinite(asNum) && asNum >= 0) return Math.ceil(asNum);
    const asDate = Date.parse(retryAfterHeader);
    if (!Number.isNaN(asDate)) {
      return Math.max(0, Math.ceil((asDate - Date.now()) / 1000));
    }
  }
  const durationMatch = rawMessage.match(/retry in\s+(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?/i);
  if (durationMatch && (durationMatch[1] || durationMatch[2] || durationMatch[3])) {
    const hours = Number(durationMatch[1] || 0);
    const mins = Number(durationMatch[2] || 0);
    const secs = Number(durationMatch[3] || 0);
    return Math.ceil(hours * 3600 + mins * 60 + secs);
  }
  return null;
}

function formatDuration(seconds: number): string {
  if (seconds >= 3600) {
    const h = Math.floor(seconds / 3600);
    const m = Math.ceil((seconds % 3600) / 60);
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  if (seconds >= 60) {
    const m = Math.ceil(seconds / 60);
    return `${m} minute${m === 1 ? '' : 's'}`;
  }
  return `${Math.max(1, seconds)} second${seconds === 1 ? '' : 's'}`;
}

function parseGeminiError(
  error: unknown,
  model: string,
  endpoint: string,
  options?: { silent?: boolean }
): ParsedGeminiError {
  const errObj = error as {
    status?: number;
    statusCode?: number;
    headers?: unknown;
    message?: string;
    error?: { message?: string; code?: string };
  };
  const rawMessage = errObj?.error?.message || (error instanceof Error ? error.message : String(error));
  const lower = rawMessage.toLowerCase();
  const explicitStatus = Number(errObj?.status ?? errObj?.statusCode ?? 0);
  const status =
    explicitStatus > 0
      ? explicitStatus
      : rawMessage.includes('429') || lower.includes('resource_exhausted') || lower.includes('rate limit')
        ? 429
        : rawMessage.includes('403') || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')
          ? 403
          : rawMessage.includes('404') || rawMessage.includes('NOT_FOUND')
            ? 404
            : 500;

  const retryDelaySeconds = parseRetryDelaySeconds(errObj?.headers, rawMessage);

  let quotaType: QuotaType = 'none';
  if (status === 429) {
    if (
      lower.includes('per day') ||
      lower.includes('daily') ||
      lower.includes('rpd') ||
      (retryDelaySeconds !== null && retryDelaySeconds >= 3600)
    ) {
      quotaType = 'daily';
      markModelDailyExhausted(model, retryDelaySeconds);
    } else if (lower.includes('per minute') || lower.includes('rpm')) {
      quotaType = 'per_minute';
    } else if (lower.includes('token') || lower.includes('tpm')) {
      quotaType = 'tokens';
    } else {
      quotaType = 'unknown';
    }
  }

  const retryable = status === 429 && quotaType !== 'daily' && (retryDelaySeconds === null || retryDelaySeconds <= 30);

  let message = rawMessage || 'Unexpected AI server error.';
  if (status === 403 || rawMessage.includes('API_KEY_INVALID') || rawMessage.includes('PERMISSION_DENIED')) {
    message = 'Gemini API key is invalid or unauthorized. Check Settings > Secrets.';
  } else if (status === 404) {
    message = `Model "${model}" is not available on your current plan. Switch to ${DEFAULT_GEMINI_MODEL} and try again.`;
  } else if (status === 429) {
    if (quotaType === 'daily') {
      const waitHint = retryDelaySeconds ? ` (resets in ~${formatDuration(retryDelaySeconds)})` : '';
      const switchHint =
        model !== DEFAULT_GEMINI_MODEL
          ? ` Switch to ${DEFAULT_GEMINI_MODEL} in Settings/Chat or try again tomorrow.`
          : ' Try again tomorrow or upgrade your API plan.';
      message = `Daily quota used up for ${model}${waitHint}.${switchHint}`;
    } else {
      const label =
        quotaType === 'per_minute'
          ? 'per-minute request limit'
          : quotaType === 'tokens'
            ? 'token rate limit'
            : 'temporary rate limit';
      const waitText = retryDelaySeconds ? `Wait ${formatDuration(retryDelaySeconds)}` : 'Wait a few seconds';
      message = `${model} hit its ${label}. ${waitText} and try again.`;
    }
  }

  if (!options?.silent) {
    console.error('[Gemini API Error]', JSON.stringify({
      endpoint,
      model,
      status,
      quotaType,
      retryDelaySeconds,
      retryable,
      rawMessage: rawMessage.slice(0, 500),
    }));
  }

  return { status, model, quotaType, retryDelaySeconds, retryable, message, rawMessage };
}

class GeminiCallError extends Error {
  parsed: ParsedGeminiError;
  constructor(parsed: ParsedGeminiError) {
    super(parsed.message);
    this.name = 'GeminiCallError';
    this.parsed = parsed;
  }
}

function sendGeminiErrorResponse(res: express.Response, error: unknown, model: string, endpoint: string) {
  const parsed =
    error instanceof GeminiCallError ? error.parsed : parseGeminiError(error, model, endpoint);
  if (parsed.status === 429 && parsed.retryDelaySeconds !== null) {
    res.setHeader('Retry-After', String(parsed.retryDelaySeconds));
  }
  res.status(parsed.status).json({
    error: parsed.message,
    code: parsed.quotaType !== 'none' ? `quota_${parsed.quotaType}` : `http_${parsed.status}`,
    model: parsed.model,
    quotaType: parsed.quotaType,
    retryAfterSeconds: parsed.retryDelaySeconds,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Disable SDK internal retries ({ maxRetries: 0 }) so daily 429s fail immediately instead of stalling 33s.
// Retry only temporary 429 errors at most 2 times with exponential backoff, respecting retry-after.
async function callGeminiWithRetry<T>(
  operation: () => Promise<T>,
  meta: { endpoint: string; model: string },
  maxTempRetries = 2
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (error) {
      const willFallbackOnDaily =
        meta.model !== DEFAULT_GEMINI_MODEL &&
        parseGeminiError(error, meta.model, meta.endpoint, { silent: true }).quotaType === 'daily';
      const parsed = parseGeminiError(error, meta.model, meta.endpoint, {
        silent: willFallbackOnDaily,
      });
      if (!parsed.retryable || attempt >= maxTempRetries) {
        throw new GeminiCallError(parsed);
      }
      const expMs = 1500 * Math.pow(2, attempt);
      const jitterMs = Math.floor(Math.random() * 400);
      const headerMs = parsed.retryDelaySeconds ? parsed.retryDelaySeconds * 1000 : 0;
      const delayMs = Math.min(15000, Math.max(expMs + jitterMs, headerMs));
      console.warn(`[Gemini Retry] endpoint=${meta.endpoint} model=${meta.model} attempt=${attempt + 1}/${maxTempRetries} waitMs=${delayMs}`);
      await sleep(delayMs);
      attempt += 1;
    }
  }
}

// Run a non-streaming Gemini call with automatic single fallback to DEFAULT_GEMINI_MODEL
// when a non-default model hits its daily quota limit.
async function runWithDailyQuotaFallback<T>(
  initialModel: string,
  initialFallbackUsed: boolean,
  initialFallbackReason: string | undefined,
  endpoint: string,
  execute: (activeModel: string) => Promise<{ data: T; cached: boolean }>
): Promise<{ data: T; cached: boolean; model: string; fallbackUsed: boolean; fallbackReason?: string }> {
  try {
    const result = await execute(initialModel);
    return {
      ...result,
      model: initialModel,
      fallbackUsed: initialFallbackUsed,
      fallbackReason: initialFallbackReason,
    };
  } catch (error) {
    const parsed = error instanceof GeminiCallError ? error.parsed : parseGeminiError(error, initialModel, endpoint, { silent: true });
    if (initialModel !== DEFAULT_GEMINI_MODEL && parsed.quotaType === 'daily') {
      const waitHint = parsed.retryDelaySeconds ? ` (resets in ~${formatDuration(parsed.retryDelaySeconds)})` : '';
      const reason = `${initialModel} reached its daily free-tier limit${waitHint}. Using ${DEFAULT_GEMINI_MODEL}.`;
      console.warn(`[Gemini Fallback] endpoint=${endpoint} from=${initialModel} to=${DEFAULT_GEMINI_MODEL} reason=daily_quota`);
      const retryResult = await execute(DEFAULT_GEMINI_MODEL);
      return {
        ...retryResult,
        model: DEFAULT_GEMINI_MODEL,
        fallbackUsed: true,
        fallbackReason: reason,
      };
    }
    throw error;
  }
}

// Bounded in-memory response cache + in-flight deduplication so repeated/concurrent identical requests reuse results.
interface CacheEntry {
  value: unknown;
  expiresAt: number;
}
const MAX_CACHE_ENTRIES = 200;
const geminiCache = new Map<string, CacheEntry>();
const inFlightGemini = new Map<string, Promise<unknown>>();

function makeCacheKey(endpoint: string, payload: unknown): string {
  return crypto.createHash('sha256').update(`${endpoint}:${JSON.stringify(payload)}`).digest('hex');
}

function getCachedValue<T>(key: string): T | null {
  const entry = geminiCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    geminiCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function setCachedValue<T>(key: string, value: T, ttlMs = 15 * 60 * 1000): void {
  if (geminiCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = geminiCache.keys().next().value;
    if (oldestKey) geminiCache.delete(oldestKey);
  }
  geminiCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function runCachedGemini<T>(
  cacheKey: string,
  ttlMs: number,
  fn: () => Promise<T>
): Promise<{ data: T; cached: boolean }> {
  const hit = getCachedValue<T>(cacheKey);
  if (hit !== null) {
    return { data: hit, cached: true };
  }
  const existing = inFlightGemini.get(cacheKey);
  if (existing) {
    return { data: (await existing) as T, cached: true };
  }
  const promise = fn().then((result) => {
    setCachedValue(cacheKey, result, ttlMs);
    return result;
  });
  inFlightGemini.set(cacheKey, promise);
  try {
    return { data: await promise, cached: false };
  } finally {
    inFlightGemini.delete(cacheKey);
  }
}

function selectRelevantText(text: string, query: string | null, maxChars: number): string {
  const normalized = (text || '').trim();
  if (!normalized || normalized.length <= maxChars) return normalized;

  const chunks = chunkTextByPage(normalized, 1100, 120);
  if (chunks.length === 0) return normalized.slice(0, maxChars);

  let chosen: typeof chunks = [];
  if (query && query.trim().length > 1) {
    const ranked = rankChunksHybrid(
      query,
      chunks.map((c) => ({ documentId: 'doc', documentTitle: 'doc', pageNumber: c.pageNumber, content: c.content })),
      Math.max(4, Math.ceil(maxChars / 900))
    );
    let total = 0;
    for (const item of ranked) {
      if (total + item.content.length > maxChars && chosen.length > 0) break;
      chosen.push({ pageNumber: item.pageNumber, chunkIndex: 0, content: item.content, tokenEstimate: estimateTokens(item.content) });
      total += item.content.length;
    }
  } else {
    // Evenly distribute chunks across beginning, middle, and end so the whole doc is represented concisely.
    const targetCount = Math.max(3, Math.floor(maxChars / 1100));
    const step = Math.max(1, (chunks.length - 1) / Math.max(1, targetCount - 1));
    const picked = new Set<number>();
    let total = 0;
    for (let i = 0; i < targetCount; i++) {
      const idx = Math.min(chunks.length - 1, Math.round(i * step));
      if (picked.has(idx)) continue;
      const ch = chunks[idx];
      if (total + ch.content.length > maxChars && chosen.length > 0) break;
      picked.add(idx);
      chosen.push(ch);
      total += ch.content.length;
    }
  }

  return chosen.map((c) => `[PAGE ${c.pageNumber}]\n${c.content}`).join('\n\n');
}

interface OllamaConfig {
  baseUrl: string;
  source: 'env' | 'custom';
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  '100.100.100.200',
]);

function validateOllamaUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(hostname) || hostname.startsWith('169.254.')) {
    return null;
  }
  return parsed.toString().replace(/\/+$/, '');
}

function resolveOllamaConfig(customBaseUrl?: string): OllamaConfig | null {
  if (customBaseUrl && customBaseUrl.trim()) {
    const valid = validateOllamaUrl(customBaseUrl);
    return valid ? { baseUrl: valid, source: 'custom' } : null;
  }
  if (process.env.OLLAMA_BASE_URL && process.env.OLLAMA_BASE_URL.trim()) {
    const valid = validateOllamaUrl(process.env.OLLAMA_BASE_URL);
    return valid ? { baseUrl: valid, source: 'env' } : null;
  }
  return null;
}

function buildOllamaHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (process.env.OLLAMA_API_KEY && process.env.OLLAMA_API_KEY.trim()) {
    headers['Authorization'] = `Bearer ${process.env.OLLAMA_API_KEY.trim()}`;
  }
  return headers;
}

interface OllamaTagModel {
  name?: string;
  model?: string;
  size?: number;
  modified_at?: string;
  details?: { family?: string; parameter_size?: string };
}

async function fetchOllamaStatus(customBaseUrl?: string): Promise<{
  configured: boolean;
  reachable: boolean;
  baseUrlSource: 'env' | 'custom' | 'none';
  models: Array<{ name: string; size?: number; parameterSize?: string; family?: string; modifiedAt?: string }>;
  error?: string;
}> {
  if (customBaseUrl && customBaseUrl.trim() && !validateOllamaUrl(customBaseUrl)) {
    return {
      configured: true,
      reachable: false,
      baseUrlSource: 'custom',
      models: [],
      error: 'Invalid Ollama URL. Use a valid http:// or https:// address.',
    };
  }
  const config = resolveOllamaConfig(customBaseUrl);
  if (!config) {
    return {
      configured: false,
      reachable: false,
      baseUrlSource: 'none',
      models: [],
      error: 'No Ollama server URL configured. Enter your Ollama URL in Settings or set OLLAMA_BASE_URL on the server.',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${config.baseUrl}/api/tags`, {
      method: 'GET',
      headers: buildOllamaHeaders(),
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        configured: true,
        reachable: false,
        baseUrlSource: config.source,
        models: [],
        error: `Ollama returned HTTP ${res.status}.`,
      };
    }
    const data = (await res.json()) as { models?: OllamaTagModel[] };
    const models = (data.models || [])
      .map((m) => ({
        name: String(m.name || m.model || '').trim(),
        size: typeof m.size === 'number' ? m.size : undefined,
        parameterSize: m.details?.parameter_size,
        family: m.details?.family,
        modifiedAt: m.modified_at,
      }))
      .filter((m) => Boolean(m.name));
    return {
      configured: true,
      reachable: true,
      baseUrlSource: config.source,
      models,
    };
  } catch (err) {
    const isAbort = (err as Error)?.name === 'AbortError';
    return {
      configured: true,
      reachable: false,
      baseUrlSource: config.source,
      models: [],
      error: isAbort
        ? 'Timed out reaching Ollama server (5s).'
        : 'Unable to reach Ollama server. Ensure Ollama is running and reachable over HTTPS/tunnel if this app runs in the cloud.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function callOllamaText(
  modelId: string,
  systemInstruction: string,
  prompt: string,
  options?: { customBaseUrl?: string; json?: boolean; maxTokens?: number }
): Promise<{ ok: true; text: string; ollamaModel: string } | { ok: false; reason: string }> {
  const config = resolveOllamaConfig(options?.customBaseUrl);
  if (!config) {
    return { ok: false, reason: `Ollama is not configured · fell back to ${DEFAULT_GEMINI_MODEL}.` };
  }
  const ollamaModel = mapOllamaModelName(modelId);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const payload: Record<string, unknown> = {
      model: ollamaModel,
      stream: false,
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: prompt },
      ],
      options: { num_predict: options?.maxTokens ?? 1400 },
    };
    if (options?.json) payload.format = 'json';

    const res = await fetch(`${config.baseUrl}/api/chat`, {
      method: 'POST',
      headers: buildOllamaHeaders(),
      signal: controller.signal,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        reason:
          res.status === 404
            ? `Model "${ollamaModel}" not found on Ollama · fell back to ${DEFAULT_GEMINI_MODEL}.`
            : `Ollama error (HTTP ${res.status})${errText ? '' : ''} · fell back to ${DEFAULT_GEMINI_MODEL}.`,
      };
    }
    const data = (await res.json()) as { message?: { content?: string } };
    const text = (data?.message?.content || '').trim();
    if (!text) {
      return { ok: false, reason: `Ollama returned an empty reply · fell back to ${DEFAULT_GEMINI_MODEL}.` };
    }
    return { ok: true, text, ollamaModel };
  } catch (err) {
    const isAbort = (err as Error)?.name === 'AbortError';
    return {
      ok: false,
      reason: isAbort
        ? `Ollama timed out · fell back to ${DEFAULT_GEMINI_MODEL}.`
        : `Ollama server unreachable · fell back to ${DEFAULT_GEMINI_MODEL}.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function streamOllamaChat(
  modelId: string,
  systemInstruction: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  onDelta: (chunk: string) => void,
  customBaseUrl?: string
): Promise<{ ok: true; text: string; ollamaModel: string } | { ok: false; reason: string }> {
  const config = resolveOllamaConfig(customBaseUrl);
  if (!config) {
    return { ok: false, reason: `Ollama is not configured · fell back to ${DEFAULT_GEMINI_MODEL}.` };
  }
  const ollamaModel = mapOllamaModelName(modelId);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const res = await fetch(`${config.baseUrl}/api/chat`, {
      method: 'POST',
      headers: buildOllamaHeaders(),
      signal: controller.signal,
      body: JSON.stringify({
        model: ollamaModel,
        stream: true,
        messages: [{ role: 'system', content: systemInstruction }, ...messages],
        options: { num_predict: 1200 },
      }),
    });
    if (!res.ok || !res.body) {
      return {
        ok: false,
        reason:
          res.status === 404
            ? `Model "${ollamaModel}" not found on Ollama · fell back to ${DEFAULT_GEMINI_MODEL}.`
            : `Ollama error (HTTP ${res.status}) · fell back to ${DEFAULT_GEMINI_MODEL}.`,
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let totalText = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as { message?: { content?: string }; error?: string };
          if (parsed.error) {
            if (totalText) return { ok: true, text: totalText, ollamaModel };
            return { ok: false, reason: `Ollama error: ${parsed.error} · fell back to ${DEFAULT_GEMINI_MODEL}.` };
          }
          const piece = parsed.message?.content;
          if (piece) {
            totalText += piece;
            onDelta(piece);
          }
        } catch {
          // ignore malformed partial NDJSON lines
        }
      }
    }

    if (!totalText.trim()) {
      return { ok: false, reason: `Ollama returned an empty reply · fell back to ${DEFAULT_GEMINI_MODEL}.` };
    }
    return { ok: true, text: totalText, ollamaModel };
  } catch (err) {
    const isAbort = (err as Error)?.name === 'AbortError';
    return {
      ok: false,
      reason: isAbort
        ? `Ollama timed out · fell back to ${DEFAULT_GEMINI_MODEL}.`
        : `Ollama server unreachable · fell back to ${DEFAULT_GEMINI_MODEL}.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil((text || '').length / 4));
}

function detectLanguage(text: string): 'en' | 'ta' | 'bilingual' | 'other' {
  const tamilMatches = (text.match(/[\u0B80-\u0BFF]/g) || []).length;
  const latinMatches = (text.match(/[a-zA-Z]/g) || []).length;
  if (tamilMatches > 20 && latinMatches > 40) return 'bilingual';
  if (tamilMatches > 20) return 'ta';
  if (latinMatches > 10) return 'en';
  return 'other';
}

function chunkTextByPage(text: string, maxChars = 1400, overlap = 200): Array<{ pageNumber: number; chunkIndex: number; content: string; tokenEstimate: number }> {
  const normalized = (text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const pageSections = normalized.split(/\[PAGE\s+(\d+)\]/i);
  const pages: Array<{ pageNumber: number; content: string }> = [];

  if (pageSections.length > 1) {
    for (let i = 1; i < pageSections.length; i += 2) {
      const pNum = Math.max(1, parseInt(pageSections[i], 10) || 1);
      const body = (pageSections[i + 1] || '').trim();
      if (body) pages.push({ pageNumber: pNum, content: body });
    }
  } else {
    // Approximate pages every ~2200 chars when markers are absent
    const step = 2200;
    let pNum = 1;
    for (let i = 0; i < normalized.length; i += step) {
      const body = normalized.slice(i, i + step).trim();
      if (body) pages.push({ pageNumber: pNum++, content: body });
    }
  }

  const chunks: Array<{ pageNumber: number; chunkIndex: number; content: string; tokenEstimate: number }> = [];
  let idx = 0;
  for (const page of pages) {
    let start = 0;
    while (start < page.content.length && chunks.length < 40) {
      const end = Math.min(page.content.length, start + maxChars);
      const slice = page.content.slice(start, end).trim();
      if (slice.length > 20) {
        chunks.push({
          pageNumber: page.pageNumber,
          chunkIndex: idx++,
          content: slice,
          tokenEstimate: estimateTokens(slice),
        });
      }
      if (end >= page.content.length) break;
      start = Math.max(start + 1, end - overlap);
    }
  }
  return chunks;
}

function rankChunksHybrid(
  query: string,
  chunks: Array<{ documentId: string; documentTitle: string; pageNumber: number; content: string }>,
  topK = 8
): Array<{ documentId: string; documentTitle: string; pageNumber: number; content: string; score: number }> {
  const stopWords = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'how', 'are', 'was', 'were', 'have', 'has', 'had', 'about', 'into', 'your', 'our', 'can', 'will', 'would', 'should', 'could', 'tell', 'give', 'explain', 'list', 'show']);
  const qTerms = query
    .toLowerCase()
    .split(/[^a-z0-9\u0B80-\u0BFF]+/)
    .filter((t) => t.length > 1 && !stopWords.has(t));

  if (chunks.length === 0) return [];
  const docFreq = new Map<string, number>();
  for (const ch of chunks) {
    const unique = new Set(ch.content.toLowerCase().split(/[^a-z0-9\u0B80-\u0BFF]+/));
    for (const term of qTerms) {
      if (unique.has(term)) docFreq.set(term, (docFreq.get(term) || 0) + 1);
    }
  }

  const N = chunks.length;
  const scored = chunks.map((ch) => {
    const lower = ch.content.toLowerCase();
    let score = 0;
    for (const term of qTerms) {
      const df = docFreq.get(term) || 0;
      if (df === 0) continue;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const occurrences = lower.split(term).length - 1;
      if (occurrences > 0) {
        score += idf * ((occurrences * 2.2) / (occurrences + 1.2));
      }
    }
    // Exact phrase boost
    if (query.trim().length > 4 && lower.includes(query.trim().toLowerCase())) {
      score += 3.5;
    }
    return { ...ch, score: Number(score.toFixed(3)) };
  });

  scored.sort((a, b) => b.score - a.score);
  const nonZero = scored.filter((s) => s.score > 0);
  const selected = (nonZero.length > 0 ? nonZero : scored).slice(0, topK);
  const maxScore = Math.max(...selected.map((s) => s.score), 1);
  return selected.map((s) => ({
    ...s,
    score: s.score > 0 ? Math.min(99, Math.round((s.score / maxScore) * 95)) : 55,
  }));
}

function formatApiError(error: unknown, model = DEFAULT_GEMINI_MODEL, endpoint = 'unknown'): { status: number; message: string } {
  const parsed = parseGeminiError(error, model, endpoint);
  return { status: parsed.status, message: parsed.message };
}

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const cleaned = raw.trim().replace(/^```json\s*/i, '').replace(/```$/, '').trim();
    return JSON.parse(cleaned) as T;
  } catch {
    return fallback;
  }
}

function buildContextFromDocs(docs: Array<{ id: string; title: string; extractedText: string }>, query: string, maxChars = 24000) {
  const allChunks: Array<{ documentId: string; documentTitle: string; pageNumber: number; content: string }> = [];
  for (const doc of docs) {
    const pageChunks = chunkTextByPage(doc.extractedText, 1200, 150);
    for (const ch of pageChunks) {
      allChunks.push({
        documentId: doc.id,
        documentTitle: doc.title,
        pageNumber: ch.pageNumber,
        content: ch.content,
      });
    }
  }
  const ranked = rankChunksHybrid(query, allChunks, 6);
  let total = 0;
  const chosen: typeof ranked = [];
  for (const item of ranked) {
    if (total + item.content.length > maxChars && chosen.length > 0) break;
    chosen.push(item);
    total += item.content.length;
  }
  const contextText = chosen
    .map((c, idx) => `[Source ${idx + 1} | Document: "${c.documentTitle}" | Page ${c.pageNumber} | Relevance ${c.score}%]\n${c.content}`)
    .join('\n\n---\n\n');

  const citations = chosen.slice(0, 6).map((c) => ({
    documentId: c.documentId,
    documentTitle: c.documentTitle,
    pageNumber: c.pageNumber,
    excerpt: c.content.slice(0, 220).replace(/\s+/g, ' ').trim(),
    score: c.score,
  }));

  return { contextText, citations };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const app = express();
app.use(express.json({ limit: '15mb' }));

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// 1. Health check
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    ollamaConfigured: Boolean(resolveOllamaConfig()),
    ollamaModelsSupported: true,
    defaultModel: DEFAULT_GEMINI_MODEL,
    models: ['gemini-3.5-flash-lite', 'gemini-helium'],
  });
});

// 1b. Ollama connectivity check & installed model discovery
app.get('/api/ollama/status', async (_req, res) => {
  const status = await fetchOllamaStatus();
  res.json(status);
});

app.post('/api/ollama/test', async (req, res) => {
  const schema = z.object({ ollamaBaseUrl: z.string().max(300).optional() });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ configured: false, reachable: false, baseUrlSource: 'none', models: [], error: 'Invalid Ollama URL payload.' });
    return;
  }
  const status = await fetchOllamaStatus(parsed.data.ollamaBaseUrl);
  res.json(status);
});

// 2. Document Upload, Extraction & OCR (PDF, DOCX, XLSX, CSV, TXT, MD, HTML, PNG, JPG)
app.post('/api/documents/extract', upload.single('file'), async (req, res) => {
  const startedAt = Date.now();
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No file provided.' });
      return;
    }

    const originalName = file.originalname || 'document';
    const ext = path.extname(originalName).toLowerCase();
    const mimeType = file.mimetype || 'application/octet-stream';
    const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex').slice(0, 32);
    const forceOcr = req.body?.forceOcr === 'true';
    const languageHint = (req.body?.languageHint as string) || 'auto';

    let extractedText = '';
    let ocrApplied = false;

    if (ext === '.txt' || ext === '.md' || ext === '.json' || ext === '.csv') {
      extractedText = file.buffer.toString('utf-8');
    } else if (ext === '.html' || ext === '.htm') {
      extractedText = file.buffer
        .toString('utf-8')
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    } else if (ext === '.docx') {
      const result = await mammoth.extractRawText({ buffer: file.buffer });
      extractedText = result.value || '';
    } else if (ext === '.xlsx' || ext === '.xls') {
      const workbook = XLSX.read(file.buffer, { type: 'buffer' });
      const parts: string[] = [];
      workbook.SheetNames.forEach((name, idx) => {
        const sheet = workbook.Sheets[name];
        const csv = XLSX.utils.sheet_to_csv(sheet);
        parts.push(`[PAGE ${idx + 1}]\nSheet: ${name}\n${csv}`);
      });
      extractedText = parts.join('\n\n');
    } else if (ext === '.pdf' || mimeType === 'application/pdf') {
      ocrApplied = true;
      const cacheKey = makeCacheKey('extract_pdf', { checksum, languageHint });
      const { data: ocrText } = await runCachedGemini(cacheKey, 60 * 60 * 1000, async () => {
        const base64Pdf = file.buffer.toString('base64');
        const interaction = await callGeminiWithRetry(
          () =>
            ai.interactions.create(
              {
                model: DEFAULT_GEMINI_MODEL,
                input: [
                  { type: 'document', mime_type: 'application/pdf', data: base64Pdf },
                  {
                    type: 'text',
                    text: `Extract ALL readable text from this PDF accurately, including scanned pages, tables (in Markdown), headings, and Tamil or English scripts (hint: ${languageHint}). Insert exact page markers like [PAGE 1], [PAGE 2], etc. Do not invent or omit text.`,
                  },
                ],
                generation_config: { thinking_level: 'minimal', max_output_tokens: 4096 },
                store: false,
              },
              { maxRetries: 0 } as Record<string, unknown>
            ),
          { endpoint: '/api/documents/extract(pdf)', model: DEFAULT_GEMINI_MODEL }
        );
        return interaction.output_text || '';
      });
      extractedText = ocrText;
    } else if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext) || mimeType.startsWith('image/')) {
      ocrApplied = true;
      const normalizedMime = mimeType.startsWith('image/') ? mimeType : 'image/png';
      const cacheKey = makeCacheKey('extract_img', { checksum, languageHint });
      const { data: ocrText } = await runCachedGemini(cacheKey, 60 * 60 * 1000, async () => {
        const base64Img = file.buffer.toString('base64');
        const interaction = await callGeminiWithRetry(
          () =>
            ai.interactions.create(
              {
                model: DEFAULT_GEMINI_MODEL,
                input: [
                  { type: 'image', mime_type: normalizedMime, data: base64Img },
                  {
                    type: 'text',
                    text: `Perform high-accuracy OCR on this image (${languageHint === 'ta' ? 'Tamil and English' : languageHint}). Extract every heading, paragraph, list, and table cleanly in Markdown format, prefixed with [PAGE 1]. Preserve original Tamil and English text verbatim.`,
                  },
                ],
                generation_config: { thinking_level: 'minimal', max_output_tokens: 4096 },
                store: false,
              },
              { maxRetries: 0 } as Record<string, unknown>
            ),
          { endpoint: '/api/documents/extract(img)', model: DEFAULT_GEMINI_MODEL }
        );
        return interaction.output_text || '';
      });
      extractedText = ocrText;
    } else {
      // Fallback UTF-8 attempt for other text-like files (.doc/.pptx note)
      const fallbackText = file.buffer.toString('utf-8').replace(/[^\x20-\x7E\n\r\t\u0B80-\u0BFF]/g, ' ').replace(/\s+/g, ' ').trim();
      if (fallbackText.length > 40) {
        extractedText = fallbackText;
      } else {
        res.status(415).json({ error: `Unsupported binary format (${ext || mimeType}). Please upload PDF, DOCX, XLSX, CSV, TXT, MD, HTML, PNG, or JPG.` });
        return;
      }
    }

    if (forceOcr && !ocrApplied && (ext === '.pdf' || mimeType.startsWith('image/'))) {
      ocrApplied = true;
    }

    const cappedText = extractedText.slice(0, 140000);
    const words = cappedText.split(/\s+/).filter(Boolean);
    const wordCount = words.length;
    const chunks = chunkTextByPage(cappedText, 1300, 180);
    const maxPage = chunks.reduce((m, c) => Math.max(m, c.pageNumber), 1);
    const language = detectLanguage(cappedText);

    // Quick summary + classification with default fast model (cached by checksum; skipped for tiny texts)
    let summary = '';
    let classification = 'General Document';
    const summaryExcerpt = selectRelevantText(cappedText, null, 6000);
    if (cappedText.trim().length > 120) {
      const sumCacheKey = makeCacheKey('extract_summary', { checksum, model: DEFAULT_GEMINI_MODEL });
      try {
        const { data: parsedSum } = await runCachedGemini(sumCacheKey, 60 * 60 * 1000, async () => {
          const sumInteraction = await callGeminiWithRetry(
            () =>
              ai.interactions.create(
                {
                  model: DEFAULT_GEMINI_MODEL,
                  system_instruction: 'Return valid JSON with keys: "summary" (2-4 concise sentences capturing core purpose, facts, and takeaways) and "classification" (short 1-3 word category like "Research Paper", "Contract", "Lecture Notes", "Financial Report", "Technical Spec", "Study Guide").',
                  input: `Filename: ${originalName}\n\nDocument excerpt:\n${summaryExcerpt}`,
                  response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: {
                      type: 'object',
                      properties: {
                        summary: { type: 'string' },
                        classification: { type: 'string' },
                      },
                      required: ['summary', 'classification'],
                    },
                  },
                  generation_config: { thinking_level: 'minimal', max_output_tokens: 300 },
                  store: false,
                },
                { maxRetries: 0 } as Record<string, unknown>
              ),
            { endpoint: '/api/documents/extract(summary)', model: DEFAULT_GEMINI_MODEL }
          );
          return safeJsonParse<{ summary?: string; classification?: string }>(sumInteraction.output_text, {});
        });
        summary = (parsedSum.summary || cappedText.slice(0, 280)).slice(0, 11000);
        classification = (parsedSum.classification || 'General Document').slice(0, 75);
      } catch (sumErr) {
        // Keep extracted text usable even if the optional auto-summary hits quota
        parseGeminiError(sumErr, DEFAULT_GEMINI_MODEL, '/api/documents/extract(summary)');
        summary = cappedText.slice(0, 280).trim();
      }
    } else if (cappedText.trim().length > 0) {
      summary = cappedText.trim().slice(0, 280);
    }

    res.json({
      fileName: originalName,
      mimeType,
      sizeBytes: file.size,
      checksum,
      extractedText: cappedText,
      wordCount,
      pageCount: Math.max(1, maxPage),
      language,
      ocrApplied,
      summary,
      classification,
      chunks: chunks.slice(0, 35),
      model: DEFAULT_GEMINI_MODEL,
      latencyMs: Date.now() - startedAt,
      tokensEstimated: estimateTokens(summaryExcerpt) + estimateTokens(summary),
    });
  } catch (error) {
    sendGeminiErrorResponse(res, error, DEFAULT_GEMINI_MODEL, '/api/documents/extract');
  }
});

// 3. Dedicated OCR endpoint for uploaded images / scanned PDFs (Tamil & English)
app.post('/api/ai/ocr', upload.single('file'), async (req, res) => {
  const startedAt = Date.now();
  const resolved = resolveModel(req.body?.model);
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please attach an image or PDF file for OCR.' });
      return;
    }
    const language = (req.body?.language as string) || 'bilingual';
    const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex').slice(0, 32);
    const isPdf = file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf');
    const prompt =
      language === 'ta'
        ? 'Perform high-precision Tamil & English OCR. Output all Tamil script verbatim, preserve structure and Markdown tables, and add [PAGE N] markers.'
        : language === 'bilingual'
          ? 'Extract all text verbatim in both Tamil and English. Preserve headings, lists, and Markdown tables. Include an English translation summary at the end if Tamil text is present.'
          : 'Extract all readable text, headings, lists, and Markdown tables verbatim from this file.';

    const { data: text, cached, model, fallbackUsed, fallbackReason } = await runWithDailyQuotaFallback(
      resolved.model,
      resolved.fallbackUsed,
      resolved.fallbackReason,
      '/api/ai/ocr',
      (activeModel) => {
        const cacheKey = makeCacheKey('ocr', { checksum, language, model: activeModel });
        return runCachedGemini(cacheKey, 60 * 60 * 1000, async () => {
          const block = isPdf
            ? { type: 'document' as const, mime_type: 'application/pdf', data: file.buffer.toString('base64') }
            : { type: 'image' as const, mime_type: file.mimetype || 'image/png', data: file.buffer.toString('base64') };

          const interaction = await callGeminiWithRetry(
            () =>
              ai.interactions.create(
                {
                  model: activeModel,
                  input: [block, { type: 'text', text: prompt }],
                  generation_config: { thinking_level: 'minimal', max_output_tokens: 4096 },
                  store: false,
                },
                { maxRetries: 0 } as Record<string, unknown>
              ),
            { endpoint: '/api/ai/ocr', model: activeModel }
          );
          return interaction.output_text || '';
        });
      }
    );

    res.json({
      text,
      model,
      fallbackUsed,
      fallbackReason,
      cached,
      language: detectLanguage(text),
      wordCount: text.split(/\s+/).filter(Boolean).length,
      latencyMs: Date.now() - startedAt,
      tokensEstimated: cached ? 0 : estimateTokens(text) + 500,
    });
  } catch (error) {
    sendGeminiErrorResponse(res, error, resolved.model, '/api/ai/ocr');
  }
});

// 4. Streaming Document-Grounded RAG Chat (SSE)
const chatSchema = z.object({
  question: z.string().min(1).max(6000),
  model: z.string().optional(),
  ollamaBaseUrl: z.string().max(300).optional(),
  language: z.enum(['en', 'ta', 'bilingual']).optional(),
  mode: z.enum(['single', 'multi', 'workspace', 'tutor', 'voice']).optional(),
  documents: z.array(z.object({ id: z.string(), title: z.string(), extractedText: z.string() })).max(12),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() })).max(16).optional(),
});

app.post('/api/ai/chat/stream', async (req, res) => {
  const startedAt = Date.now();
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat request payload.' });
    return;
  }

  const { question, model: reqModel, ollamaBaseUrl, language = 'en', mode = 'single', documents, history = [] } = parsed.data;
  const requestedOllama = isOllamaModelId(reqModel);
  const resolved = resolveModel(reqModel);
  let activeModel = resolved.model;
  let fallbackUsed = resolved.fallbackUsed;
  let fallbackReason = resolved.fallbackReason;
  const { contextText, citations } = buildContextFromDocs(documents, question, 10000);

  const langRule =
    language === 'ta'
      ? 'Respond clearly in natural Tamil (keep technical terms in English brackets when helpful).'
      : language === 'bilingual'
        ? 'Respond bilingually: give the answer clearly in English first, then a concise Tamil explanation.'
        : 'Respond clearly in English.';

  const systemInstruction = `You are DocuMind AI, an enterprise document intelligence assistant.
Answer strictly grounded in the provided document context below. Whenever you cite a fact, include an inline citation like [Document Title, p.X]. If the answer cannot be found in the documents, explicitly state what is missing instead of fabricating facts.
${langRule}
Be direct, concise, and format responses using clean Markdown.
Mode: ${mode}.`;

  // Send SSE headers (disable proxy buffering for instant token streaming)
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  if (!requestedOllama) {
    sendEvent({ type: 'meta', citations, model: activeModel, fallbackUsed, fallbackReason });
  }

  try {
    // Stream directly from Ollama if user selected an Ollama model
    if (requestedOllama && reqModel) {
      const ollamaMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [
        ...history.slice(-4).map((h) => ({ role: h.role, content: h.content.slice(0, 600) })),
        {
          role: 'user',
          content: `${contextText ? `GROUNDED DOCUMENT CONTEXT:\n${contextText}\n\n` : ''}CURRENT QUESTION:\n${question}`,
        },
      ];
      sendEvent({ type: 'meta', citations, model: reqModel, fallbackUsed: false });
      const ollamaResult = await streamOllamaChat(
        reqModel,
        systemInstruction,
        ollamaMessages,
        (chunk) => sendEvent({ type: 'delta', text: chunk }),
        ollamaBaseUrl
      );
      if (ollamaResult.ok) {
        sendEvent({
          type: 'done',
          tokensUsed: estimateTokens(ollamaResult.text + contextText + question),
          latencyMs: Date.now() - startedAt,
          model: reqModel,
          fallbackUsed: false,
          cached: false,
        });
        res.end();
        return;
      }
      fallbackUsed = true;
      fallbackReason = ollamaResult.reason;
      activeModel = DEFAULT_GEMINI_MODEL;
      sendEvent({ type: 'meta', citations, model: activeModel, fallbackUsed: true, fallbackReason });
    }

    const historyText = history
      .slice(-4)
      .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.content.slice(0, 600)}`)
      .join('\n\n');

    const fullInput = [
      contextText ? `GROUNDED DOCUMENT CONTEXT:\n${contextText}` : 'No document text provided; answer generally and remind the user to select or upload a document.',
      historyText ? `CONVERSATION HISTORY:\n${historyText}` : '',
      `CURRENT QUESTION:\n${question}`,
    ]
      .filter(Boolean)
      .join('\n\n===\n\n');

    const openStreamForModel = async (targetModel: string) => {
      const cacheKey = makeCacheKey('chat', { model: targetModel, language, mode, fullInput });
      const cachedReply = getCachedValue<string>(cacheKey);
      if (cachedReply !== null) {
        return { cachedReply, stream: null, cacheKey };
      }
      const stream = await callGeminiWithRetry(
        () =>
          ai.interactions.create(
            {
              model: targetModel,
              system_instruction: systemInstruction,
              input: fullInput,
              generation_config: { thinking_level: 'minimal', max_output_tokens: 1200 },
              stream: true,
              store: false,
            },
            { maxRetries: 0 } as Record<string, unknown>
          ),
        { endpoint: '/api/ai/chat/stream', model: targetModel }
      );
      return { cachedReply: null, stream, cacheKey };
    };

    let streamResult: Awaited<ReturnType<typeof openStreamForModel>>;
    try {
      streamResult = await openStreamForModel(activeModel);
    } catch (streamErr) {
      const parsedErr =
        streamErr instanceof GeminiCallError
          ? streamErr.parsed
          : parseGeminiError(streamErr, activeModel, '/api/ai/chat/stream', { silent: true });
      if (activeModel !== DEFAULT_GEMINI_MODEL && parsedErr.quotaType === 'daily') {
        const waitHint = parsedErr.retryDelaySeconds ? ` (resets in ~${formatDuration(parsedErr.retryDelaySeconds)})` : '';
        fallbackReason = `${activeModel} reached its daily free-tier limit${waitHint}. Using ${DEFAULT_GEMINI_MODEL}.`;
        console.warn(`[Gemini Fallback] endpoint=/api/ai/chat/stream from=${activeModel} to=${DEFAULT_GEMINI_MODEL} reason=daily_quota`);
        activeModel = DEFAULT_GEMINI_MODEL;
        fallbackUsed = true;
        sendEvent({ type: 'meta', citations, model: activeModel, fallbackUsed, fallbackReason });
        streamResult = await openStreamForModel(activeModel);
      } else {
        throw streamErr;
      }
    }

    if (streamResult.cachedReply !== null) {
      sendEvent({ type: 'delta', text: streamResult.cachedReply });
      sendEvent({
        type: 'done',
        tokensUsed: 0,
        latencyMs: Date.now() - startedAt,
        model: activeModel,
        fallbackUsed,
        fallbackReason,
        cached: true,
      });
      res.end();
      return;
    }

    let totalText = '';
    for await (const event of streamResult.stream!) {
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        totalText += event.delta.text;
        sendEvent({ type: 'delta', text: event.delta.text });
      }
    }

    if (totalText.trim()) {
      setCachedValue(streamResult.cacheKey, totalText, 10 * 60 * 1000);
    }

    sendEvent({
      type: 'done',
      tokensUsed: estimateTokens(fullInput + totalText),
      latencyMs: Date.now() - startedAt,
      model: activeModel,
      fallbackUsed,
      fallbackReason,
      cached: false,
    });
    res.end();
  } catch (error) {
    const parsedErr =
      error instanceof GeminiCallError ? error.parsed : parseGeminiError(error, activeModel, '/api/ai/chat/stream');
    sendEvent({
      type: 'error',
      error: parsedErr.message,
      model: parsedErr.model,
      quotaType: parsedErr.quotaType,
      retryAfterSeconds: parsedErr.retryDelaySeconds,
    });
    res.end();
  }
});

// 5. Hybrid RAG Search Inspector
app.post('/api/rag/search', (req, res) => {
  const schema = z.object({
    query: z.string().min(1).max(1000),
    documents: z.array(z.object({ id: z.string(), title: z.string(), extractedText: z.string() })).max(20),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid search query.' });
    return;
  }
  const allChunks: Array<{ documentId: string; documentTitle: string; pageNumber: number; content: string }> = [];
  for (const d of parsed.data.documents) {
    for (const ch of chunkTextByPage(d.extractedText, 1100, 140)) {
      allChunks.push({ documentId: d.id, documentTitle: d.title, pageNumber: ch.pageNumber, content: ch.content });
    }
  }
  const results = rankChunksHybrid(parsed.data.query, allChunks, 12);
  res.json({ results });
});

// 6. AI Summarizer & Study Notes Generator
app.post('/api/ai/summarize', async (req, res) => {
  const startedAt = Date.now();
  const schema = z.object({
    title: z.string(),
    text: z.string().min(20).max(100000),
    mode: z.enum(['short', 'detailed', 'executive', 'bullet', 'chapter', 'definitions', 'dates', 'action_items', 'notes', 'outline', 'exam_prep']),
    language: z.enum(['en', 'ta', 'bilingual']).optional(),
    model: z.string().optional(),
    ollamaBaseUrl: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid summarization request.' });
    return;
  }
  const { title, text, mode, language = 'en', model: reqModel, ollamaBaseUrl } = parsed.data;
  const resolved = resolveModel(reqModel);

  const modePromptMap: Record<string, string> = {
    short: 'Write a crisp 1-paragraph summary (4-6 sentences) covering the main message.',
    detailed: 'Write a comprehensive detailed summary organized by themes with clear headings.',
    executive: 'Write an executive briefing: Context, Core Findings, Risks/Implications, and Strategic Recommendations.',
    bullet: 'Extract the most important takeaways as clear, high-signal bullet points.',
    chapter: 'Create a section-by-section / chapter-wise summary with page references where present.',
    definitions: 'Extract a structured glossary of key terms, acronyms, and exact definitions from the document.',
    dates: 'Extract all important dates, deadlines, milestones, and numerical metrics in a Markdown table.',
    action_items: 'Extract concrete action items, responsibilities, and next steps mentioned or implied in the document.',
    notes: 'Create clean, structured study notes ideal for revision with bold terms and examples.',
    outline: 'Generate a hierarchical outline of the document topics and subtopics.',
    exam_prep: 'Generate an exam preparation sheet with likely essay/short questions, key formulas or frameworks, and common pitfalls.',
  };

  const langRule =
    language === 'ta' ? 'Write the entire output in Tamil.' : language === 'bilingual' ? 'Provide the output in English followed by a Tamil summary.' : 'Write in clear English.';

  const excerpt = selectRelevantText(text, null, 10000);
  const sysInstr = `You are DocuMind AI's expert editor and study note architect. Output crisp Markdown grounded strictly in the provided text. ${langRule}`;
  const userPrompt = `Document Title: ${title}\nTask: ${modePromptMap[mode]}\n\nDocument Excerpt:\n${excerpt}`;

  let ollamaFallbackReason: string | undefined;
  if (isOllamaModelId(reqModel) && reqModel) {
    const oRes = await callOllamaText(reqModel, sysInstr, userPrompt, { customBaseUrl: ollamaBaseUrl, maxTokens: 1200 });
    if (oRes.ok) {
      res.json({
        content: oRes.text,
        model: reqModel,
        fallbackUsed: false,
        cached: false,
        latencyMs: Date.now() - startedAt,
        tokensEstimated: estimateTokens(excerpt + oRes.text),
      });
      return;
    }
    ollamaFallbackReason = oRes.reason;
  }

  try {
    const { data: output, cached, model, fallbackUsed, fallbackReason } = await runWithDailyQuotaFallback(
      resolved.model,
      Boolean(ollamaFallbackReason) || resolved.fallbackUsed,
      ollamaFallbackReason || resolved.fallbackReason,
      '/api/ai/summarize',
      (activeModel) => {
        const cacheKey = makeCacheKey('summarize', { title, excerpt, mode, language, model: activeModel });
        return runCachedGemini(cacheKey, 15 * 60 * 1000, async () => {
          const interaction = await callGeminiWithRetry(
            () =>
              ai.interactions.create(
                {
                  model: activeModel,
                  system_instruction: sysInstr,
                  input: userPrompt,
                  generation_config: { thinking_level: 'minimal', max_output_tokens: 1200 },
                  store: false,
                },
                { maxRetries: 0 } as Record<string, unknown>
              ),
            { endpoint: '/api/ai/summarize', model: activeModel }
          );
          return interaction.output_text || '';
        });
      }
    );
    res.json({
      content: output,
      model,
      fallbackUsed,
      fallbackReason,
      cached,
      latencyMs: Date.now() - startedAt,
      tokensEstimated: cached ? 0 : estimateTokens(excerpt + output),
    });
  } catch (error) {
    sendGeminiErrorResponse(res, error, resolved.model, '/api/ai/summarize');
  }
});

// 7. AI Tutor
app.post('/api/ai/tutor', async (req, res) => {
  const startedAt = Date.now();
  const schema = z.object({
    topic: z.string().min(1).max(2000),
    documentText: z.string().max(50000).optional(),
    documentTitle: z.string().optional(),
    level: z.enum(['beginner', 'intermediate', 'advanced']),
    style: z.enum(['explain', 'step_by_step', 'examples', 'study_plan', 'exam_qa']),
    language: z.enum(['en', 'ta', 'bilingual']).optional(),
    model: z.string().optional(),
    ollamaBaseUrl: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid tutor request.' });
    return;
  }
  const { topic, documentText = '', documentTitle = '', level, style, language = 'en', model: reqModel, ollamaBaseUrl } = parsed.data;
  const resolved = resolveModel(reqModel);
  const styleDesc: Record<string, string> = {
    explain: 'Give a clear conceptual explanation tailored to the student level.',
    step_by_step: 'Break this down step-by-step with numbered stages and check-for-understanding prompts.',
    examples: 'Teach using 3 vivid real-world analogies and practical worked examples.',
    study_plan: 'Build a structured 7-day study plan with daily objectives, review blocks, and active recall tasks.',
    exam_qa: 'Provide likely exam questions with model answers and marking rubric tips.',
  };
  const langRule = language === 'ta' ? 'Explain in Tamil.' : language === 'bilingual' ? 'Explain bilingually in English and Tamil.' : 'Explain in English.';
  const excerpt = documentText ? selectRelevantText(documentText, topic, 8000) : '';
  const sysInstr = `You are an encouraging, rigorous AI Tutor inside DocuMind AI. Teaching level: ${level}. ${styleDesc[style]} ${langRule} Ground explanations in the attached document when provided, and end with 2 thoughtful follow-up practice questions.`;
  const userPrompt = `${excerpt ? `Relevant Document Excerpts (${documentTitle}):\n${excerpt}\n\n` : ''}Topic / Student Request: ${topic}`;

  let ollamaFallbackReason: string | undefined;
  if (isOllamaModelId(reqModel) && reqModel) {
    const oRes = await callOllamaText(reqModel, sysInstr, userPrompt, { customBaseUrl: ollamaBaseUrl, maxTokens: 1200 });
    if (oRes.ok) {
      res.json({
        content: oRes.text,
        model: reqModel,
        fallbackUsed: false,
        cached: false,
        latencyMs: Date.now() - startedAt,
        tokensEstimated: estimateTokens(oRes.text + topic + excerpt),
      });
      return;
    }
    ollamaFallbackReason = oRes.reason;
  }

  try {
    const { data: content, cached, model, fallbackUsed, fallbackReason } = await runWithDailyQuotaFallback(
      resolved.model,
      Boolean(ollamaFallbackReason) || resolved.fallbackUsed,
      ollamaFallbackReason || resolved.fallbackReason,
      '/api/ai/tutor',
      (activeModel) => {
        const cacheKey = makeCacheKey('tutor', { topic: topic.trim(), documentTitle, excerpt, level, style, language, model: activeModel });
        return runCachedGemini(cacheKey, 15 * 60 * 1000, async () => {
          const interaction = await callGeminiWithRetry(
            () =>
              ai.interactions.create(
                {
                  model: activeModel,
                  system_instruction: sysInstr,
                  input: userPrompt,
                  generation_config: { thinking_level: 'minimal', max_output_tokens: 1200 },
                  store: false,
                },
                { maxRetries: 0 } as Record<string, unknown>
              ),
            { endpoint: '/api/ai/tutor', model: activeModel }
          );
          return interaction.output_text || '';
        });
      }
    );
    res.json({
      content,
      model,
      fallbackUsed,
      fallbackReason,
      cached,
      latencyMs: Date.now() - startedAt,
      tokensEstimated: cached ? 0 : estimateTokens(content + topic + excerpt),
    });
  } catch (error) {
    sendGeminiErrorResponse(res, error, resolved.model, '/api/ai/tutor');
  }
});

// 8. Quiz Generator
app.post('/api/ai/quiz', async (req, res) => {
  const startedAt = Date.now();
  const schema = z.object({
    title: z.string(),
    text: z.string().min(40).max(50000),
    difficulty: z.enum(['easy', 'medium', 'hard']),
    count: z.number().int().min(1).max(20),
    types: z.array(z.enum(['mcq', 'true_false', 'fill_blank', 'short_answer'])).min(1),
    language: z.enum(['en', 'ta', 'bilingual']).optional(),
    model: z.string().optional(),
    ollamaBaseUrl: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid quiz request.' });
    return;
  }
  const { title, text, difficulty, count, types, language = 'en', model: reqModel, ollamaBaseUrl } = parsed.data;
  const resolved = resolveModel(reqModel);
  const excerpt = selectRelevantText(text, null, 9000);
  const sysInstr = `Generate exactly ${count} grounded quiz questions from the document as JSON {"questions":[{"type":"mcq"|"true_false"|"fill_blank"|"short_answer","question":"...","options":["..."],"correctAnswer":"...","explanation":"..."}]}. Difficulty: ${difficulty}. Allowed types: ${types.join(', ')}. Language: ${language}. For true_false, options must be ["True", "False"]. For mcq, provide 4 distinct options where correctAnswer matches one option verbatim. For fill_blank or short_answer, options must be []. Include a clear explanation for every answer.`;
  const userPrompt = `Document: ${title}\n\nContent:\n${excerpt}`;

  const normalizeQuestions = (rawText: string | undefined) => {
    const result = safeJsonParse<{ questions?: Array<{ type: string; question: string; options: string[]; correctAnswer: string; explanation: string }> }>(rawText, { questions: [] });
    return (result.questions || []).slice(0, count).map((q, idx) => ({
      id: `q_${idx + 1}`,
      type: ['mcq', 'true_false', 'fill_blank', 'short_answer'].includes(q.type) ? q.type : 'mcq',
      question: q.question,
      options: Array.isArray(q.options) ? q.options : [],
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
    }));
  };

  let ollamaFallbackReason: string | undefined;
  if (isOllamaModelId(reqModel) && reqModel) {
    const oRes = await callOllamaText(reqModel, sysInstr, userPrompt, { customBaseUrl: ollamaBaseUrl, json: true, maxTokens: 1800 });
    if (oRes.ok) {
      const questions = normalizeQuestions(oRes.text);
      if (questions.length > 0) {
        res.json({ questions, model: reqModel, fallbackUsed: false, cached: false, latencyMs: Date.now() - startedAt, tokensEstimated: estimateTokens(excerpt) + 600 });
        return;
      }
      ollamaFallbackReason = `Ollama returned invalid quiz JSON · fell back to ${DEFAULT_GEMINI_MODEL}.`;
    } else {
      ollamaFallbackReason = oRes.reason;
    }
  }

  try {
    const { data: questions, cached, model, fallbackUsed, fallbackReason } = await runWithDailyQuotaFallback(
      resolved.model,
      Boolean(ollamaFallbackReason) || resolved.fallbackUsed,
      ollamaFallbackReason || resolved.fallbackReason,
      '/api/ai/quiz',
      (activeModel) => {
        const cacheKey = makeCacheKey('quiz', { title, excerpt, difficulty, count, types: [...types].sort(), language, model: activeModel });
        return runCachedGemini(cacheKey, 15 * 60 * 1000, async () => {
          const interaction = await callGeminiWithRetry(
            () =>
              ai.interactions.create(
                {
                  model: activeModel,
                  system_instruction: sysInstr,
                  input: userPrompt,
                  response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: {
                      type: 'object',
                      properties: {
                        questions: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              type: { type: 'string' },
                              question: { type: 'string' },
                              options: { type: 'array', items: { type: 'string' } },
                              correctAnswer: { type: 'string' },
                              explanation: { type: 'string' },
                            },
                            required: ['type', 'question', 'options', 'correctAnswer', 'explanation'],
                          },
                        },
                      },
                      required: ['questions'],
                    },
                  },
                  generation_config: { thinking_level: 'minimal', max_output_tokens: 1800 },
                  store: false,
                },
                { maxRetries: 0 } as Record<string, unknown>
              ),
            { endpoint: '/api/ai/quiz', model: activeModel }
          );
          return normalizeQuestions(interaction.output_text);
        });
      }
    );
    res.json({ questions, model, fallbackUsed, fallbackReason, cached, latencyMs: Date.now() - startedAt, tokensEstimated: cached ? 0 : estimateTokens(excerpt) + 600 });
  } catch (error) {
    sendGeminiErrorResponse(res, error, resolved.model, '/api/ai/quiz');
  }
});

// 9. Flashcard Generator
app.post('/api/ai/flashcards', async (req, res) => {
  const startedAt = Date.now();
  const schema = z.object({
    title: z.string(),
    text: z.string().min(40).max(50000),
    count: z.number().int().min(3).max(25),
    language: z.enum(['en', 'ta', 'bilingual']).optional(),
    model: z.string().optional(),
    ollamaBaseUrl: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid flashcard request.' });
    return;
  }
  const { title, text, count, language = 'en', model: reqModel, ollamaBaseUrl } = parsed.data;
  const resolved = resolveModel(reqModel);
  const excerpt = selectRelevantText(text, null, 9000);
  const sysInstr = `Create ${count} high-retention spaced-repetition flashcards grounded in the document as JSON {"cards":[{"front":"...","back":"...","hint":"...","category":"..."}]}. Language: ${language}.`;
  const userPrompt = `Document: ${title}\n\n${excerpt}`;

  const normalizeCards = (rawText: string | undefined) => {
    const result = safeJsonParse<{ cards?: Array<{ front: string; back: string; hint: string; category: string }> }>(rawText, { cards: [] });
    const nowIso = new Date().toISOString();
    return (result.cards || []).slice(0, count).map((c, idx) => ({
      id: `card_${idx + 1}`,
      front: c.front,
      back: c.back,
      hint: c.hint,
      category: c.category,
      confidence: 0,
      nextReviewDate: nowIso,
    }));
  };

  let ollamaFallbackReason: string | undefined;
  if (isOllamaModelId(reqModel) && reqModel) {
    const oRes = await callOllamaText(reqModel, sysInstr, userPrompt, { customBaseUrl: ollamaBaseUrl, json: true, maxTokens: 1500 });
    if (oRes.ok) {
      const cards = normalizeCards(oRes.text);
      if (cards.length > 0) {
        res.json({ cards, model: reqModel, fallbackUsed: false, cached: false, latencyMs: Date.now() - startedAt, tokensEstimated: estimateTokens(excerpt) + 500 });
        return;
      }
      ollamaFallbackReason = `Ollama returned invalid flashcards JSON · fell back to ${DEFAULT_GEMINI_MODEL}.`;
    } else {
      ollamaFallbackReason = oRes.reason;
    }
  }

  try {
    const { data: cards, cached, model, fallbackUsed, fallbackReason } = await runWithDailyQuotaFallback(
      resolved.model,
      Boolean(ollamaFallbackReason) || resolved.fallbackUsed,
      ollamaFallbackReason || resolved.fallbackReason,
      '/api/ai/flashcards',
      (activeModel) => {
        const cacheKey = makeCacheKey('flashcards', { title, excerpt, count, language, model: activeModel });
        return runCachedGemini(cacheKey, 15 * 60 * 1000, async () => {
          const interaction = await callGeminiWithRetry(
            () =>
              ai.interactions.create(
                {
                  model: activeModel,
                  system_instruction: sysInstr,
                  input: userPrompt,
                  response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: {
                      type: 'object',
                      properties: {
                        cards: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              front: { type: 'string' },
                              back: { type: 'string' },
                              hint: { type: 'string' },
                              category: { type: 'string' },
                            },
                            required: ['front', 'back', 'hint', 'category'],
                          },
                        },
                      },
                      required: ['cards'],
                    },
                  },
                  generation_config: { thinking_level: 'minimal', max_output_tokens: 1500 },
                  store: false,
                },
                { maxRetries: 0 } as Record<string, unknown>
              ),
            { endpoint: '/api/ai/flashcards', model: activeModel }
          );
          return normalizeCards(interaction.output_text);
        });
      }
    );
    res.json({ cards, model, fallbackUsed, fallbackReason, cached, latencyMs: Date.now() - startedAt, tokensEstimated: cached ? 0 : estimateTokens(excerpt) + 500 });
  } catch (error) {
    sendGeminiErrorResponse(res, error, resolved.model, '/api/ai/flashcards');
  }
});

// 10. Knowledge Graph / Mind Map / Entity & Timeline Extractor
app.post('/api/ai/mindmap', async (req, res) => {
  const startedAt = Date.now();
  const schema = z.object({
    title: z.string(),
    text: z.string().min(40).max(50000),
    model: z.string().optional(),
    ollamaBaseUrl: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid mind map request.' });
    return;
  }
  const { title, text, model: reqModel, ollamaBaseUrl } = parsed.data;
  const resolved = resolveModel(reqModel);
  const excerpt = selectRelevantText(text, null, 10000);
  const sysInstr = 'Extract a rich knowledge graph and timeline from the document as JSON {"nodes":[{"id":"...","label":"...","type":"root"|"concept"|"person"|"org"|"date"|"metric","description":"...","level":0|1|2}],"edges":[{"source":"...","target":"...","label":"..."}],"timeline":[{"date":"...","title":"...","description":"..."}]}. Include 1 root node (level 0), 4-6 primary concepts/entities (level 1), and 6-12 secondary sub-concepts (level 2).';
  const userPrompt = `Document: ${title}\n\n${excerpt}`;

  const normalizeGraph = (rawText: string | undefined) => {
    const parsedOut = safeJsonParse<{
      nodes?: Array<{ id: string; label: string; type: string; description: string; level: number }>;
      edges?: Array<{ source: string; target: string; label: string }>;
      timeline?: Array<{ date: string; title: string; description: string }>;
    }>(rawText, { nodes: [], edges: [], timeline: [] });

    const nodes = (parsedOut.nodes || []).slice(0, 24).map((n, i) => ({
      id: n.id || `n_${i}`,
      label: String(n.label || '').slice(0, 50),
      type: ['root', 'concept', 'person', 'org', 'date', 'metric'].includes(n.type) ? n.type : 'concept',
      description: (n.description || '').slice(0, 240),
      level: Math.min(2, Math.max(0, Number(n.level) || (i === 0 ? 0 : 1))),
    })).filter((n) => n.label.length > 0);
    const validIds = new Set(nodes.map((n) => n.id));
    const edges = (parsedOut.edges || [])
      .filter((e) => validIds.has(e.source) && validIds.has(e.target))
      .slice(0, 40)
      .map((e, i) => ({ id: `e_${i}`, source: e.source, target: e.target, label: (e.label || 'relates to').slice(0, 40) }));

    return { nodes, edges, timeline: (parsedOut.timeline || []).slice(0, 12) };
  };

  let ollamaFallbackReason: string | undefined;
  if (isOllamaModelId(reqModel) && reqModel) {
    const oRes = await callOllamaText(reqModel, sysInstr, userPrompt, { customBaseUrl: ollamaBaseUrl, json: true, maxTokens: 1800 });
    if (oRes.ok) {
      const graph = normalizeGraph(oRes.text);
      if (graph.nodes.length > 0) {
        res.json({ ...graph, model: reqModel, fallbackUsed: false, cached: false, latencyMs: Date.now() - startedAt, tokensEstimated: estimateTokens(excerpt) + 800 });
        return;
      }
      ollamaFallbackReason = `Ollama returned invalid mind map JSON · fell back to ${DEFAULT_GEMINI_MODEL}.`;
    } else {
      ollamaFallbackReason = oRes.reason;
    }
  }

  try {
    const { data: graph, cached, model, fallbackUsed, fallbackReason } = await runWithDailyQuotaFallback(
      resolved.model,
      Boolean(ollamaFallbackReason) || resolved.fallbackUsed,
      ollamaFallbackReason || resolved.fallbackReason,
      '/api/ai/mindmap',
      (activeModel) => {
        const cacheKey = makeCacheKey('mindmap', { title, excerpt, model: activeModel });
        return runCachedGemini(cacheKey, 15 * 60 * 1000, async () => {
          const interaction = await callGeminiWithRetry(
            () =>
              ai.interactions.create(
                {
                  model: activeModel,
                  system_instruction: sysInstr,
                  input: userPrompt,
                  response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: {
                      type: 'object',
                      properties: {
                        nodes: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              id: { type: 'string' },
                              label: { type: 'string' },
                              type: { type: 'string' },
                              description: { type: 'string' },
                              level: { type: 'integer' },
                            },
                            required: ['id', 'label', 'type', 'description', 'level'],
                          },
                        },
                        edges: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              source: { type: 'string' },
                              target: { type: 'string' },
                              label: { type: 'string' },
                            },
                            required: ['source', 'target', 'label'],
                          },
                        },
                        timeline: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              date: { type: 'string' },
                              title: { type: 'string' },
                              description: { type: 'string' },
                            },
                            required: ['date', 'title', 'description'],
                          },
                        },
                      },
                      required: ['nodes', 'edges', 'timeline'],
                    },
                  },
                  generation_config: { thinking_level: 'minimal', max_output_tokens: 1800 },
                  store: false,
                },
                { maxRetries: 0 } as Record<string, unknown>
              ),
            { endpoint: '/api/ai/mindmap', model: activeModel }
          );
          return normalizeGraph(interaction.output_text);
        });
      }
    );

    res.json({
      ...graph,
      model,
      fallbackUsed,
      fallbackReason,
      cached,
      latencyMs: Date.now() - startedAt,
      tokensEstimated: cached ? 0 : estimateTokens(excerpt) + 800,
    });
  } catch (error) {
    sendGeminiErrorResponse(res, error, resolved.model, '/api/ai/mindmap');
  }
});

// 11. Document Comparison (Real diffing + semantic AI analysis)
app.post('/api/ai/compare', async (req, res) => {
  const startedAt = Date.now();
  const schema = z.object({
    docATitle: z.string(),
    docAText: z.string().min(10).max(50000),
    docBTitle: z.string(),
    docBText: z.string().min(10).max(50000),
    model: z.string().optional(),
    ollamaBaseUrl: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid comparison payload.' });
    return;
  }
  const { docATitle, docAText, docBTitle, docBText, model: reqModel, ollamaBaseUrl } = parsed.data;
  const resolved = resolveModel(reqModel);

  // Deterministic Jaccard + sentence diff similarity score
  const wordsA = new Set(docAText.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  const wordsB = new Set(docBText.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  let intersect = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) intersect++;
  }
  const union = wordsA.size + wordsB.size - intersect || 1;
  const similarityScore = Math.round((intersect / union) * 100);

  const sentenceDiffs = diffSentences(docAText.slice(0, 8000), docBText.slice(0, 8000))
    .filter((d) => d.value.trim().length > 0)
    .slice(0, 80)
    .map((d) => ({ value: d.value, added: Boolean(d.added), removed: Boolean(d.removed) }));

  const excerptA = selectRelevantText(docAText, null, 6000);
  const excerptB = selectRelevantText(docBText, null, 6000);
  const sysInstr = 'Compare Document A and Document B deeply. Return JSON with "summary" (Markdown executive comparison highlighting similarities, missing content, changed numbers/clauses, and recommendations) and "differences" (array of up to 10 structured items with section, type: "added"|"removed"|"changed", docAText, docBText, impact).';
  const userPrompt = `DOCUMENT A (${docATitle}):\n${excerptA}\n\n---\n\nDOCUMENT B (${docBTitle}):\n${excerptB}`;

  const normalizeComparison = (rawText: string | undefined) => {
    const out = safeJsonParse<{ summary?: string; differences?: Array<{ section: string; type: string; docAText: string; docBText: string; impact: string }> }>(rawText, {});
    return {
      summary: out.summary || 'Comparison completed.',
      differences: (out.differences || []).slice(0, 12).map((d) => ({
        section: d.section,
        type: ['added', 'removed', 'changed'].includes(d.type) ? d.type : 'changed',
        docAText: (d.docAText || '').slice(0, 400),
        docBText: (d.docBText || '').slice(0, 400),
        impact: (d.impact || '').slice(0, 240),
      })),
    };
  };

  let ollamaFallbackReason: string | undefined;
  if (isOllamaModelId(reqModel) && reqModel) {
    const oRes = await callOllamaText(reqModel, sysInstr, userPrompt, { customBaseUrl: ollamaBaseUrl, json: true, maxTokens: 1400 });
    if (oRes.ok) {
      const comparison = normalizeComparison(oRes.text);
      res.json({
        similarityScore,
        ...comparison,
        sentenceDiffs,
        model: reqModel,
        fallbackUsed: false,
        cached: false,
        latencyMs: Date.now() - startedAt,
        tokensEstimated: estimateTokens(excerptA + excerptB) + 700,
      });
      return;
    }
    ollamaFallbackReason = oRes.reason;
  }

  try {
    const { data: comparison, cached, model, fallbackUsed, fallbackReason } = await runWithDailyQuotaFallback(
      resolved.model,
      Boolean(ollamaFallbackReason) || resolved.fallbackUsed,
      ollamaFallbackReason || resolved.fallbackReason,
      '/api/ai/compare',
      (activeModel) => {
        const cacheKey = makeCacheKey('compare', { docATitle, excerptA, docBTitle, excerptB, model: activeModel });
        return runCachedGemini(cacheKey, 15 * 60 * 1000, async () => {
          const interaction = await callGeminiWithRetry(
            () =>
              ai.interactions.create(
                {
                  model: activeModel,
                  system_instruction: sysInstr,
                  input: userPrompt,
                  response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: {
                      type: 'object',
                      properties: {
                        summary: { type: 'string' },
                        differences: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              section: { type: 'string' },
                              type: { type: 'string' },
                              docAText: { type: 'string' },
                              docBText: { type: 'string' },
                              impact: { type: 'string' },
                            },
                            required: ['section', 'type', 'docAText', 'docBText', 'impact'],
                          },
                        },
                      },
                      required: ['summary', 'differences'],
                    },
                  },
                  generation_config: { thinking_level: 'minimal', max_output_tokens: 1400 },
                  store: false,
                },
                { maxRetries: 0 } as Record<string, unknown>
              ),
            { endpoint: '/api/ai/compare', model: activeModel }
          );
          return normalizeComparison(interaction.output_text);
        });
      }
    );
    res.json({
      similarityScore,
      ...comparison,
      sentenceDiffs,
      model,
      fallbackUsed,
      fallbackReason,
      cached,
      latencyMs: Date.now() - startedAt,
      tokensEstimated: cached ? 0 : estimateTokens(excerptA + excerptB) + 700,
    });
  } catch (error) {
    sendGeminiErrorResponse(res, error, resolved.model, '/api/ai/compare');
  }
});

// 12. Translation (English <-> Tamil)
app.post('/api/ai/translate', async (req, res) => {
  const schema = z.object({
    text: z.string().min(1).max(15000),
    targetLanguage: z.enum(['en', 'ta', 'bilingual']),
    model: z.string().optional(),
    ollamaBaseUrl: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid translation request.' });
    return;
  }
  const reqModel = parsed.data.model;
  const resolved = resolveModel(reqModel);
  const inputText = parsed.data.text.slice(0, 6000);
  const target = parsed.data.targetLanguage === 'ta' ? 'Tamil' : parsed.data.targetLanguage === 'en' ? 'English' : 'Bilingual English and Tamil';
  const sysInstr = `Translate the following text accurately into ${target}. Preserve formatting, technical meaning, and Markdown structure.`;

  let ollamaFallbackReason: string | undefined;
  if (isOllamaModelId(reqModel) && reqModel) {
    const oRes = await callOllamaText(reqModel, sysInstr, inputText, { customBaseUrl: parsed.data.ollamaBaseUrl, maxTokens: 2000 });
    if (oRes.ok) {
      res.json({ translated: oRes.text, model: reqModel, fallbackUsed: false, cached: false });
      return;
    }
    ollamaFallbackReason = oRes.reason;
  }

  try {
    const { data: translated, cached, model, fallbackUsed, fallbackReason } = await runWithDailyQuotaFallback(
      resolved.model,
      Boolean(ollamaFallbackReason) || resolved.fallbackUsed,
      ollamaFallbackReason || resolved.fallbackReason,
      '/api/ai/translate',
      (activeModel) => {
        const cacheKey = makeCacheKey('translate', { inputText, targetLanguage: parsed.data.targetLanguage, model: activeModel });
        return runCachedGemini(cacheKey, 30 * 60 * 1000, async () => {
          const interaction = await callGeminiWithRetry(
            () =>
              ai.interactions.create(
                {
                  model: activeModel,
                  system_instruction: sysInstr,
                  input: inputText,
                  generation_config: { thinking_level: 'minimal', max_output_tokens: 2000 },
                  store: false,
                },
                { maxRetries: 0 } as Record<string, unknown>
              ),
            { endpoint: '/api/ai/translate', model: activeModel }
          );
          return interaction.output_text || '';
        });
      }
    );
    res.json({ translated, model, fallbackUsed, fallbackReason, cached });
  } catch (error) {
    sendGeminiErrorResponse(res, error, resolved.model, '/api/ai/translate');
  }
});

// 13. Text-to-Speech (Gemini 3.8 Flash Lite TTS on v1beta)
app.post('/api/ai/tts', async (req, res) => {
  const schema = z.object({
    text: z.string().min(1).max(4000),
    voice: z.enum(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']).optional(),
    language: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid TTS payload.' });
    return;
  }
  const ttsModel = 'gemini-3.8-flash-lite-tts';
  const speechText = parsed.data.text.slice(0, 2000);
  const voice = parsed.data.voice || 'Kore';
  const language = parsed.data.language || 'en-US';
  const cacheKey = makeCacheKey('tts', { speechText, voice, language });

  try {
    const { data: audio, cached } = await runCachedGemini(cacheKey, 30 * 60 * 1000, async () => {
      const interaction = await callGeminiWithRetry(
        () =>
          audioAi.interactions.create(
            {
              model: ttsModel,
              input: [
                {
                  type: 'text',
                  text: speechText,
                  annotations: [{ type: 'speech_metadata', style: 'Clear, calm, articulate assistant' }],
                },
              ],
              response_format: { type: 'audio' },
              generation_config: {
                speech_config: [{ language, voice }],
              },
              store: false,
            },
            { maxRetries: 0 } as Record<string, unknown>
          ),
        { endpoint: '/api/ai/tts', model: ttsModel }
      );
      if (!interaction.output_audio?.data) {
        throw new Error('No audio returned from speech synthesizer.');
      }
      return {
        audioBase64: interaction.output_audio.data,
        mimeType: interaction.output_audio.mime_type || 'audio/wav',
      };
    });
    res.json({ ...audio, model: ttsModel, cached });
  } catch (error) {
    sendGeminiErrorResponse(res, error, ttsModel, '/api/ai/tts');
  }
});

// 14. Audio Transcription (Gemini 3.5 Transcribe on v1beta)
app.post('/api/ai/transcribe', upload.single('audio'), async (req, res) => {
  const transcribeModel = 'gemini-3.5-transcribe';
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No audio file uploaded.' });
      return;
    }
    const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex').slice(0, 32);
    const cacheKey = makeCacheKey('transcribe', { checksum });
    const { data: text, cached } = await runCachedGemini(cacheKey, 30 * 60 * 1000, async () => {
      const interaction = await callGeminiWithRetry(
        () =>
          audioAi.interactions.create(
            {
              model: transcribeModel,
              input: [
                { type: 'audio', data: file.buffer.toString('base64'), mime_type: file.mimetype || 'audio/webm' },
                { type: 'text', text: 'Transcribe this speech accurately in English or Tamil as spoken.' },
              ],
              store: false,
            },
            { maxRetries: 0 } as Record<string, unknown>
          ),
        { endpoint: '/api/ai/transcribe', model: transcribeModel }
      );
      return interaction.output_text || '';
    });
    res.json({ text, model: transcribeModel, cached });
  } catch (error) {
    sendGeminiErrorResponse(res, error, transcribeModel, '/api/ai/transcribe');
  }
});

// Vite dev middleware or production static serving
async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      plugins: [
        {
          name: 'disable-hmr-client-ws',
          enforce: 'post',
          transform(code, id) {
            if (id.replace(/\\/g, '/').includes('vite/dist/client/client.mjs')) {
              return code.replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* HMR WebSocket disabled in hosted dev proxy mode */'
              );
            }
          },
        },
      ],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const serverDir = import.meta.dirname ?? process.cwd();
    const distPath = fs.existsSync(path.resolve(serverDir, 'dist'))
      ? path.resolve(serverDir, 'dist')
      : path.resolve(process.cwd(), 'dist');

    if (fs.existsSync(distPath)) {
      const COMPRESSIBLE_EXT = new Set(['.js', '.mjs', '.css', '.html', '.svg', '.json', '.xml', '.txt']);
      const MIME_MAP: Record<string, string> = {
        '.js': 'application/javascript; charset=utf-8',
        '.mjs': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.html': 'text/html; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.json': 'application/json; charset=utf-8',
        '.xml': 'application/xml; charset=utf-8',
        '.txt': 'text/plain; charset=utf-8',
      };

      // Serve Brotli/Gzip compressed static bundles with aggressive immutable caching
      app.use((req, res, next) => {
        if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
        const ext = path.extname(req.path).toLowerCase();
        if (!COMPRESSIBLE_EXT.has(ext)) return next();

        const safeRel = path.normalize(req.path).replace(/^(\.\.(\/|\\|$))+/, '');
        const fullPath = path.join(distPath, safeRel);
        if (!fullPath.startsWith(distPath) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
          return next();
        }

        const accept = String(req.headers['accept-encoding'] || '');
        const isHashedAsset = req.path.startsWith('/assets/');
        res.setHeader(
          'Cache-Control',
          isHashedAsset
            ? 'public, max-age=31536000, immutable'
            : ext === '.html'
              ? 'no-cache'
              : 'public, max-age=604800, stale-while-revalidate=86400'
        );
        res.setHeader('Vary', 'Accept-Encoding');
        if (MIME_MAP[ext]) res.setHeader('Content-Type', MIME_MAP[ext]);

        if (accept.includes('br')) {
          res.setHeader('Content-Encoding', 'br');
          fs.createReadStream(fullPath).pipe(zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })).pipe(res);
          return;
        }
        if (accept.includes('gzip')) {
          res.setHeader('Content-Encoding', 'gzip');
          fs.createReadStream(fullPath).pipe(zlib.createGzip({ level: 6 })).pipe(res);
          return;
        }
        return next();
      });

      app.use(
        express.static(distPath, {
          maxAge: '7d',
          etag: true,
          setHeaders(res, filePath) {
            const norm = filePath.replace(/\\/g, '/');
            if (norm.endsWith('/index.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            } else if (norm.includes('/assets/')) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else if (/\.(ico|jpg|jpeg|png|webp|svg|woff2?)$/i.test(norm)) {
              res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
            }
          },
        })
      );
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found.' });
          return;
        }
        if (req.path.startsWith('/assets/') || req.path.startsWith('/src/')) {
          res.status(404).type('text/plain').send('Asset not found');
          return;
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      console.error(`Production build directory not found at ${distPath}. Run "npm run build" first.`);
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found.' });
          return;
        }
        res
          .status(503)
          .type('text/html')
          .send('<h1>DocuMind AI build not found</h1><p>Please run the production build before starting the server.</p>');
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DocuMind AI server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DocuMind AI server:', err);
  process.exit(1);
});
