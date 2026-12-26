import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { BookOpen, Plus, Sparkles, Loader2, Download, Trash2, Save } from 'lucide-react';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { listOwned, listUserDocuments, logUsage, removeOwned, saveNote, updateNote } from '../lib/db';
import { exportAsMarkdown, exportAsText, formatTimestamp } from '../lib/export';
import { sampleRepresentativeText } from '../lib/rag';
import { getOllamaRequestFields } from '../lib/ollama';
import type { DocumentRecord, StudyNote } from '../types';

export function NotesPage() {
  const { showToast } = useToast();
  const { profile } = useAuth();
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [notes, setNotes] = useState<StudyNote[]>([]);
  const [selected, setSelected] = useState<StudyNote | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [filterCat, setFilterCat] = useState<string>('all');

  const [genDocId, setGenDocId] = useState('');
  const [genMode, setGenMode] = useState<StudyNote['category']>('notes');
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    Promise.all([listUserDocuments(true), listOwned<StudyNote>('notes', 60)])
      .then(([dList, nList]) => {
        const usable = dList.filter((d) => !d.isTrashed);
        setDocs(usable);
        setNotes(nList);
        if (usable.length > 0) setGenDocId(usable[0].id);
        if (nList.length > 0) setSelected(nList[0]);
      })
      .catch(() => {});
  }, []);

  const handleGenerate = async () => {
    if (generating) return;
    const d = docs.find((x) => x.id === genDocId);
    if (!d) {
      showToast('Select a document to generate notes from.', 'info');
      return;
    }
    setGenerating(true);
    try {
      const apiMode = genMode === 'summary' ? 'executive' : genMode;
      const res = await fetch('/api/ai/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: d.title,
          text: sampleRepresentativeText(d.extractedText, 10000),
          mode: apiMode,
          model: profile?.preferredModel || 'gemini-3.5-flash-lite',
          ...getOllamaRequestFields(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate notes.');
      if (data.fallbackUsed && data.fallbackReason) showToast(data.fallbackReason, 'info');
      const saved = await saveNote({
        documentId: d.id,
        documentTitle: d.title,
        title: `${d.title} — ${genMode.replace('_', ' ')}`,
        content: data.content,
        category: genMode,
        tags: [d.folder, genMode],
      });
      setNotes((prev) => [saved, ...prev]);
      setSelected(saved);
      setEditing(false);
      if (!data.cached) {
        await logUsage('summary', data.model || 'gemini-3.5-flash-lite', data.tokensEstimated || 500, data.latencyMs || 800);
      }
      showToast('Study note generated and saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Generation failed.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleCreateBlank = async () => {
    const created = await saveNote({
      documentId: 'manual',
      documentTitle: 'Personal Note',
      title: 'Untitled Study Note',
      content: 'Write your notes in Markdown here...',
      category: 'notes',
      tags: ['manual'],
    });
    setNotes((prev) => [created, ...prev]);
    setSelected(created);
    setDraftTitle(created.title);
    setDraftContent(created.content);
    setEditing(true);
  };

  const handleSaveEdit = async () => {
    if (!selected) return;
    await updateNote(selected.id, { title: draftTitle, content: draftContent });
    const updated = { ...selected, title: draftTitle, content: draftContent };
    setSelected(updated);
    setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    setEditing(false);
    showToast('Note updated.', 'success');
  };

  const visibleNotes = filterCat === 'all' ? notes : notes.filter((n) => n.category === filterCat);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Study Notes</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Generate structured summaries, outlines, definitions, and exam prep guides from your documents.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleCreateBlank()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" /> Blank note
        </button>
      </div>

      {/* Generator bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col md:flex-row items-stretch md:items-center gap-3">
        <select
          value={genDocId}
          onChange={(e) => setGenDocId(e.target.value)}
          className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="">Select document...</option>
          {docs.map((d) => (
            <option key={d.id} value={d.id}>{d.title}</option>
          ))}
        </select>
        <select
          value={genMode}
          onChange={(e) => setGenMode(e.target.value as StudyNote['category'])}
          className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="notes">Structured notes</option>
          <option value="summary">Executive summary</option>
          <option value="outline">Chapter outline</option>
          <option value="definitions">Key definitions</option>
          <option value="exam_prep">Exam prep sheet</option>
        </select>
        <button
          type="button"
          disabled={generating || docs.length === 0}
          onClick={() => void handleGenerate()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60 whitespace-nowrap"
        >
          {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          Generate note
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <aside className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-3 border-b border-slate-200 dark:border-slate-800">
            <select
              value={filterCat}
              onChange={(e) => setFilterCat(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="all">All categories ({notes.length})</option>
              <option value="notes">Notes</option>
              <option value="summary">Summaries</option>
              <option value="outline">Outlines</option>
              <option value="definitions">Definitions</option>
              <option value="exam_prep">Exam prep</option>
            </select>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[60vh] overflow-y-auto">
            {visibleNotes.length === 0 ? (
              <p className="p-6 text-xs text-center text-slate-500">No study notes yet.</p>
            ) : (
              visibleNotes.map((n) => (
                <div
                  key={n.id}
                  onClick={() => {
                    setSelected(n);
                    setEditing(false);
                  }}
                  className={`p-4 cursor-pointer transition-colors ${
                    selected?.id === n.id
                      ? 'bg-slate-100 dark:bg-slate-800'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="font-medium text-sm text-slate-900 dark:text-slate-100 truncate">{n.title}</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {n.category.replace('_', ' ')} · {formatTimestamp(n.updatedAt || n.createdAt)}
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>

        <section className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 min-h-[420px]">
          {!selected ? (
            <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center text-slate-500 space-y-2">
              <BookOpen className="w-8 h-8 text-slate-400" />
              <p className="font-medium text-slate-900 dark:text-slate-100">Select or generate a note</p>
            </div>
          ) : editing ? (
            <div className="space-y-4">
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="w-full px-3 py-2 text-lg font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <textarea
                rows={14}
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleSaveEdit()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium"
                >
                  <Save className="w-4 h-4" /> Save changes
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="font-display text-lg font-semibold">{selected.title}</h3>
                  <p className="text-xs text-slate-500">{selected.documentTitle} · {selected.category.replace('_', ' ')}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDraftTitle(selected.title);
                      setDraftContent(selected.content);
                      setEditing(true);
                    }}
                    className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => exportAsMarkdown(selected.title, selected.content)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" /> MD
                  </button>
                  <button
                    type="button"
                    onClick={() => exportAsText(selected.title, selected.content)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    TXT
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await removeOwned('notes', selected.id);
                      const rest = notes.filter((n) => n.id !== selected.id);
                      setNotes(rest);
                      setSelected(rest[0] || null);
                    }}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-500"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="dm-prose text-sm text-slate-800 dark:text-slate-200">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{selected.content}</ReactMarkdown>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
