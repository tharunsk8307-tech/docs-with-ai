import { useState } from 'react';
import { Save, Sun, Moon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import { AVAILABLE_MODELS, type PreferredLanguage } from '../types';

function normalizeGeminiModel(modelId?: string): string {
  if (modelId && AVAILABLE_MODELS.some((m) => m.id === modelId)) {
    return modelId;
  }
  return 'gemini-3.5-flash-lite';
}

export function SettingsPage() {
  const { user, profile, theme, toggleTheme, updatePreferences } = useAuth();
  const { showToast } = useToast();

  const [displayName, setDisplayName] = useState(profile?.displayName || user?.displayName || '');
  const [preferredModel, setPreferredModel] = useState(normalizeGeminiModel(profile?.preferredModel));
  const [preferredLanguage, setPreferredLanguage] = useState<PreferredLanguage>(profile?.preferredLanguage || 'en');
  const [saving, setSaving] = useState(false);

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

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Settings</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Manage your profile, AI model defaults, language preferences, and appearance.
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
              {AVAILABLE_MODELS.map((m) => (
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
