import { AVAILABLE_MODELS, type ModelOption } from '../types';

const STORAGE_URL_KEY = 'documind_ollama_base_url';
const STORAGE_MODELS_KEY = 'documind_ollama_models';

export interface OllamaModelInfo {
  name: string;
  size?: number;
  parameterSize?: string;
  family?: string;
  modifiedAt?: string;
}

export interface OllamaStatusResult {
  configured: boolean;
  reachable: boolean;
  baseUrlSource: 'env' | 'custom' | 'none';
  models: OllamaModelInfo[];
  error?: string;
}

export function isOllamaModel(modelId?: string | null): boolean {
  if (!modelId) return false;
  return modelId.startsWith('ollama-') || modelId.startsWith('ollama:');
}

export function getOllamaBaseUrl(): string {
  try {
    return (window.localStorage.getItem(STORAGE_URL_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setOllamaBaseUrl(url: string): void {
  try {
    const clean = url.trim().replace(/\/+$/, '');
    if (clean) {
      window.localStorage.setItem(STORAGE_URL_KEY, clean);
    } else {
      window.localStorage.removeItem(STORAGE_URL_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function getCachedOllamaModels(): OllamaModelInfo[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_MODELS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function setCachedOllamaModels(models: OllamaModelInfo[]): void {
  try {
    window.localStorage.setItem(STORAGE_MODELS_KEY, JSON.stringify(models.slice(0, 50)));
  } catch {
    // ignore storage quota errors
  }
}

export function buildModelOptions(discovered: OllamaModelInfo[] = getCachedOllamaModels()): ModelOption[] {
  const dynamicOptions: ModelOption[] = discovered.map((m) => ({
    id: `ollama:${m.name}`,
    label: `${m.name} (Ollama)`,
    provider: 'ollama',
    description: m.parameterSize
      ? `Installed Ollama model (${m.parameterSize}) · falls back to Gemini Flash Lite if offline`
      : 'Installed Ollama model · falls back to Gemini Flash Lite if offline',
  }));

  if (dynamicOptions.length === 0) {
    return AVAILABLE_MODELS;
  }

  // Keep Gemini models + discovered Ollama models (avoid duplicate generic presets if user has live models)
  const geminiModels = AVAILABLE_MODELS.filter((m) => m.provider === 'gemini');
  return [...geminiModels, ...dynamicOptions];
}

export function formatBytesCompact(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

export async function testOllamaConnection(customBaseUrl?: string): Promise<OllamaStatusResult> {
  const urlToTest = (customBaseUrl !== undefined ? customBaseUrl : getOllamaBaseUrl()).trim();
  const res = await fetch('/api/ollama/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(urlToTest ? { ollamaBaseUrl: urlToTest } : {}),
  });
  const data = (await res.json()) as OllamaStatusResult & { error?: string };
  if (data.reachable && Array.isArray(data.models)) {
    setCachedOllamaModels(data.models);
  }
  return {
    configured: Boolean(data.configured),
    reachable: Boolean(data.reachable),
    baseUrlSource: data.baseUrlSource || 'none',
    models: Array.isArray(data.models) ? data.models : [],
    error: data.error,
  };
}

export function getOllamaRequestFields(): { ollamaBaseUrl?: string } {
  const url = getOllamaBaseUrl();
  return url ? { ollamaBaseUrl: url } : {};
}
