import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ShieldCheck, FileText, Languages, Sparkles, ArrowRight, Sun, Moon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { signInWithGoogle, theme, toggleTheme } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const handleGoogleAuth = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle();
      navigate('/dashboard', { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (msg.includes('popup-closed-by-user')) {
        setError('Sign-in popup was closed before completing. Please try again.');
      } else if (msg.includes('popup-blocked')) {
        setError('Browser blocked the sign-in popup. Allow popups for this site and retry.');
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="h-16 px-6 lg:px-10 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-8">
        <span className="font-display font-bold text-lg tracking-tight whitespace-nowrap shrink-0">
          DocuMind AI
        </span>
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
          <a href="#capabilities" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">Capabilities</a>
          <a href="#security" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">Security</a>
          <Link
            to={mode === 'login' ? '/register' : '/login'}
            className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
          >
            {mode === 'login' ? 'Create account' : 'Sign in'}
          </Link>
        </nav>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle color theme"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </header>

      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Left Auth Column */}
        <section className="lg:col-span-6 flex items-center justify-center p-6 sm:p-10 lg:p-16">
          <div className="w-full max-w-md space-y-8">
            <div className="space-y-3">
              <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                Enterprise Document Intelligence
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
                {mode === 'login'
                  ? 'Sign in to your document workspace'
                  : 'Create your DocuMind AI account'}
              </h1>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
                Upload PDFs, Word files, spreadsheets, or scanned images. Ask grounded questions with page citations, extract Tamil and English OCR text, and build study guides automatically.
              </p>
            </div>

            {error && (
              <div role="alert" className="p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <div className="space-y-4">
              <button
                type="button"
                onClick={handleGoogleAuth}
                disabled={loading}
                className="w-full flex items-center justify-center gap-3 px-5 py-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-medium text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-60 shadow-xs"
              >
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                </svg>
                <span>{loading ? 'Connecting with Google...' : mode === 'login' ? 'Continue with Google' : 'Sign up with Google'}</span>
                {!loading && <ArrowRight className="w-4 h-4 text-slate-400" />}
              </button>

              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Authentication uses verified Google OAuth through Firebase Authentication. Signing in automatically provisions your isolated private workspace and Firestore records.
              </p>
            </div>

            <div id="capabilities" className="pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-4 text-sm">
              <div className="space-y-1">
                <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                  <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  Hybrid RAG
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Page-level citations across single or multiple files.</p>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                  <Languages className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  Tamil & English OCR
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Multilingual extraction, translation, and summaries.</p>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                  <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  Study Suite
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">AI tutor, quizzes, flashcards, notes, and mind maps.</p>
              </div>
              <div id="security" className="space-y-1">
                <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                  <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  Isolated Storage
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Strict per-user Firestore access rules and audit logs.</p>
              </div>
            </div>

            <div className="text-sm text-slate-600 dark:text-slate-400">
              {mode === 'login' ? (
                <>
                  New to DocuMind AI?{' '}
                  <Link to="/register" className="font-medium text-blue-600 dark:text-blue-400 hover:underline">
                    Create an account
                  </Link>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <Link to="/login" className="font-medium text-blue-600 dark:text-blue-400 hover:underline">
                    Sign in
                  </Link>
                </>
              )}
            </div>
          </div>
        </section>

        {/* Right Editorial Image Column */}
        <section className="hidden lg:block lg:col-span-6 relative bg-slate-200 dark:bg-slate-900 overflow-hidden">
          <img
            src="/src/assets/images/documind_login_editorial_1797697190087.jpg"
            alt="Minimalist architectural study desk with layered translucent sheets and obsidian glass monolith"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/20 to-transparent flex flex-col justify-end p-12 text-white">
            <p className="text-xs font-medium text-slate-300 mb-2">Built for researchers, educators, and teams</p>
            <h2 className="font-display text-2xl font-semibold max-w-md leading-snug">
              Every answer grounded in your source documents, complete with verifiable page references.
            </h2>
          </div>
        </section>
      </main>
    </div>
  );
}
