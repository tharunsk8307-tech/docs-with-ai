import { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { Download } from 'lucide-react';
import { listOwned, listUsageRecords, listUserDocuments } from '../lib/db';
import { exportAsCsv, formatBytes } from '../lib/export';
import { SkeletonBlock } from '../components/Skeletons';
import type { DocumentRecord, QuizRecord, UsageRecord } from '../types';

const COLORS = ['#2563eb', '#0f172a', '#0891b2', '#7c3aed', '#16a34a', '#d97706'];

export function AnalyticsPage() {
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [usage, setUsage] = useState<UsageRecord[]>([]);
  const [quizzes, setQuizzes] = useState<QuizRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      listUserDocuments(true),
      listUsageRecords(false),
      listOwned<QuizRecord>('quizzes', 50),
    ])
      .then(([d, u, q]) => {
        setDocs(d.filter((x) => !x.isTrashed));
        setUsage(u);
        setQuizzes(q);
      })
      .finally(() => setLoading(false));
  }, []);

  const totalTokens = usage.reduce((s, r) => s + (r.tokensEstimated || 0), 0);
  const avgLatency = usage.length
    ? Math.round(usage.reduce((s, r) => s + (r.latencyMs || 0), 0) / usage.length)
    : 0;
  const completedQuizzes = quizzes.filter((q) => q.completed);
  const avgQuizScore = completedQuizzes.length
    ? Math.round(completedQuizzes.reduce((s, q) => s + q.score, 0) / completedQuizzes.length)
    : 0;
  const totalBytes = docs.reduce((s, d) => s + (d.sizeBytes || 0), 0);

  const featureData = useMemo(() => {
    const map = new Map<string, { feature: string; calls: number; tokens: number }>();
    for (const r of usage) {
      const prev = map.get(r.feature) || { feature: r.feature, calls: 0, tokens: 0 };
      prev.calls += 1;
      prev.tokens += r.tokensEstimated || 0;
      map.set(r.feature, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.calls - a.calls);
  }, [usage]);

  const classData = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of docs) {
      const key = d.classification || 'General';
      map.set(key, (map.get(key) || 0) + 1);
    }
    return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
  }, [docs]);

  const handleExportCsv = () => {
    exportAsCsv(
      'documind-usage-analytics',
      ['Feature', 'Model', 'Estimated Tokens', 'Latency (ms)'],
      usage.map((u) => [u.feature, u.model, u.tokensEstimated, u.latencyMs])
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Analytics</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Track document storage, AI token consumption, query latency, and study quiz performance.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={usage.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium disabled:opacity-50 self-start sm:self-auto"
        >
          <Download className="w-4 h-4" /> Export CSV
        </button>
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Storage used', value: formatBytes(totalBytes), sub: `${docs.length} active files` },
          { label: 'Estimated tokens', value: totalTokens.toLocaleString(), sub: `${usage.length} AI requests` },
          { label: 'Avg AI latency', value: `${avgLatency} ms`, sub: 'End-to-end processing' },
          { label: 'Avg quiz score', value: completedQuizzes.length ? `${avgQuizScore}%` : '—', sub: `${completedQuizzes.length} graded quizzes` },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-1.5">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</div>
            {loading ? (
              <>
                <SkeletonBlock className="h-7 w-20" />
                <SkeletonBlock className="h-3.5 w-24" />
              </>
            ) : (
              <>
                <div className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">{kpi.value}</div>
                <div className="text-xs text-slate-500 tabular-nums">{kpi.sub}</div>
              </>
            )}
          </div>
        ))}
      </section>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="font-semibold text-sm">AI requests by feature</h3>
          {featureData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-slate-500">
              No AI usage recorded yet. Chat, summarize, or generate a quiz to populate charts.
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={featureData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                  <XAxis dataKey="feature" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="calls" fill="#2563eb" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="font-semibold text-sm">Document classifications</h3>
          {classData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-slate-500">
              Upload documents to see category breakdown.
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={classData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={52} outerRadius={86} paddingAngle={2}>
                    {classData.map((_, i) => (
                      <Cell key={i} fill={COLORS[i % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Token consumption table */}
      {featureData.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
            Feature usage breakdown
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                <th className="px-5 py-3">Feature</th>
                <th className="px-5 py-3 text-right">Requests</th>
                <th className="px-5 py-3 text-right">Estimated Tokens</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {featureData.map((row) => (
                <tr key={row.feature}>
                  <td className="px-5 py-3 capitalize font-medium">{row.feature}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{row.calls}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{row.tokens.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
