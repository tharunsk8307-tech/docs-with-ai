import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { GitCompare, Loader2, Download, Printer } from 'lucide-react';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { listOwned, listUserDocuments, logUsage, saveComparison } from '../lib/db';
import { exportAsMarkdown } from '../lib/export';
import { sampleRepresentativeText } from '../lib/rag';
import { getOllamaRequestFields } from '../lib/ollama';
import type { ComparisonRecord, DocumentRecord } from '../types';

export function ComparisonPage() {
  const { showToast } = useToast();
  const { profile } = useAuth();
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [history, setHistory] = useState<ComparisonRecord[]>([]);
  const [docAId, setDocAId] = useState('');
  const [docBId, setDocBId] = useState('');
  const [running, setRunning] = useState(false);
  const [active, setActive] = useState<ComparisonRecord | null>(null);
  const [sentenceDiffs, setSentenceDiffs] = useState<Array<{ value: string; added: boolean; removed: boolean }>>([]);

  useEffect(() => {
    Promise.all([listUserDocuments(true), listOwned<ComparisonRecord>('comparisons', 30)])
      .then(([dList, cList]) => {
        const usable = dList.filter((d) => !d.isTrashed);
        setDocs(usable);
        setHistory(cList);
        if (usable.length >= 2) {
          setDocAId(usable[0].id);
          setDocBId(usable[1].id);
        } else if (usable.length === 1) {
          setDocAId(usable[0].id);
          setDocBId(usable[0].id);
        }
        if (cList.length > 0) setActive(cList[0]);
      })
      .catch(() => {});
  }, []);

  const handleCompare = async () => {
    if (running) return;
    const a = docs.find((d) => d.id === docAId);
    const b = docs.find((d) => d.id === docBId);
    if (!a || !b) {
      showToast('Select two documents to compare.', 'info');
      return;
    }
    setRunning(true);
    try {
      const res = await fetch('/api/ai/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          docATitle: a.title,
          docAText: sampleRepresentativeText(a.extractedText, 6000),
          docBTitle: b.title,
          docBText: sampleRepresentativeText(b.extractedText, 6000),
          model: profile?.preferredModel || 'gemini-3.5-flash-lite',
          ...getOllamaRequestFields(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Comparison failed.');
      if (data.fallbackUsed && data.fallbackReason) showToast(data.fallbackReason, 'info');
      const saved = await saveComparison({
        docAId: a.id,
        docATitle: a.title,
        docBId: b.id,
        docBTitle: b.title,
        similarityScore: data.similarityScore,
        summary: data.summary,
        differences: data.differences,
      });
      setActive(saved);
      setSentenceDiffs(data.sentenceDiffs || []);
      setHistory((prev) => [saved, ...prev]);
      if (!data.cached) {
        await logUsage('compare', data.model || 'gemini-3.5-flash-lite', data.tokensEstimated || 800, data.latencyMs || 1400);
      }
      showToast('Comparison report saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to compare documents.', 'error');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Compare Documents</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Run sentence-level diffing, similarity scoring, and AI semantic analysis across document versions or files.
        </p>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <label className="md:col-span-5 block space-y-1.5 text-xs">
          <span className="font-medium">Document A (Baseline)</span>
          <select
            value={docAId}
            onChange={(e) => setDocAId(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">Select baseline...</option>
            {docs.map((d) => (
              <option key={d.id} value={d.id}>{d.title}</option>
            ))}
          </select>
        </label>
        <label className="md:col-span-5 block space-y-1.5 text-xs">
          <span className="font-medium">Document B (Comparison)</span>
          <select
            value={docBId}
            onChange={(e) => setDocBId(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">Select comparison...</option>
            {docs.map((d) => (
              <option key={d.id} value={d.id}>{d.title}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={running || docs.length === 0}
          onClick={() => void handleCompare()}
          className="md:col-span-2 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60 h-[38px] whitespace-nowrap"
        >
          {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <GitCompare className="w-4 h-4" />}
          Compare
        </button>
      </div>

      {active ? (
        <div className="space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="font-display text-lg font-semibold">
                  {active.docATitle} vs {active.docBTitle}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  Vocabulary similarity: {active.similarityScore}% · {active.differences.length} key differences
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => exportAsMarkdown(`Compare ${active.docATitle} vs ${active.docBTitle}`, active.summary)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  <Download className="w-3.5 h-3.5" /> Export MD
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  <Printer className="w-3.5 h-3.5" /> Print PDF
                </button>
              </div>
            </div>

            <div className="dm-prose text-sm">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{active.summary}</ReactMarkdown>
            </div>
          </div>

          {active.differences.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
                Semantic difference matrix
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                      <th className="px-4 py-2.5">Section</th>
                      <th className="px-4 py-2.5">Change</th>
                      <th className="px-4 py-2.5">Document A</th>
                      <th className="px-4 py-2.5">Document B</th>
                      <th className="px-4 py-2.5">Impact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {active.differences.map((d, idx) => (
                      <tr key={idx} className="align-top">
                        <td className="px-4 py-3 font-medium whitespace-nowrap">{d.section}</td>
                        <td className="px-4 py-3 whitespace-nowrap capitalize">{d.type}</td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-xs">{d.docAText || '—'}</td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-xs">{d.docBText || '—'}</td>
                        <td className="px-4 py-3 text-slate-500 max-w-xs">{d.impact}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {sentenceDiffs.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
              <h4 className="text-sm font-semibold">Inline sentence diff preview</h4>
              <div className="text-xs leading-relaxed font-mono whitespace-pre-wrap max-h-80 overflow-y-auto p-3 rounded-lg bg-slate-50 dark:bg-slate-950">
                {sentenceDiffs.map((seg, i) => (
                  <span
                    key={i}
                    className={
                      seg.added
                        ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200'
                        : seg.removed
                          ? 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200 line-through'
                          : 'text-slate-700 dark:text-slate-300'
                    }
                  >
                    {seg.value}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-2 text-slate-500">
          <GitCompare className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="font-medium text-slate-900 dark:text-slate-100">Pick two documents to compare</p>
          <p className="text-sm">Upload two files or versions to inspect differences and semantic changes.</p>
        </div>
      )}

      {history.length > 1 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold text-slate-500">Previous comparisons</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {history.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => {
                  setActive(h);
                  setSentenceDiffs([]);
                }}
                className={`p-4 rounded-xl border text-left transition-colors ${
                  active?.id === h.id
                    ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/20'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                }`}
              >
                <div className="text-sm font-medium truncate">{h.docATitle} vs {h.docBTitle}</div>
                <div className="text-xs text-slate-500 tabular-nums mt-1">{h.similarityScore}% similar</div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
