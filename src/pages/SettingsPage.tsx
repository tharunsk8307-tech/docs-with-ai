import { useEffect, useState } from 'react';
import { Save, Sun, Moon, Server, RefreshCw, CheckCircle2, AlertCircle, Trash2, Copy } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import {
  buildModelOptions,
  formatBytesCompact,
  getCachedOllamaModels,
  getOllamaBaseUrl,
  setCachedOllamaModels,
  setOllamaBaseUrl,
  testOllamaConnection,
  type OllamaModelInfo,
  type OllamaStatusResult,
} from '../lib/ollama';
import type { PreferredLanguage } from '../types';

export function SettingsPage() {
  const { user, profile, theme, toggleTheme, updatePreferences } = useAuth();
  const { showToast } = useToast();

  const [displayName, setDisplayName] = useState(profile?.displayName || user?.displayName || '');
  const [preferredModel, setPreferredModel] = useState(profile?.preferredModel || 'gemini-3.5-flash-lite');
  const [preferredLanguage, setPreferredLanguage] = useState<PreferredLanguage>(profile?.preferredLanguage || 'en');
  const [saving, setSaving] = useState(false);

  const [ollamaUrl, setOllamaUrl] = useState(() => getOllamaBaseUrl());
  const [ollamaModels, setOllamaModels] = useState<OllamaModelInfo[]>(() => getCachedOllamaModels());
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatusResult | null>(null);
  const [testingOllama, setTestingOllama] = useState(false);

  useEffect(() => {
    if (window.location.hash === '#ollama') {
      document.getElementById('ollama')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    let active = true;
    const saved = getOllamaBaseUrl();
    fetch('/api/ollama/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(saved ? { ollamaBaseUrl: saved } : {}),
    })
      .then((r) => r.json())
      .then((data: OllamaStatusResult) => {
        if (!active) return;
        setOllamaStatus(data);
        if (data.reachable && Array.isArray(data.models)) {
          setOllamaModels(data.models);
          setCachedOllamaModels(data.models);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const copyCommand = (cmd: string) => {
    void navigator.clipboard.writeText(cmd);
    showToast('Command copied.', 'success');
  };

  const modelOptions = buildModelOptions(ollamaModels);

  const handleSave = async () => {
    setSaving(true);
    try {
      await updatePreferences({
        displayName: displayName.trim() || 'DocuMind User',
        preferredModel,
        preferredLanguage,
      });
      showToast('Preferences saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTestOllama = async () => {
    if (testingOllama) return;
    setTestingOllama(true);
    try {
      const clean = ollamaUrl.trim().replace(/\/+$/, '');
      const result = await testOllamaConnection(clean);
      setOllamaStatus(result);
      if (result.reachable) {
        setOllamaBaseUrl(clean);
        setOllamaUrl(clean);
        setOllamaModels(result.models);
        setCachedOllamaModels(result.models);
        showToast(
          result.models.length > 0
            ? `Connected to Ollama (${result.models.length} model${result.models.length === 1 ? '' : 's'} found).`
            : 'Connected to Ollama, but no models are pulled yet.',
          'success'
        );
      } else {
        showToast(result.error || 'Unable to reach Ollama server.', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Ollama connection test failed.', 'error');
    } finally {
      setTestingOllama(false);
    }
  };

  const handleSaveOllamaUrl = () => {
    const clean = ollamaUrl.trim().replace(/\/+$/, '');
    if (clean && !/^https?:\/\//i.test(clean)) {
      showToast('Enter a valid http:// or https:// Ollama URL.', 'error');
      return;
    }
    setOllamaBaseUrl(clean);
    setOllamaUrl(clean);
    showToast(clean ? 'Ollama server URL saved.' : 'Cleared custom Ollama URL.', 'success');
    void handleTestOllama();
  };

  const handleClearOllama = () => {
    setOllamaBaseUrl('');
    setOllamaUrl('');
    setOllamaModels([]);
    setCachedOllamaModels([]);
    setOllamaStatus(null);
    if (preferredModel.startsWith('ollama:')) {
      setPreferredModel('gemini-3.5-flash-lite');
    }
    showToast('Cleared custom Ollama configuration.', 'info');
  };

  const handleUseOllamaModel = async (modelName: string) => {
    const modelId = `ollama:${modelName}`;
    setPreferredModel(modelId);
    try {
      await updatePreferences({ preferredModel: modelId });
      showToast(`Default model set to ${modelName} (Ollama).`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save default model.', 'error');
    }
  };

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Settings</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Manage your profile, AI model defaults, Ollama server access, language preferences, and appearance.
        </p>
      </div>

      {/* Profile & Preferences */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <h3 className="font-semibold text-base">Account & AI defaults</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium text-slate-700 dark:text-slate-300">Display name</span>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium text-slate-700 dark:text-slate-300">Account email</span>
            <input
              type="text"
              disabled
              value={user?.email || ''}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-500"
            />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium text-slate-700 dark:text-slate-300">Default AI model</span>
            <select
              value={preferredModel}
              onChange={(e) => setPreferredModel(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {modelOptions.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium text-slate-700 dark:text-slate-300">Default response language</span>
            <select
              value={preferredLanguage}
              onChange={(e) => setPreferredLanguage(e.target.value as PreferredLanguage)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="en">English</option>
              <option value="ta">Tamil (தமிழ்)</option>
              <option value="bilingual">Bilingual English + Tamil</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            Switch to {theme === 'dark' ? 'light' : 'dark'} mode
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Saving...' : 'Save preferences'}
          </button>
        </div>
      </section>

      {/* Ollama AI Connection */}
      <section
        id="ollama"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 scroll-mt-20"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="font-semibold text-base flex items-center gap-2">
              <Server className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Ollama AI (Local / Self-Hosted)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Connect your own Ollama server for chat streaming, tutor, summaries, quizzes, flashcards, mind maps, comparison, and translation. If unreachable, DocuMind falls back to Gemini Flash Lite automatically.
            </p>
          </div>
          {ollamaStatus && (
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md border ${
                ollamaStatus.reachable
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
              }`}
            >
              {ollamaStatus.reachable ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
              {ollamaStatus.reachable
                ? `Connected (${ollamaStatus.baseUrlSource === 'env' ? 'server env' : 'custom URL'})`
                : 'Not connected'}
            </span>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="url"
            value={ollamaUrl}
            onChange={(e) => setOllamaUrl(e.target.value)}
            placeholder="https://your-ollama-tunnel.example.com or http://localhost:11434"
            className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <button
            type="button"
            disabled={testingOllama}
            onClick={() => void handleTestOllama()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${testingOllama ? 'animate-spin' : ''}`} />
            {testingOllama ? 'Testing...' : 'Test & Load Models'}
          </button>
          <button
            type="button"
            disabled={testingOllama}
            onClick={handleSaveOllamaUrl}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium hover:opacity-95 disabled:opacity-60 whitespace-nowrap"
          >
            <Save className="w-4 h-4" /> Save
          </button>
          {ollamaUrl && (
            <button
              type="button"
              onClick={handleClearOllama}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 text-sm"
              title="Clear custom URL"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>

        {ollamaStatus?.error && !ollamaStatus.reachable && (
          <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg px-3 py-2">
            {ollamaStatus.error}
          </p>
        )}

        <p className="text-xs text-slate-500 dark:text-slate-400">
          When running in the cloud, <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">localhost:11434</code> on your computer is not reachable from the server. Expose it securely with Cloudflare Tunnel, ngrok, or Tailscale and paste the HTTPS URL above (or set <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">OLLAMA_BASE_URL</code> in server secrets; optional <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">OLLAMA_API_KEY</code> for authenticated proxies).
        </p>

        {!ollamaStatus?.reachable && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-2 text-xs">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Quick setup on your computer (3 steps)
            </div>
            {[
              { step: '1. Pull a model', cmd: 'ollama pull llama3' },
              { step: '2. Create a secure HTTPS tunnel', cmd: 'cloudflared tunnel --url http://localhost:11434' },
            ].map(({ step, cmd }) => (
              <div key={cmd} className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <span className="text-slate-500 dark:text-slate-400 mr-2">{step}:</span>
                  <code className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 break-all">
                    {cmd}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => copyCommand(cmd)}
                  className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Copy command"
                >
                  <Copy className="w-3 h-3" /> Copy
                </button>
              </div>
            ))}
            <div className="text-slate-500 dark:text-slate-400">
              3. Paste the generated <code className="px-1 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">https://….trycloudflare.com</code> URL above, click <strong>Test &amp; Load Models</strong>, then choose <strong>Use default</strong>.
            </div>
          </div>
        )}

        {ollamaModels.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Installed Ollama models ({ollamaModels.length})
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ollamaModels.map((m) => {
                const isSelected = preferredModel === `ollama:${m.name}`;
                return (
                  <div
                    key={m.name}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs ${
                      isSelected
                        ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-white truncate">{m.name}</div>
                      <div className="text-slate-500 truncate">
                        {[m.parameterSize, m.family, formatBytesCompact(m.size)].filter(Boolean).join(' · ') || 'Local model'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleUseOllamaModel(m.name)}
                      className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap font-medium"
                    >
                      {isSelected ? 'Selected' : 'Use default'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Subscription plans matrix */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="font-semibold text-base">Workspace plan & limits</h3>
          <p className="text-xs text-slate-500 mt-0.5">Current plan: <span className="capitalize font-medium text-slate-900 dark:text-white">{profile?.plan || 'free'}</span></p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                <th className="px-5 py-3">Plan</th>
                <th className="px-5 py-3">Best for</th>
                <th className="px-5 py-3 text-right">Documents</th>
                <th className="px-5 py-3 text-right">File size</th>
                <th className="px-5 py-3 text-right">Features</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs sm:text-sm">
              {[
                ['Free', 'Personal study & trials', '50 files', '25 MB', 'RAG, OCR, quizzes'],
                ['Pro', 'Researchers & educators', '500 files', '50 MB', 'Priority OCR & voice'],
                ['Business', 'Small & mid-size teams', '5,000 files', '100 MB', 'Shared workspaces & audit'],
                ['Enterprise', 'Organizations', 'Custom', 'Custom', 'Dedicated SLA & RBAC'],
              ].map(([name, audience, docsLimit, sizeLimit, features]) => (
                <tr key={name} className={profile?.plan?.toLowerCase() === name.toLowerCase() ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''}>
                  <td className="px-5 py-3 font-semibold">{name}</td>
                  <td className="px-5 py-3 text-slate-600 dark:text-slate-300">{audience}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{docsLimit}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{sizeLimit}</td>
                  <td className="px-5 py-3 text-right text-slate-600 dark:text-slate-300">{features}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
