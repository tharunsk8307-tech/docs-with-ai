import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  FileText,
  MessageSquare,
  GraduationCap,
  HelpCircle,
  BookOpen,
  Layers,
  Network,
  GitCompare,
  Mic,
  ArrowRight,
  Upload,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { listAnnouncements, listConversations, listOwned, listUserDocuments } from '../lib/db';
import { formatBytes, formatTimestamp } from '../lib/export';
import { SkeletonBlock, TableRowSkeleton } from '../components/Skeletons';
import type { Announcement, Conversation, DocumentRecord, FlashcardDeck, QuizRecord, StudyNote } from '../types';

export function DashboardPage() {
  const { profile, user } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [notes, setNotes] = useState<StudyNote[]>([]);
  const [quizzes, setQuizzes] = useState<QuizRecord[]>([]);
  const [decks, setDecks] = useState<FlashcardDeck[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [d, c, n, q, f, a] = await Promise.all([
          listUserDocuments(),
          listConversations(),
          listOwned<StudyNote>('notes', 30),
          listOwned<QuizRecord>('quizzes', 30),
          listOwned<FlashcardDeck>('flashcards', 30),
          listAnnouncements(false),
        ]);
        if (!active) return;
        setDocs(d.filter((x) => !x.isTrashed));
        setConvs(c);
        setNotes(n);
        setQuizzes(q);
        setDecks(f);
        setAnnouncements(a);
      } catch (err) {
        console.error(err);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const totalWords = docs.reduce((sum, d) => sum + (d.wordCount || 0), 0);
  const totalBytes = docs.reduce((sum, d) => sum + (d.sizeBytes || 0), 0);
  const recentDocs = docs.slice(0, 6);
  const firstName = (profile?.displayName || user?.displayName || 'there').split(' ')[0];

  const tools = [
    { to: '/chat', label: 'AI Document Chat', desc: 'Grounded Q&A with page citations', icon: MessageSquare },
    { to: '/ai-tutor', label: 'AI Tutor', desc: 'Step-by-step teaching & study plans', icon: GraduationCap },
    { to: '/quiz-generator', label: 'Quiz Generator', desc: 'MCQs, true/false & auto-grading', icon: HelpCircle },
    { to: '/notes', label: 'Study Notes', desc: 'Summaries, outlines & exam prep', icon: BookOpen },
    { to: '/flashcards', label: 'Flashcards', desc: 'Spaced repetition active recall', icon: Layers },
    { to: '/mindmap', label: 'Mind Maps', desc: 'Knowledge graphs & timelines', icon: Network },
    { to: '/comparison', label: 'Compare Files', desc: 'Side-by-side diffs & similarity', icon: GitCompare },
    { to: '/voice-chat', label: 'Voice AI', desc: 'Speak questions & listen to answers', icon: Mic },
  ];

  return (
    <div className="space-y-8">
      {/* Announcements */}
      {announcements.map((ann) => (
        <div
          key={ann.id}
          className="flex items-start gap-3 px-4 py-3 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/30 text-sm text-slate-800 dark:text-slate-200"
        >
          <AlertCircle className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">{ann.title}</span>
            <span className="mx-2 text-slate-400">·</span>
            <span>{ann.message}</span>
          </div>
        </div>
      ))}

      {/* Hero Welcome Banner */}
      <section className="relative overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-900 min-h-[190px] flex items-end">
        <img
          src="/src/assets/images/documind_workspace_banner_1797697188584.jpg"
          alt="Minimalist matte slate and frosted glass planes"
          referrerPolicy="no-referrer"
          decoding="async"
          fetchPriority="high"
          className="absolute inset-0 w-full h-full object-cover opacity-80"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-slate-950/90 via-slate-950/75 to-slate-950/40" />
        <div className="relative z-10 p-6 sm:p-8 flex flex-col md:flex-row md:items-end justify-between gap-6 w-full">
          <div className="space-y-2 max-w-xl">
            <p className="text-xs font-medium text-blue-300">Workspace overview</p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Welcome back, {firstName}
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Manage PDFs, Word docs, spreadsheets, and scanned Tamil or English images in one grounded workspace powered by Gemini.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/documents?upload=1')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              Upload files
            </button>
            <button
              type="button"
              onClick={() => navigate('/chat')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white border border-white/20 text-sm font-medium transition-colors whitespace-nowrap"
            >
              <MessageSquare className="w-4 h-4" />
              Open AI chat
            </button>
          </div>
        </div>
      </section>

      {/* Metrics Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Active documents', value: docs.length.toLocaleString(), sub: formatBytes(totalBytes) },
          { label: 'Indexed words', value: totalWords.toLocaleString(), sub: 'Searchable chunks' },
          { label: 'Chat sessions', value: convs.length.toLocaleString(), sub: 'Grounded history' },
          { label: 'Study assets', value: (notes.length + quizzes.length + decks.length).toLocaleString(), sub: `${quizzes.length} quizzes · ${notes.length} notes` },
        ].map((metric) => (
          <div
            key={metric.label}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-1.5"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{metric.label}</div>
            {loading ? (
              <>
                <SkeletonBlock className="h-7 w-16" />
                <SkeletonBlock className="h-3.5 w-24" />
              </>
            ) : (
              <>
                <div className="font-display text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{metric.value}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{metric.sub}</div>
              </>
            )}
          </div>
        ))}
      </section>

      {/* Recent Documents */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Recent documents</h3>
          <Link to="/documents" className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap">
            View all
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {loading ? (
            <TableRowSkeleton rows={4} />
          ) : recentDocs.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <FileText className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="space-y-1">
                <p className="font-medium text-slate-900 dark:text-slate-100">No documents uploaded yet</p>
                <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Upload a PDF, DOCX, Excel sheet, TXT, Markdown file, or scanned Tamil/English image to unlock AI chat, summaries, quizzes, and knowledge graphs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/documents?upload=1')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium hover:opacity-90"
              >
                <Upload className="w-4 h-4" />
                Upload your first document
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="px-5 py-3">Document</th>
                    <th className="px-5 py-3 hidden sm:table-cell">Category</th>
                    <th className="px-5 py-3 hidden md:table-cell text-right">Words</th>
                    <th className="px-5 py-3 hidden md:table-cell text-right">Size</th>
                    <th className="px-5 py-3 text-right">Added</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {recentDocs.map((d) => (
                    <tr
                      key={d.id}
                      onClick={() => navigate(`/documents/${d.id}`)}
                      className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-xs">{d.title}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {d.folder} · {d.language.toUpperCase()}{d.ocrApplied ? ' · OCR' : ''}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 hidden sm:table-cell text-slate-600 dark:text-slate-300">{d.classification}</td>
                      <td className="px-5 py-3.5 hidden md:table-cell text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {d.wordCount.toLocaleString()}
                      </td>
                      <td className="px-5 py-3.5 hidden md:table-cell text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {formatBytes(d.sizeBytes)}
                      </td>
                      <td className="px-5 py-3.5 text-right tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatTimestamp(d.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* AI Modules Grid */}
      <section className="space-y-3">
        <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Intelligence suite</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {tools.map(({ to, label, desc, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="group bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 rounded-xl p-5 transition-colors space-y-2"
            >
              <div className="flex items-center justify-between">
                <Icon className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <ArrowRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors" />
              </div>
              <div className="font-medium text-slate-900 dark:text-slate-100">{label}</div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{desc}</p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
