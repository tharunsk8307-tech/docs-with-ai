import { useEffect, useState } from 'react';
import { ShieldCheck, Megaphone, Server, Activity } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import {
  createAnnouncement,
  listAnnouncements,
  listAuditLogs,
  listUsageRecords,
} from '../lib/db';
import { formatTimestamp } from '../lib/export';
import { getOllamaBaseUrl } from '../lib/ollama';
import type { Announcement, AuditLog, UsageRecord } from '../types';

export function AdminPage() {
  const { isAdmin } = useAuth();
  const { showToast } = useToast();

  const [health, setHealth] = useState<{ ok: boolean; geminiConfigured: boolean; ollamaConfigured: boolean; models: string[] } | null>(null);
  const [ollamaInfo, setOllamaInfo] = useState<{ reachable: boolean; count: number } | null>(null);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [usage, setUsage] = useState<UsageRecord[]>([]);

  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [severity, setSeverity] = useState<'info' | 'warning'>('info');
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setHealth(d))
      .catch(() => setHealth({ ok: false, geminiConfigured: false, ollamaConfigured: false, models: [] }));

    const savedOllamaUrl = getOllamaBaseUrl();
    fetch('/api/ollama/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(savedOllamaUrl ? { ollamaBaseUrl: savedOllamaUrl } : {}),
    })
      .then((r) => r.json())
      .then((d: { reachable?: boolean; models?: unknown[] }) =>
        setOllamaInfo({ reachable: Boolean(d.reachable), count: Array.isArray(d.models) ? d.models.length : 0 })
      )
      .catch(() => setOllamaInfo({ reachable: false, count: 0 }));

    Promise.all([
      listAnnouncements(true),
      listAuditLogs(true),
      listUsageRecords(true),
    ])
      .then(([ann, aLogs, uRecs]) => {
        setAnnouncements(ann);
        setLogs(aLogs);
        setUsage(uRecs);
      })
      .catch(() => {});
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-3">
        <ShieldCheck className="w-8 h-8 text-slate-400 mx-auto" />
        <h2 className="font-display text-lg font-semibold">Administrator access required</h2>
        <p className="text-sm text-slate-500">This console is restricted to authorized DocuMind AI administrators.</p>
      </div>
    );
  }

  const handlePublish = async () => {
    if (!title.trim() || !message.trim()) return;
    setPublishing(true);
    try {
      const created = await createAnnouncement(title.trim(), message.trim(), severity);
      setAnnouncements((prev) => [created, ...prev]);
      setTitle('');
      setMessage('');
      showToast('Announcement published.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to publish announcement.', 'error');
    } finally {
      setPublishing(false);
    }
  };

  const totalTokens = usage.reduce((sum, u) => sum + (u.tokensEstimated || 0), 0);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Admin Portal</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Monitor provider readiness, publish system announcements, inspect usage quotas, and review audit logs.
        </p>
      </div>

      {/* System health */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-1.5">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Server className="w-4 h-4 text-blue-600" /> Backend API
          </div>
          <div className="font-display text-xl font-bold">{health ? (health.ok ? 'Reachable' : 'Offline') : 'Checking...'}</div>
          <div className="text-xs text-slate-500">Express & Gemini server routes</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-1.5">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Activity className="w-4 h-4 text-blue-600" /> AI providers
          </div>
          <div className="font-display text-xl font-bold">
            {health?.geminiConfigured ? 'Gemini active' : 'Gemini missing'}
          </div>
          <div className="text-xs text-slate-500">
            Ollama:{' '}
            {ollamaInfo?.reachable
              ? `Connected (${ollamaInfo.count} model${ollamaInfo.count === 1 ? '' : 's'})`
              : health?.ollamaConfigured
                ? 'Configured (offline · fallback to Gemini)'
                : 'Not configured (fallback to Gemini)'}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-1.5">
          <div className="text-xs text-slate-500">Recorded token usage</div>
          <div className="font-display text-xl font-bold tabular-nums">{totalTokens.toLocaleString()}</div>
          <div className="text-xs text-slate-500 tabular-nums">{usage.length} tracked requests</div>
        </div>
      </section>

      {/* Publish Announcement */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Megaphone className="w-4 h-4 text-blue-600" /> Publish announcement
        </div>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (e.g. Scheduled maintenance)"
            className="md:col-span-4 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <input
            type="text"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Message shown to signed-in users"
            className="md:col-span-5 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value as 'info' | 'warning')}
            className="md:col-span-1 px-2 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="info">Info</option>
            <option value="warning">Warning</option>
          </select>
          <button
            type="button"
            disabled={publishing}
            onClick={() => void handlePublish()}
            className="md:col-span-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60"
          >
            Publish
          </button>
        </div>

        {announcements.length > 0 && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 pt-2">
            {announcements.map((a) => (
              <div key={a.id} className="py-2.5 text-xs flex items-center justify-between gap-3">
                <div>
                  <span className="font-semibold">{a.title}</span>
                  <span className="mx-2 text-slate-400">·</span>
                  <span className="text-slate-600 dark:text-slate-300">{a.message}</span>
                </div>
                <span className="text-slate-400 tabular-nums whitespace-nowrap">{formatTimestamp(a.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Audit logs */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
          Security audit logs ({logs.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="px-5 py-2.5">Action</th>
                <th className="px-5 py-2.5">Resource</th>
                <th className="px-5 py-2.5">Details</th>
                <th className="px-5 py-2.5 text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-6 text-center text-slate-500">No audit entries logged yet.</td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id}>
                    <td className="px-5 py-2.5 font-mono">{l.action}</td>
                    <td className="px-5 py-2.5">{l.resourceType}</td>
                    <td className="px-5 py-2.5 text-slate-600 dark:text-slate-300">{l.details}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums text-slate-400 whitespace-nowrap">{formatTimestamp(l.createdAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
