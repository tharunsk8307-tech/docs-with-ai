import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Search,
  Download,
  Printer,
  MessageSquare,
  Sparkles,
  Languages,
  Share2,
  BookmarkPlus,
  Loader2,
  Send,
  CheckCircle2,
  HelpCircle,
  Layers,
  Network,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getOllamaRequestFields } from '../lib/ollama';
import { useToast } from '../components/Toast';
import { sampleRepresentativeText } from '../lib/rag';
import {
  addDocumentComment,
  getDocumentById,
  listDocumentChunks,
  listDocumentComments,
  logUsage,
  saveNote,
  toggleCommentResolved,
  updateDocumentFields,
} from '../lib/db';
import { exportAsMarkdown, exportAsText, formatBytes } from '../lib/export';
import type { DocumentChunk, DocumentComment, DocumentRecord } from '../types';

type RightTab = 'summary' | 'translate' | 'chunks' | 'comments' | 'share';

function splitIntoPages(text: string): Array<{ page: number; content: string }> {
  const raw = (text || '').trim();
  if (!raw) return [{ page: 1, content: 'No extracted text available for this document.' }];
  const parts = raw.split(/\[PAGE\s+(\d+)\]/i);
  if (parts.length > 1) {
    const pages: Array<{ page: number; content: string }> = [];
    for (let i = 1; i < parts.length; i += 2) {
      const p = Math.max(1, parseInt(parts[i], 10) || 1);
      const body = (parts[i + 1] || '').trim();
      if (body) pages.push({ page: p, content: body });
    }
    if (pages.length > 0) return pages;
  }
  const chunkSize = 2200;
  const pages: Array<{ page: number; content: string }> = [];
  let p = 1;
  for (let i = 0; i < raw.length; i += chunkSize) {
    pages.push({ page: p++, content: raw.slice(i, i + chunkSize).trim() });
  }
  return pages;
}

export function DocumentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const { showToast } = useToast();

  const [docRecord, setDocRecord] = useState<DocumentRecord | null>(null);
  const [chunks, setChunks] = useState<DocumentChunk[]>([]);
  const [comments, setComments] = useState<DocumentComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageIdx, setPageIdx] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [findQuery, setFindQuery] = useState('');
  const [rightTab, setRightTab] = useState<RightTab>('summary');

  // AI Summary state
  const [summaryMode, setSummaryMode] = useState<'short' | 'detailed' | 'executive' | 'bullet' | 'chapter' | 'definitions' | 'dates' | 'action_items'>('executive');
  const [summaryLang, setSummaryLang] = useState<'en' | 'ta' | 'bilingual'>('en');
  const [aiOutput, setAiOutput] = useState('');
  const [generating, setGenerating] = useState(false);

  // Translate state
  const [targetLang, setTargetLang] = useState<'en' | 'ta' | 'bilingual'>('ta');
  const [translatedText, setTranslatedText] = useState('');
  const [translating, setTranslating] = useState(false);

  // Comment state
  const [newComment, setNewComment] = useState('');

  // Share state
  const [shareEmail, setShareEmail] = useState('');

  useEffect(() => {
    if (!id) return;
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const d = await getDocumentById(id!);
        if (!active) return;
        setDocRecord(d);
        if (d) {
          setAiOutput(d.summary || '');
          const [ch, cm] = await Promise.all([listDocumentChunks(d.id), listDocumentComments(d.id)]);
          if (!active) return;
          setChunks(ch);
          setComments(cm);
          const reqPage = parseInt(searchParams.get('page') || '1', 10);
          if (reqPage > 1) setPageIdx(reqPage - 1);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to open document.', 'error');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [id, searchParams]);

  const pages = useMemo(() => splitIntoPages(docRecord?.extractedText || ''), [docRecord?.extractedText]);
  const safeIdx = Math.min(Math.max(0, pageIdx), Math.max(0, pages.length - 1));
  const currentPage = pages[safeIdx] || { page: 1, content: '' };

  const matchCount = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q || !docRecord?.extractedText) return 0;
    return docRecord.extractedText.toLowerCase().split(q).length - 1;
  }, [findQuery, docRecord?.extractedText]);

  const generateSummary = async () => {
    if (!docRecord || generating) return;
    setGenerating(true);
    try {
      const res = await fetch('/api/ai/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: docRecord.title,
          text: sampleRepresentativeText(docRecord.extractedText, 10000),
          mode: summaryMode,
          language: summaryLang,
          model: profile?.preferredModel || 'gemini-3.5-flash-lite',
          ...getOllamaRequestFields(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Summary failed.');
      if (data.fallbackUsed && data.fallbackReason) showToast(data.fallbackReason, 'info');
      setAiOutput(data.content);
      if (!data.cached) {
        await logUsage('summary', data.model || 'gemini-3.5-flash-lite', data.tokensEstimated || 400, data.latencyMs || 600);
      }
      if (docRecord.ownerId === user?.uid && summaryMode === 'short') {
        await updateDocumentFields(docRecord.id, { summary: data.content.slice(0, 11000) });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Summarization error.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveToNotes = async () => {
    if (!docRecord || !aiOutput.trim()) return;
    try {
      await saveNote({
        documentId: docRecord.id,
        documentTitle: docRecord.title,
        title: `${docRecord.title} — ${summaryMode}`,
        content: aiOutput,
        category: summaryMode === 'definitions' ? 'definitions' : 'summary',
        tags: [docRecord.folder, summaryLang],
      });
      showToast('Saved to Study Notes.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save note.', 'error');
    }
  };

  const handleTranslate = async () => {
    if (!currentPage.content || translating) return;
    setTranslating(true);
    try {
      const res = await fetch('/api/ai/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: currentPage.content.slice(0, 6000),
          targetLanguage: targetLang,
          model: profile?.preferredModel || 'gemini-3.5-flash-lite',
          ...getOllamaRequestFields(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Translation failed.');
      if (data.fallbackUsed && data.fallbackReason) showToast(data.fallbackReason, 'info');
      setTranslatedText(data.translated);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Translation error.', 'error');
    } finally {
      setTranslating(false);
    }
  };

  const handleAddComment = async () => {
    if (!docRecord || !newComment.trim()) return;
    try {
      const c = await addDocumentComment(docRecord, currentPage.page, newComment);
      setComments((prev) => [...prev, c]);
      setNewComment('');
      showToast('Annotation added.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add comment.', 'error');
    }
  };

  const handleAddShareEmail = async () => {
    if (!docRecord || !shareEmail.trim().includes('@')) return;
    const normalized = shareEmail.trim().toLowerCase();
    const next = Array.from(new Set([...docRecord.sharedWithEmails, normalized])).slice(0, 20);
    await updateDocumentFields(docRecord.id, { sharedWithEmails: next });
    setDocRecord({ ...docRecord, sharedWithEmails: next });
    setShareEmail('');
    showToast(`Shared with ${normalized}.`, 'success');
  };

  const handleRemoveShareEmail = async (email: string) => {
    if (!docRecord) return;
    const next = docRecord.sharedWithEmails.filter((e) => e !== email);
    await updateDocumentFields(docRecord.id, { sharedWithEmails: next });
    setDocRecord({ ...docRecord, sharedWithEmails: next });
  };

  if (loading) {
    return <div className="p-12 text-center text-sm text-slate-500">Loading document workspace...</div>;
  }

  if (!docRecord) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
        <p className="font-medium text-slate-900 dark:text-slate-100">Document not found or access denied.</p>
        <button
          type="button"
          onClick={() => navigate('/documents')}
          className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium"
        >
          Back to documents
        </button>
      </div>
    );
  }

  const isOwner = docRecord.ownerId === user?.uid;

  return (
    <div className="space-y-5">
      {/* Top toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/documents')}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white truncate">{docRecord.title}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {docRecord.classification} · {docRecord.language.toUpperCase()} · {docRecord.wordCount.toLocaleString()} words · {formatBytes(docRecord.sizeBytes)} · {pages.length} pages{docRecord.ocrApplied ? ' · OCR' : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigate(`/chat?doc=${docRecord.id}`)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap"
          >
            <MessageSquare className="w-3.5 h-3.5" /> Chat
          </button>
          <button
            type="button"
            onClick={() => navigate(`/quiz-generator?doc=${docRecord.id}`)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <HelpCircle className="w-3.5 h-3.5" /> Quiz
          </button>
          <button
            type="button"
            onClick={() => navigate(`/flashcards?doc=${docRecord.id}`)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Layers className="w-3.5 h-3.5" /> Flashcards
          </button>
          <button
            type="button"
            onClick={() => navigate(`/mindmap?doc=${docRecord.id}`)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Network className="w-3.5 h-3.5" /> Mind map
          </button>
          <button
            type="button"
            onClick={() => exportAsText(docRecord.title, docRecord.extractedText)}
            title="Download TXT"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            title="Print"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Printer className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Split-screen Document Viewer + AI Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Page viewer */}
        <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/60">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safeIdx <= 0}
                onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
                className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="text-xs font-medium tabular-nums px-2">
                Page {currentPage.page} of {pages.length}
              </span>
              <button
                type="button"
                disabled={safeIdx >= pages.length - 1}
                onClick={() => setPageIdx((p) => Math.min(pages.length - 1, p + 1))}
                className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={findQuery}
                  onChange={(e) => setFindQuery(e.target.value)}
                  placeholder="Find in doc"
                  className="pl-7 pr-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 w-32 sm:w-40"
                />
              </div>
              {findQuery && <span className="text-xs text-slate-500 tabular-nums">{matchCount} matches</span>}
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(80, z - 10))}
                className="p-1.5 rounded border border-slate-200 dark:border-slate-700"
                title="Zoom out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-xs tabular-nums w-9 text-center">{zoom}%</span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(140, z + 10))}
                className="p-1.5 rounded border border-slate-200 dark:border-slate-700"
                title="Zoom in"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="p-6 overflow-y-auto max-h-[68vh] leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-200" style={{ fontSize: `${(14 * zoom) / 100}px` }}>
            {currentPage.content}
          </div>
        </div>

        {/* Right: Intelligence Panel */}
        <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
          <div className="flex border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
            {([
              ['summary', 'Summary'],
              ['translate', 'Translate'],
              ['chunks', `Chunks (${chunks.length})`],
              ['comments', `Notes (${comments.length})`],
              ['share', 'Share'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRightTab(key)}
                className={`px-3.5 py-3 text-xs font-medium whitespace-nowrap border-b-2 transition-colors ${
                  rightTab === key
                    ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                    : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="p-5 overflow-y-auto max-h-[68vh] space-y-4">
            {rightTab === 'summary' && (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  <select
                    value={summaryMode}
                    onChange={(e) => setSummaryMode(e.target.value as typeof summaryMode)}
                    className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="short">Short summary</option>
                    <option value="executive">Executive briefing</option>
                    <option value="detailed">Detailed summary</option>
                    <option value="bullet">Bullet takeaways</option>
                    <option value="chapter">Chapter-wise</option>
                    <option value="definitions">Key definitions</option>
                    <option value="dates">Dates & metrics</option>
                    <option value="action_items">Action items</option>
                  </select>
                  <select
                    value={summaryLang}
                    onChange={(e) => setSummaryLang(e.target.value as typeof summaryLang)}
                    className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="en">English</option>
                    <option value="ta">Tamil (தமிழ்)</option>
                    <option value="bilingual">Bilingual</option>
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => void generateSummary()}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium disabled:opacity-60"
                  >
                    {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    {generating ? 'Generating...' : 'Generate summary'}
                  </button>
                  {aiOutput && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleSaveToNotes()}
                        title="Save to Study Notes"
                        className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <BookmarkPlus className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => exportAsMarkdown(`${docRecord.title} summary`, aiOutput)}
                        title="Export Markdown"
                        className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
                <div className="dm-prose text-sm text-slate-700 dark:text-slate-200 pt-2 border-t border-slate-200 dark:border-slate-800">
                  {aiOutput ? (
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{aiOutput}</ReactMarkdown>
                  ) : (
                    <p className="text-slate-500">Generate a grounded summary in English, Tamil, or bilingual format.</p>
                  )}
                </div>
              </>
            )}

            {rightTab === 'translate' && (
              <div className="space-y-3">
                <p className="text-xs text-slate-500">Translates current page (Page {currentPage.page}).</p>
                <div className="flex gap-2">
                  <select
                    value={targetLang}
                    onChange={(e) => setTargetLang(e.target.value as typeof targetLang)}
                    className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="ta">Tamil (தமிழ்)</option>
                    <option value="en">English</option>
                    <option value="bilingual">Bilingual English + Tamil</option>
                  </select>
                  <button
                    type="button"
                    disabled={translating}
                    onClick={() => void handleTranslate()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium disabled:opacity-60"
                  >
                    {translating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Languages className="w-3.5 h-3.5" />}
                    Translate
                  </button>
                </div>
                {translatedText && (
                  <div className="dm-prose text-sm pt-3 border-t border-slate-200 dark:border-slate-800 whitespace-pre-wrap">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{translatedText}</ReactMarkdown>
                  </div>
                )}
              </div>
            )}

            {rightTab === 'chunks' && (
              <div className="space-y-3">
                {chunks.length === 0 ? (
                  <p className="text-xs text-slate-500">No stored chunks found; RAG queries dynamically chunk extracted text.</p>
                ) : (
                  chunks.map((ch) => (
                    <div key={ch.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5">
                      <button
                        type="button"
                        onClick={() => setPageIdx(Math.max(0, ch.pageNumber - 1))}
                        className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline tabular-nums"
                      >
                        Chunk #{ch.chunkIndex + 1} · Page {ch.pageNumber} · ~{ch.tokenEstimate} tokens
                      </button>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-4">{ch.content}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {rightTab === 'comments' && (
              <div className="space-y-4">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newComment}
                    onChange={(e) => setNewComment(e.target.value)}
                    placeholder={`Add annotation for page ${currentPage.page}...`}
                    onKeyDown={(e) => e.key === 'Enter' && void handleAddComment()}
                    className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddComment()}
                    className="px-3 py-2 rounded-lg bg-blue-600 text-white"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="space-y-2.5">
                  {comments.map((cm) => (
                    <div key={cm.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          {cm.authorName} · Page {cm.pageNumber}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await toggleCommentResolved(docRecord.id, cm.id, !cm.resolved);
                            setComments((prev) => prev.map((x) => (x.id === cm.id ? { ...x, resolved: !cm.resolved } : x)));
                          }}
                          className={`inline-flex items-center gap-1 ${cm.resolved ? 'text-emerald-600' : 'text-slate-400 hover:text-emerald-600'}`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {cm.resolved ? 'Resolved' : 'Resolve'}
                        </button>
                      </div>
                      <p className={`text-xs leading-relaxed ${cm.resolved ? 'line-through text-slate-400' : 'text-slate-700 dark:text-slate-300'}`}>
                        {cm.content}
                      </p>
                    </div>
                  ))}
                  {comments.length === 0 && <p className="text-xs text-slate-500">No page annotations yet.</p>}
                </div>
              </div>
            )}

            {rightTab === 'share' && (
              <div className="space-y-4">
                <p className="text-xs text-slate-500">
                  Grant verified Google accounts read and comment access to this document.
                </p>
                {isOwner ? (
                  <div className="flex gap-2">
                    <input
                      type="email"
                      value={shareEmail}
                      onChange={(e) => setShareEmail(e.target.value)}
                      placeholder="colleague@example.com"
                      className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <button
                      type="button"
                      onClick={() => void handleAddShareEmail()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium"
                    >
                      <Share2 className="w-3.5 h-3.5" /> Share
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-amber-600">Only the document owner can manage sharing permissions.</p>
                )}

                <div className="space-y-2">
                  {docRecord.sharedWithEmails.map((email) => (
                    <div key={email} className="flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
                      <span>{email}</span>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => void handleRemoveShareEmail(email)}
                          className="text-red-500 hover:underline"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                  {docRecord.sharedWithEmails.length === 0 && (
                    <p className="text-xs text-slate-500">This document is private to you.</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
