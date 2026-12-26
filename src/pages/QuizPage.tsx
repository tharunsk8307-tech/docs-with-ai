import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { HelpCircle, Loader2, CheckCircle2, XCircle, Download, Trash2 } from 'lucide-react';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { listOwned, listUserDocuments, logUsage, removeOwned, saveQuiz, submitQuizAttempt } from '../lib/db';
import { exportAsMarkdown, formatTimestamp } from '../lib/export';
import { sampleRepresentativeText } from '../lib/rag';
import { getOllamaRequestFields } from '../lib/ollama';
import type { DocumentRecord, QuizQuestion, QuizRecord } from '../types';

export function QuizPage() {
  const [searchParams] = useSearchParams();
  const { showToast } = useToast();
  const { profile } = useAuth();

  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [quizzes, setQuizzes] = useState<QuizRecord[]>([]);
  const [activeQuiz, setActiveQuiz] = useState<QuizRecord | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});

  const [docId, setDocId] = useState(searchParams.get('doc') || '');
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [count, setCount] = useState(6);
  const [types, setTypes] = useState<Array<'mcq' | 'true_false' | 'fill_blank' | 'short_answer'>>(['mcq', 'true_false']);
  const [language, setLanguage] = useState<'en' | 'ta' | 'bilingual'>('en');
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    Promise.all([listUserDocuments(true), listOwned<QuizRecord>('quizzes', 40)])
      .then(([dList, qList]) => {
        const usable = dList.filter((d) => !d.isTrashed);
        setDocs(usable);
        setQuizzes(qList);
        if (!docId && usable.length > 0) setDocId(usable[0].id);
      })
      .catch(() => {});
  }, []);

  const toggleType = (t: 'mcq' | 'true_false' | 'fill_blank' | 'short_answer') => {
    setTypes((prev) =>
      prev.includes(t) ? (prev.length > 1 ? prev.filter((x) => x !== t) : prev) : [...prev, t]
    );
  };

  const handleGenerate = async () => {
    if (generating) return;
    const selectedDoc = docs.find((d) => d.id === docId);
    if (!selectedDoc) {
      showToast('Select a document first.', 'info');
      return;
    }
    setGenerating(true);
    try {
      const res = await fetch('/api/ai/quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: selectedDoc.title,
          text: sampleRepresentativeText(selectedDoc.extractedText, 9000),
          difficulty,
          count,
          types,
          language,
          model: profile?.preferredModel || 'gemini-3.5-flash-lite',
          ...getOllamaRequestFields(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Quiz generation failed.');
      if (data.fallbackUsed && data.fallbackReason) showToast(data.fallbackReason, 'info');
      const saved = await saveQuiz({
        documentId: selectedDoc.id,
        documentTitle: selectedDoc.title,
        title: `${selectedDoc.title} (${difficulty})`,
        difficulty,
        questionCount: data.questions.length,
        questions: data.questions,
        score: 0,
        completed: false,
      });
      setQuizzes((prev) => [saved, ...prev]);
      setActiveQuiz(saved);
      setAnswers({});
      if (!data.cached) {
        await logUsage('quiz', data.model || 'gemini-3.5-flash-lite', data.tokensEstimated || 600, data.latencyMs || 1200);
      }
      showToast('Quiz generated and saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to generate quiz.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleSubmit = async () => {
    if (!activeQuiz || activeQuiz.completed) return;
    let correct = 0;
    const graded: QuizQuestion[] = activeQuiz.questions.map((q) => {
      const userAns = (answers[q.id] || '').trim();
      const target = q.correctAnswer.trim().toLowerCase();
      const isCorrect =
        userAns.toLowerCase() === target ||
        (q.type === 'short_answer' && target.length > 0 && userAns.length > 3 && target.split(/\s+/).some((w) => w.length > 4 && userAns.toLowerCase().includes(w)));
      if (isCorrect) correct++;
      return { ...q, userAnswer: userAns, isCorrect };
    });
    const score = Math.round((correct / Math.max(1, graded.length)) * 100);
    await submitQuizAttempt(activeQuiz.id, graded, score);
    const updated = { ...activeQuiz, questions: graded, score, completed: true };
    setActiveQuiz(updated);
    setQuizzes((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    showToast(`Graded: ${correct}/${graded.length} (${score}%).`, 'success');
  };

  const handleExport = (q: QuizRecord) => {
    const body = q.questions
      .map(
        (item, idx) =>
          `### ${idx + 1}. ${item.question}\n${item.options.length ? item.options.map((o) => `- ${o}`).join('\n') + '\n' : ''}\n**Answer:** ${item.correctAnswer}\n**Explanation:** ${item.explanation}`
      )
      .join('\n\n---\n\n');
    exportAsMarkdown(q.title, body);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Quiz Generator</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Build grounded assessments with automatic grading, explanations, and saved quiz history.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside className="lg:col-span-4 space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="font-semibold text-sm">Create new quiz</h3>
            <label className="block space-y-1.5 text-xs">
              <span className="font-medium">Document</span>
              <select
                value={docId}
                onChange={(e) => setDocId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="">Select document...</option>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>{d.title}</option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium">Difficulty</span>
                <select
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </label>
              <label className="block space-y-1.5 text-xs">
                <span className="font-medium">Questions</span>
                <input
                  type="number"
                  min={2}
                  max={15}
                  value={count}
                  onChange={(e) => setCount(Math.max(2, Math.min(15, Number(e.target.value) || 5)))}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
                />
              </label>
            </div>

            <div className="space-y-1.5 text-xs">
              <span className="font-medium">Question types</span>
              <div className="grid grid-cols-2 gap-2">
                {([
                  ['mcq', 'Multiple choice'],
                  ['true_false', 'True / False'],
                  ['fill_blank', 'Fill in blank'],
                  ['short_answer', 'Short answer'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input type="checkbox" checked={types.includes(key)} onChange={() => toggleType(key)} />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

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

            <button
              type="button"
              disabled={generating || docs.length === 0}
              onClick={() => void handleGenerate()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium disabled:opacity-60"
            >
              {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <HelpCircle className="w-4 h-4" />}
              {generating ? 'Generating quiz...' : 'Generate quiz'}
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
            <h3 className="font-semibold text-xs text-slate-500">Quiz history</h3>
            {quizzes.length === 0 ? (
              <p className="text-xs text-slate-500">No quizzes created yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-64 overflow-y-auto">
                {quizzes.map((q) => (
                  <div
                    key={q.id}
                    onClick={() => {
                      setActiveQuiz(q);
                      setAnswers({});
                    }}
                    className={`flex items-center justify-between gap-2 p-2.5 rounded-lg text-xs cursor-pointer transition-colors ${
                      activeQuiz?.id === q.id
                        ? 'bg-slate-100 dark:bg-slate-800 font-medium'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate">{q.title}</div>
                      <div className="text-slate-500 tabular-nums">
                        {q.completed ? `${Math.round(q.score)}%` : 'In progress'} · {formatTimestamp(q.createdAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        await removeOwned('quizzes', q.id);
                        setQuizzes((prev) => prev.filter((x) => x.id !== q.id));
                        if (activeQuiz?.id === q.id) setActiveQuiz(null);
                      }}
                      className="text-slate-400 hover:text-red-500 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        <section className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 min-h-[420px]">
          {!activeQuiz ? (
            <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center space-y-2 text-slate-500">
              <HelpCircle className="w-8 h-8 text-slate-400" />
              <p className="font-medium text-slate-900 dark:text-slate-100">No quiz selected</p>
              <p className="text-sm max-w-sm">Generate a new quiz from any document or select a past attempt from history.</p>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="font-display font-semibold text-lg">{activeQuiz.title}</h3>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {activeQuiz.questionCount} questions · {activeQuiz.difficulty}
                    {activeQuiz.completed ? ` · Final Score: ${Math.round(activeQuiz.score)}%` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleExport(activeQuiz)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Download className="w-3.5 h-3.5" /> Download key
                </button>
              </div>

              <div className="space-y-6">
                {activeQuiz.questions.map((q, idx) => (
                  <div key={q.id} className="space-y-3 pb-5 border-b border-slate-100 dark:border-slate-800 last:border-b-0">
                    <div className="flex items-start gap-2">
                      <span className="text-sm font-semibold tabular-nums text-slate-500">{idx + 1}.</span>
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{q.question}</p>
                    </div>

                    {q.options && q.options.length > 0 ? (
                      <div className="space-y-2 pl-5">
                        {q.options.map((opt) => {
                          const chosen = (activeQuiz.completed ? q.userAnswer : answers[q.id]) === opt;
                          const isAnswer = activeQuiz.completed && opt === q.correctAnswer;
                          return (
                            <label
                              key={opt}
                              className={`flex items-center gap-2.5 p-2.5 rounded-lg border text-sm cursor-pointer transition-colors ${
                                isAnswer
                                  ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30'
                                  : chosen && activeQuiz.completed && !isAnswer
                                    ? 'border-red-400 bg-red-50 dark:bg-red-950/30'
                                    : chosen
                                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/30'
                                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                              }`}
                            >
                              <input
                                type="radio"
                                name={q.id}
                                disabled={activeQuiz.completed}
                                checked={Boolean(chosen)}
                                onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                              />
                              <span>{opt}</span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="pl-5">
                        <input
                          type="text"
                          disabled={activeQuiz.completed}
                          value={activeQuiz.completed ? q.userAnswer || '' : answers[q.id] || ''}
                          onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                          placeholder="Type your answer..."
                          className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </div>
                    )}

                    {activeQuiz.completed && (
                      <div className="pl-5 text-xs space-y-1">
                        <div className={`inline-flex items-center gap-1.5 font-medium ${q.isCorrect ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                          {q.isCorrect ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                          {q.isCorrect ? 'Correct' : `Correct answer: ${q.correctAnswer}`}
                        </div>
                        <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{q.explanation}</p>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {!activeQuiz.completed && (
                <button
                  type="button"
                  onClick={() => void handleSubmit()}
                  className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
                >
                  Submit & grade quiz
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
