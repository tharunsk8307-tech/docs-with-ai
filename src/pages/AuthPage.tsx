import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  FileText,
  Languages,
  Sparkles,
  ArrowRight,
  Sun,
  Moon,
  Eye,
  EyeOff,
  CheckCircle2,
  ArrowLeft,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export type AuthMode = 'login' | 'register' | 'forgot';

export function AuthPage({ mode }: { mode: AuthMode }) {
  const {
    signInWithGoogle,
    signInWithIdentifier,
    registerWithCredentials,
    sendPasswordReset,
    theme,
    toggleTheme,
  } = useAuth();
  const navigate = useNavigate();

  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  useEffect(() => {
    setError(null);
    setResetSent(false);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
  }, [mode]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'login') {
      if (!identifier.trim() || !password) {
        setError('Please enter your username or email address and password.');
        return;
      }
      setLoading(true);
      try {
        await signInWithIdentifier(identifier, password);
        navigate('/dashboard', { replace: true });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to sign in.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === 'register') {
      const trimmedUser = username.trim();
      const trimmedEmail = email.trim();
      if (!trimmedUser) {
        setError('Please enter a username.');
        return;
      }
      if (!/^[a-zA-Z0-9_-]{3,30}$/.test(trimmedUser)) {
        setError('Username must be 3–30 characters (letters, numbers, hyphens, or underscores).');
        return;
      }
      if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setError('Please enter a valid email address.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }

      setLoading(true);
      try {
        await registerWithCredentials(trimmedUser, trimmedEmail, password);
        navigate('/dashboard', { replace: true });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to create your account.');
      } finally {
        setLoading(false);
      }
      return;
    }

    // Forgot password mode
    if (!identifier.trim()) {
      setError('Please enter your username or email address.');
      return;
    }
    setLoading(true);
    try {
      await sendPasswordReset(identifier);
      setResetSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send reset email.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleAuth = async () => {
    setError(null);
    setGoogleLoading(true);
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
      setGoogleLoading(false);
    }
  };

  const heading =
    mode === 'login'
      ? 'Sign in to your document workspace'
      : mode === 'register'
        ? 'Create your DocuMind AI account'
        : 'Reset your password';

  const subtitle =
    mode === 'login'
      ? 'Enter your username or email address and password to access your documents, chats, and study tools.'
      : mode === 'register'
        ? 'Choose a username, enter your email address, and create a secure password to get started.'
        : 'Enter your username or email address and we will send you a password reset link if an account exists.';

  const inputClass =
    'w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="h-16 px-6 lg:px-10 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-8">
        <Link to="/login" className="font-display font-bold text-lg tracking-tight whitespace-nowrap shrink-0">
          DocuMind AI
        </Link>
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
        <section className="lg:col-span-6 flex items-center justify-center p-6 sm:p-10 lg:p-14">
          <div className="w-full max-w-md space-y-6">
            <div className="space-y-2.5">
              <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                Enterprise Document Intelligence
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
                {heading}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {subtitle}
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            {mode === 'forgot' && resetSent ? (
              <div className="space-y-5 p-5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Check your inbox</h2>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      If an account matches <span className="font-medium">{identifier.trim()}</span>, we sent a password reset link to its registered email address.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    to="/login"
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Back to sign in
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setResetSent(false);
                      setError(null);
                    }}
                    className="text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  >
                    Try another account
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                {mode === 'login' && (
                  <>
                    <div className="space-y-1.5">
                      <label htmlFor="login-identifier" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                        Username or email address
                      </label>
                      <input
                        id="login-identifier"
                        name="identifier"
                        type="text"
                        autoComplete="username"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="Enter username or email"
                        className={inputClass}
                        required
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label htmlFor="login-password" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                          Password
                        </label>
                        <Link
                          to="/forgot-password"
                          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Forgot password?
                        </Link>
                      </div>
                      <div className="relative">
                        <input
                          id="login-password"
                          name="password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter your password"
                          className={`${inputClass} pr-10`}
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {mode === 'register' && (
                  <>
                    <div className="space-y-1.5">
                      <label htmlFor="register-username" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                        Username
                      </label>
                      <input
                        id="register-username"
                        name="username"
                        type="text"
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="Choose a username (e.g. alex_reader)"
                        className={inputClass}
                        required
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="register-email" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                        Email address
                      </label>
                      <input
                        id="register-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className={inputClass}
                        required
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="register-password" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                        Password
                      </label>
                      <div className="relative">
                        <input
                          id="register-password"
                          name="password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="At least 8 characters"
                          className={`${inputClass} pr-10`}
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="register-confirm-password" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                        Confirm password
                      </label>
                      <div className="relative">
                        <input
                          id="register-confirm-password"
                          name="confirmPassword"
                          type={showConfirmPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Re-enter your password"
                          className={`${inputClass} pr-10`}
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword((prev) => !prev)}
                          aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                          className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                        >
                          {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {mode === 'forgot' && (
                  <div className="space-y-1.5">
                    <label htmlFor="forgot-identifier" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                      Username or email address
                    </label>
                    <input
                      id="forgot-identifier"
                      name="identifier"
                      type="text"
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="Enter your username or email"
                      className={inputClass}
                      required
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading || googleLoading}
                  className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium text-sm transition-colors disabled:opacity-60"
                >
                  <span>
                    {loading
                      ? mode === 'login'
                        ? 'Signing in...'
                        : mode === 'register'
                          ? 'Creating account...'
                          : 'Sending reset link...'
                      : mode === 'login'
                        ? 'Enter'
                        : mode === 'register'
                          ? 'Create account'
                          : 'Send reset link'}
                  </span>
                  {!loading && <ArrowRight className="w-4 h-4" />}
                </button>
              </form>
            )}

            {mode !== 'forgot' && (
              <>
                <div className="relative flex items-center">
                  <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                  <span className="px-3 text-xs font-medium text-slate-400 dark:text-slate-500">or</span>
                  <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                </div>

                <button
                  type="button"
                  onClick={handleGoogleAuth}
                  disabled={loading || googleLoading}
                  className="w-full flex items-center justify-center gap-3 px-5 py-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-medium text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-60"
                >
                  <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                  </svg>
                  <span>
                    {googleLoading
                      ? 'Connecting with Google...'
                      : mode === 'login'
                        ? 'Continue with Google'
                        : 'Sign up with Google'}
                  </span>
                </button>
              </>
            )}

            <div className="text-sm text-slate-600 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
              {mode === 'login' && (
                <span>
                  New to DocuMind AI?{' '}
                  <Link to="/register" className="font-medium text-blue-600 dark:text-blue-400 hover:underline">
                    Create an account
                  </Link>
                </span>
              )}
              {mode === 'register' && (
                <span>
                  Already have an account?{' '}
                  <Link to="/login" className="font-medium text-blue-600 dark:text-blue-400 hover:underline">
                    Sign in
                  </Link>
                </span>
              )}
              {mode === 'forgot' && (
                <div className="flex items-center justify-between w-full">
                  <Link to="/login" className="inline-flex items-center gap-1.5 font-medium text-blue-600 dark:text-blue-400 hover:underline">
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to sign in
                  </Link>
                  <Link to="/register" className="font-medium text-slate-600 dark:text-slate-300 hover:underline">
                    Create account
                  </Link>
                </div>
              )}
            </div>

            <div id="capabilities" className="pt-5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-4 text-sm">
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
          </div>
        </section>

        {/* Right Editorial Image Column */}
        <section className="hidden lg:block lg:col-span-6 relative bg-slate-200 dark:bg-slate-900 overflow-hidden">
          <img
            src="/src/assets/images/documind_login_editorial_1797697190087.jpg"
            alt="Minimalist architectural study desk with layered translucent sheets and obsidian glass monolith"
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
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
