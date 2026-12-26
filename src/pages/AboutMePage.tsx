import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Save,
  Download,
  LogOut,
  Trash2,
  Search,
  ArrowRight,
  Sun,
  Moon,
  ShieldCheck,
  FileText,
  MessageSquare,
  GraduationCap,
  HelpCircle,
  BookOpen,
  Layers,
  Network,
  GitCompare,
  Mic,
  Users,
  BarChart3,
  Bell,
  Settings,
  LayoutDashboard,
  Languages,
  CheckCircle2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import {
  listConversations,
  listOwned,
  listUsageRecords,
  listUserDocuments,
} from '../lib/db';
import { exportAsJson, formatBytes, formatTimestamp } from '../lib/export';
import {
  AVAILABLE_MODELS,
  type Conversation,
  type DocumentRecord,
  type FlashcardDeck,
  type MindMapRecord,
  type PreferredLanguage,
  type QuizRecord,
  type StudyNote,
  type UsageRecord,
} from '../types';

interface FeatureGuide {
  title: string;
  route: string;
  category: 'Core' | 'Study & AI' | 'Team & Control';
  summary: string;
  controls: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const FEATURE_DIRECTORY: FeatureGuide[] = [
  {
    title: 'Dashboard',
    route: '/dashboard',
    category: 'Core',
    summary: 'Overview of uploaded files, indexed words, active chats, study tools, and admin announcements.',
    controls: 'Quick-launch buttons to upload files or start AI chat, plus direct rows into recent documents.',
    icon: LayoutDashboard,
  },
  {
    title: 'Document Library & Upload',
    route: '/documents',
    category: 'Core',
    summary: 'Drag-and-drop single or bulk uploads for PDF, DOCX, XLSX, CSV, TXT, MD, HTML, PNG, and JPG with duplicate detection.',
    controls: 'Set folder, tags, and English/Tamil OCR hints. Filter by All, Favorites, Shared, Archived, or Trash.',
    icon: FileText,
  },
  {
    title: 'Split Viewer, OCR & Translator',
    route: '/documents',
    category: 'Core',
    summary: 'Page-by-page document viewer with search, zoom, Tamil/English OCR text, chunk inspection, and export.',
    controls: 'Open any document to summarize, translate pages, add collaborative comments, or share by email.',
    icon: Languages,
  },
  {
    title: 'Hybrid RAG AI Chat',
    route: '/chat',
    category: 'Core',
    summary: 'Streamed Q&A grounded across one or multiple selected documents with clickable page citations.',
    controls: 'Pick source docs, switch AI model (Gemini or Ollama with fallback), pick language, copy, rate, stop, or export.',
    icon: MessageSquare,
  },
  {
    title: 'AI Tutor',
    route: '/ai-tutor',
    category: 'Study & AI',
    summary: 'Guided teacher generating explanations, step-by-step lessons, real-world examples, study plans, and exam Q&A.',
    controls: 'Attach any document or type a topic, choose Beginner/Intermediate/Advanced level and language, then save to notes.',
    icon: GraduationCap,
  },
  {
    title: 'Quiz Generator',
    route: '/quiz-generator',
    category: 'Study & AI',
    summary: 'Creates MCQ, True/False, Fill-in-the-blank, and Short Answer quizzes with automatic grading and explanations.',
    controls: 'Choose difficulty, question count, types, and language. Review saved history and download answer keys.',
    icon: HelpCircle,
  },
  {
    title: 'Study Notes',
    route: '/notes',
    category: 'Study & AI',
    summary: 'AI-generated structured notes, executive summaries, outlines, definitions, and exam prep guides.',
    controls: 'Create blank Markdown notes or generate from documents, edit inline, filter by category, export MD/TXT.',
    icon: BookOpen,
  },
  {
    title: 'Flashcards',
    route: '/flashcards',
    category: 'Study & AI',
    summary: 'Active-recall flip cards with spaced-repetition scheduling persisted to your account.',
    controls: 'Generate decks from any file, flip to check hints/answers, and rate Again (1d), Review (3d), or Mastered (7d).',
    icon: Layers,
  },
  {
    title: 'Mind Maps & Knowledge Graphs',
    route: '/mindmap',
    category: 'Study & AI',
    summary: 'Interactive visual graph mapping core concepts, people, organizations, metrics, relationships, and timelines.',
    controls: 'Click any node to inspect details and connected edges, switch saved graphs, or export graph JSON.',
    icon: Network,
  },
  {
    title: 'Document Comparison',
    route: '/comparison',
    category: 'Study & AI',
    summary: 'Side-by-side semantic comparison, vocabulary similarity score, and inline sentence diffs across two files.',
    controls: 'Select baseline and comparison files to generate a diff matrix, export Markdown, or print as PDF.',
    icon: GitCompare,
  },
  {
    title: 'Voice AI',
    route: '/voice-chat',
    category: 'Study & AI',
    summary: 'Speak questions in English or Tamil and hear natural synthesized answers grounded in your documents.',
    controls: 'Pick document context, language, and voice persona (Kore, Puck, Charon, Fenrir, Zephyr), then use mic or text.',
    icon: Mic,
  },
  {
    title: 'Team Collaboration',
    route: '/collaboration',
    category: 'Team & Control',
    summary: 'Invite teammates by email, manage pending/accepted/revoked roles, browse shared docs, and review activity.',
    controls: 'Send Viewer/Editor/Admin invites, accept incoming invites, and inspect workspace audit history.',
    icon: Users,
  },
  {
    title: 'Analytics & Reports',
    route: '/analytics',
    category: 'Team & Control',
    summary: 'Live charts covering storage usage, AI request distribution, estimated tokens, latency, and quiz averages.',
    controls: 'Review bar and classification charts and export your AI usage log as CSV.',
    icon: BarChart3,
  },
  {
    title: 'Notifications',
    route: '/notifications',
    category: 'Team & Control',
    summary: 'In-app inbox for document uploads, OCR processing updates, quiz completion scores, and team events.',
    controls: 'Click any notification to jump to the related item or mark all unread alerts as read.',
    icon: Bell,
  },
  {
    title: 'Settings & Preferences',
    route: '/settings',
    category: 'Team & Control',
    summary: 'Workspace configuration for default model, response language, display theme, and plan quota comparison.',
    controls: 'Update defaults anytime and compare Free, Pro, Business, and Enterprise limits.',
    icon: Settings,
  },
  {
    title: 'Admin Portal',
    route: '/admin',
    category: 'Team & Control',
    summary: 'Administrator console for backend health, Gemini/Ollama provider checks, announcements, and global audit logs.',
    controls: 'Available to verified administrators to broadcast system messages and track token totals.',
    icon: ShieldCheck,
    adminOnly: true,
  },
];

export function AboutMePage() {
  const { user, profile, isAdmin, theme, toggleTheme, updatePreferences, signOut, deleteProfile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  // Editable personal fields
  const [displayName, setDisplayName] = useState(profile?.displayName || user?.displayName || '');
  const [jobTitle, setJobTitle] = useState(profile?.jobTitle || '');
  const [organization, setOrganization] = useState(profile?.organization || '');
  const [studyFocus, setStudyFocus] = useState(profile?.studyFocus || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [preferredModel, setPreferredModel] = useState(profile?.preferredModel || 'gemini-3.5-flash-lite');
  const [preferredLanguage, setPreferredLanguage] = useState<PreferredLanguage>(profile?.preferredLanguage || 'en');
  const [saving, setSaving] = useState(false);

  // Live workspace data
  const [loadingStats, setLoadingStats] = useState(true);
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [notes, setNotes] = useState<StudyNote[]>([]);
  const [quizzes, setQuizzes] = useState<QuizRecord[]>([]);
  const [decks, setDecks] = useState<FlashcardDeck[]>([]);
  const [maps, setMaps] = useState<MindMapRecord[]>([]);
  const [usage, setUsage] = useState<UsageRecord[]>([]);

  // Feature guide filters & delete modal
  const [featureQuery, setFeatureQuery] = useState('');
  const [featureCat, setFeatureCat] = useState<'All' | FeatureGuide['category']>('All');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setDisplayName(profile?.displayName || user?.displayName || '');
    setJobTitle(profile?.jobTitle || '');
    setOrganization(profile?.organization || '');
    setStudyFocus(profile?.studyFocus || '');
    setBio(profile?.bio || '');
    setPreferredModel(profile?.preferredModel || 'gemini-3.5-flash-lite');
    setPreferredLanguage(profile?.preferredLanguage || 'en');
  }, [profile, user]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoadingStats(true);
      try {
        const [d, c, n, q, f, m, u] = await Promise.all([
          listUserDocuments(true),
          listConversations(),
          listOwned<StudyNote>('notes', 50),
          listOwned<QuizRecord>('quizzes', 50),
          listOwned<FlashcardDeck>('flashcards', 50),
          listOwned<MindMapRecord>('mindmaps', 30),
          listUsageRecords(false),
        ]);
        if (!active) return;
        setDocs(d.filter((x) => !x.isTrashed));
        setConvs(c);
        setNotes(n);
        setQuizzes(q);
        setDecks(f);
        setMaps(m);
        setUsage(u);
      } catch {
        // Non-fatal; profile editor still works
      } finally {
        if (active) setLoadingStats(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const totalBytes = docs.reduce((s, d) => s + (d.sizeBytes || 0), 0);
  const totalWords = docs.reduce((s, d) => s + (d.wordCount || 0), 0);
  const totalTokens = usage.reduce((s, u) => s + (u.tokensEstimated || 0), 0);
  const completedQuizzes = quizzes.filter((q) => q.completed);
  const avgScore = completedQuizzes.length
    ? Math.round(completedQuizzes.reduce((s, q) => s + q.score, 0) / completedQuizzes.length)
    : null;

  const filteredFeatures = useMemo(() => {
    const q = featureQuery.trim().toLowerCase();
    return FEATURE_DIRECTORY.filter((f) => {
      if (f.adminOnly && !isAdmin) return false;
      if (featureCat !== 'All' && f.category !== featureCat) return false;
      if (!q) return true;
      return (
        f.title.toLowerCase().includes(q) ||
        f.summary.toLowerCase().includes(q) ||
        f.controls.toLowerCase().includes(q)
      );
    });
  }, [featureQuery, featureCat, isAdmin]);

  const handleSaveProfile = async () => {
    setSaving(true);
    try {
      await updatePreferences({
        displayName: displayName.trim() || 'DocuMind User',
        jobTitle: jobTitle.trim(),
        organization: organization.trim(),
        studyFocus: studyFocus.trim(),
        bio: bio.trim(),
        preferredModel,
        preferredLanguage,
      });
      showToast('About Me profile saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleExportMyData = () => {
    exportAsJson('documind-my-workspace-data', {
      exportedAt: new Date().toISOString(),
      profile: {
        uid: user?.uid,
        email: user?.email,
        displayName,
        jobTitle,
        organization,
        studyFocus,
        bio,
        role: isAdmin ? 'admin' : profile?.role || 'user',
        plan: profile?.plan || 'free',
        preferredModel,
        preferredLanguage,
        theme,
      },
      summary: {
        documents: docs.length,
        indexedWords: totalWords,
        storageBytes: totalBytes,
        conversations: convs.length,
        notes: notes.length,
        quizzes: quizzes.length,
        flashcardDecks: decks.length,
        mindMaps: maps.length,
        estimatedTokens: totalTokens,
      },
      documents: docs.map((d) => ({
        id: d.id,
        title: d.title,
        fileName: d.fileName,
        folder: d.folder,
        language: d.language,
        classification: d.classification,
        wordCount: d.wordCount,
        summary: d.summary,
      })),
      notes: notes.map((n) => ({ id: n.id, title: n.title, category: n.category, content: n.content })),
      quizzes: quizzes.map((q) => ({ id: q.id, title: q.title, difficulty: q.difficulty, score: q.score, completed: q.completed })),
      flashcardDecks: decks.map((f) => ({ id: f.id, title: f.title, count: f.cards.length, masteredCount: f.masteredCount })),
      mindMaps: maps.map((m) => ({ id: m.id, title: m.title, nodeCount: m.nodes.length, edgeCount: m.edges.length })),
    });
    showToast('Exported your workspace data as JSON.', 'success');
  };

  const handleDeleteProfile = async () => {
    setDeleting(true);
    try {
      await deleteProfile();
      navigate('/login', { replace: true });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete profile.', 'error');
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Page Heading */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            About Me & App Control Center
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Manage your personal profile, defaults, privacy controls, and explore every feature across DocuMind AI.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportMyData}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap self-start sm:self-auto"
        >
          <Download className="w-4 h-4" />
          Export my data
        </button>
      </div>

      {/* Personal Profile Summary + Editor */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Identity Card */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-4">
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={displayName || 'User avatar'}
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="w-16 h-16 rounded-full bg-slate-200 dark:bg-slate-800 flex items-center justify-center text-xl font-bold text-slate-700 dark:text-slate-200 shrink-0">
                {(displayName || user?.email || 'U').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 space-y-0.5">
              <h3 className="font-display font-bold text-lg text-slate-900 dark:text-white truncate">
                {displayName || 'DocuMind User'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{user?.email}</p>
              <p className="text-xs text-blue-600 dark:text-blue-400 font-medium capitalize">
                {isAdmin ? 'Admin' : profile?.role || 'user'} · {profile?.plan || 'free'} plan
              </p>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Title</span>
              <span className="font-medium text-right truncate">{jobTitle || 'Not set'}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Organization</span>
              <span className="font-medium text-right truncate">{organization || 'Not set'}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Focus</span>
              <span className="font-medium text-right truncate">{studyFocus || 'Not set'}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Joined</span>
              <span className="font-medium tabular-nums">{formatTimestamp(profile?.createdAt)}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Verification</span>
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 text-xs font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {user?.emailVerified ? 'Google verified' : 'Pending'}
              </span>
            </div>
          </div>

          {bio && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-1">
              <div className="text-xs font-medium text-slate-500">Bio</div>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">{bio}</p>
            </div>
          )}

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              Switch to {theme === 'dark' ? 'light' : 'dark'} mode
            </button>
            <button
              type="button"
              onClick={async () => {
                await signOut();
                navigate('/login');
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign out of Google
            </button>
          </div>
        </div>

        {/* Right Edit Profile & Controls Form */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <h3 className="font-display font-semibold text-base text-slate-900 dark:text-white">
              Edit profile & personal defaults
            </h3>
            <span className="text-xs text-slate-500">Saved securely to your account</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-300">Display name</span>
              <input
                type="text"
                maxLength={120}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your full name"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </label>
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-300">Role or title</span>
              <input
                type="text"
                maxLength={100}
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="e.g. Student, Researcher, Engineer"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </label>
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-300">Organization / Institution</span>
              <input
                type="text"
                maxLength={120}
                value={organization}
                onChange={(e) => setOrganization(e.target.value)}
                placeholder="Company, university, or team"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </label>
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-300">Primary focus</span>
              <input
                type="text"
                maxLength={160}
                value={studyFocus}
                onChange={(e) => setStudyFocus(e.target.value)}
                placeholder="e.g. AI Research, Exam Prep, Legal Review"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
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
              <span className="font-medium text-slate-700 dark:text-slate-300">Default language</span>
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

          <label className="block space-y-1.5 text-sm">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700 dark:text-slate-300">About me / Bio</span>
              <span className="text-xs text-slate-400 tabular-nums">{bio.length}/600</span>
            </div>
            <textarea
              rows={4}
              maxLength={600}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Write a short note about what you work on, study goals, or how you use DocuMind AI..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete my profile
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveProfile()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save profile'}
            </button>
          </div>
        </div>
      </section>

      {/* Personal Workspace Snapshot */}
      <section className="space-y-3">
        <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">My workspace activity</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Documents', value: loadingStats ? '—' : docs.length.toLocaleString(), sub: `${formatBytes(totalBytes)} · ${totalWords.toLocaleString()} words` },
            { label: 'Conversations', value: loadingStats ? '—' : convs.length.toLocaleString(), sub: `${totalTokens.toLocaleString()} est. tokens` },
            { label: 'Study assets', value: loadingStats ? '—' : (notes.length + decks.length + maps.length).toLocaleString(), sub: `${notes.length} notes · ${decks.length} decks · ${maps.length} maps` },
            { label: 'Quizzes', value: loadingStats ? '—' : quizzes.length.toLocaleString(), sub: avgScore !== null ? `${avgScore}% avg score` : 'No graded quizzes yet' },
          ].map((stat) => (
            <div key={stat.label} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-1">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{stat.label}</div>
              <div className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">{stat.value}</div>
              <div className="text-xs text-slate-500 tabular-nums">{stat.sub}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Complete Feature Directory */}
      <section className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              All app features & how to control them
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Complete guide to every module in DocuMind AI with direct quick-open links.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
              {(['All', 'Core', 'Study & AI', 'Team & Control'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFeatureCat(cat)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                    featureCat === cat
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={featureQuery}
                onChange={(e) => setFeatureQuery(e.target.value)}
                placeholder="Search features..."
                className="w-full sm:w-52 pl-9 pr-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredFeatures.map(({ title, route, category, summary, controls, icon: Icon }) => (
            <div
              key={title}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-white">
                    <Icon className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>{title}</span>
                  </div>
                  <span className="text-xs text-slate-400 whitespace-nowrap">{category}</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{summary}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  <span className="font-medium text-slate-700 dark:text-slate-300">How to control:</span> {controls}
                </p>
              </div>
              <Link
                to={route}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline self-start"
              >
                Open {title.split(' ')[0]}
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          ))}
        </div>
      </section>

      {/* Delete confirmation modal */}
      {confirmDeleteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-lg text-slate-900 dark:text-white">Delete profile record?</h3>
              <button type="button" onClick={() => setConfirmDeleteOpen(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              This removes your profile document from Firestore and signs you out. You can export your workspace data first if you want a backup copy. Signing in with Google again will create a fresh profile.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDeleteProfile()}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-medium disabled:opacity-60"
              >
                {deleting ? 'Deleting...' : 'Delete & sign out'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
