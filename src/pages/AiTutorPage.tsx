import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { GraduationCap, Loader2, BookmarkPlus, Download, AlertCircle } from 'lucide-react';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { listUserDocuments, logUsage, saveNote } from '../lib/db';
import { exportAsMarkdown } from '../lib/export';
import { extractRelevantExcerpt } from '../lib/rag';
import { getOllamaRequestFields } from '../lib/ollama';
import type { DocumentRecord } from '../types';

export function AiTutorPage() {
  const { showToast } = useToast();
  const { profile } = useAuth();
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [docId, setDocId] = useState('');
  const [topic, setTopic] = useState('');
  const [level, setLevel] = useState<'beginner' | 'intermediate' | 'advanced'>('beginner');
  const [style, setStyle] = useState<'explain' | 'step_by_step' | 'examples' | 'study_plan' | 'exam_qa'>('step_by_step');
  const [language, setLanguage] = useState<'en' | 'ta' | 'bilingual'>('en');
  const [loading, setLoading] = useState(false);
  const [lesson, setLesson] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    listUserDocuments(true)
      .then((list) => setDocs(list.filter((d) => !d.isTrashed)))
      .catch(() => {});
  }, []);

  const selectedDoc = docs.find((d) => d.id === docId);

  const handleTeach = async () => {
    if (loading) return;
    if (!topic.trim()) {
      showToast('Enter a topic or question to study.', 'info');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const relevantDocText = selectedDoc
        ? extractRelevantExcerpt(selectedDoc.extractedText, topic, 8000)
        : '';
      const res = await fetch('/api/ai/tutor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic,
          documentText: relevantDocText,
          documentTitle: selectedDoc?.title || '',
          level,
          style,
          language,
          model: profile?.preferredModel || 'gemini-3.5-flash-lite',
          ...getOllamaRequestFields(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Tutor request failed.');
      if (data.fallbackUsed && data.fallbackReason) showToast(data.fallbackReason, 'info');
      setLesson(data.content);
      if (!data.cached) {
        await logUsage('tutor', data.model || 'gemini-3.5-flash-lite', data.tokensEstimated || 500, data.latencyMs || 800);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate lesson.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!lesson.trim()) return;
    await saveNote({
      documentId: selectedDoc?.id || 'tutor',
      documentTitle: selectedDoc?.title || 'AI Tutor',
      title: `Tutor: ${topic.slice(0, 80)}`,
      content: lesson,
      category: style === 'exam_qa' ? 'exam_prep' : 'notes',
      tags: ['tutor', level, language],
    });
    showToast('Saved lesson to Study Notes.', 'success');
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">AI Tutor</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Generate tailored lessons, step-by-step walkthroughs, real-world analogies, study plans, and exam preparation guides.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Source document (optional)</span>
            <select
              value={docId}
              onChange={(e) => setDocId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="">General topic (no document)</option>
              {docs.map((d) => (
                <option key={d.id} value={d.id}>{d.title}</option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Topic or chapter</span>
            <textarea
              rows={3}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. Explain Chapter 2 core concepts, or teach gradient descent intuitively"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1.5 text-xs">
              <span className="font-medium">Level</span>
              <select
                value={level}
                onChange={(e) => setLevel(e.target.value as typeof level)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="beginner">Beginner</option>
                <option value="intermediate">Intermediate</option>
                <option value="advanced">Advanced</option>
              </select>
            </label>
            <label className="block space-y-1.5 text-xs">
              <span className="font-medium">Language</span>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as typeof language)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="en">English</option>
                <option value="ta">Tamil (தமிழ்)</option>
                <option value="bilingual">Bilingual</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1.5 text-xs">
            <span className="font-medium">Teaching style</span>
            <select
              value={style}
              onChange={(e) => setStyle(e.target.value as typeof style)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="step_by_step">Step-by-step walkthrough</option>
              <option value="explain">Conceptual explanation</option>
              <option value="examples">Real-world examples</option>
              <option value="study_plan">7-day study plan</option>
              <option value="exam_qa">Exam Q&A prep</option>
            </select>
          </label>

          <button
            type="button"
            disabled={loading}
            onClick={() => void handleTeach()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium disabled:opacity-60"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <GraduationCap className="w-4 h-4" />}
            {loading ? 'Preparing lesson...' : 'Start lesson'}
          </button>
        </div>

        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 min-h-[420px] space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
          {lesson ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <span className="text-sm font-semibold">Lesson · {level} · {style.replace('_', ' ')}</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSave()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" /> Save note
                  </button>
                  <button
                    type="button"
                    onClick={() => exportAsMarkdown(`Tutor - ${topic}`, lesson)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" /> Export
                  </button>
                </div>
              </div>
              <div className="dm-prose text-sm text-slate-800 dark:text-slate-200">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{lesson}</ReactMarkdown>
              </div>
            </div>
          ) : (
            <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center space-y-2 text-slate-500">
              <GraduationCap className="w-8 h-8 text-slate-400" />
              <p className="font-medium text-slate-900 dark:text-slate-100">Ready when you are</p>
              <p className="text-sm max-w-sm">Choose a document or enter any topic on the left to generate a guided lesson with follow-up practice questions.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
