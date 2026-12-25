import React, { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  FileText,
  MessageSquare,
  GraduationCap,
  HelpCircle,
  BookOpen,
  Layers,
  GitCompare,
  Mic,
  Network,
  Users,
  BarChart3,
  Bell,
  Settings,
  ShieldCheck,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  Upload,
  User,
  HardDrive,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface NavGroup {
  label: string;
  items: Array<{ to: string; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

const ROUTE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/documents': 'Documents',
  '/google-drive': 'Google Drive',
  '/chat': 'AI Chat',
  '/ai-tutor': 'AI Tutor',
  '/quiz-generator': 'Quiz Generator',
  '/notes': 'Study Notes',
  '/flashcards': 'Flashcards',
  '/comparison': 'Compare Documents',
  '/voice-chat': 'Voice AI',
  '/mindmap': 'Mind Maps',
  '/collaboration': 'Collaboration',
  '/analytics': 'Analytics',
  '/notifications': 'Notifications',
  '/about-me': 'About Me',
  '/settings': 'Settings',
  '/admin': 'Admin Portal',
};

export function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, profile, isAdmin, theme, toggleTheme, signOut } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const basePath = '/' + (location.pathname.split('/')[1] || 'dashboard');
  const pageTitle = ROUTE_TITLES[basePath] || 'Workspace';

  const groups: NavGroup[] = [
    {
      label: 'Workspace',
      items: [
        { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { to: '/documents', label: 'Documents', icon: FileText },
        { to: '/google-drive', label: 'Google Drive', icon: HardDrive },
        { to: '/chat', label: 'AI Chat', icon: MessageSquare },
      ],
    },
    {
      label: 'Study & Intelligence',
      items: [
        { to: '/ai-tutor', label: 'AI Tutor', icon: GraduationCap },
        { to: '/quiz-generator', label: 'Quiz Generator', icon: HelpCircle },
        { to: '/notes', label: 'Study Notes', icon: BookOpen },
        { to: '/flashcards', label: 'Flashcards', icon: Layers },
        { to: '/mindmap', label: 'Mind Maps', icon: Network },
        { to: '/comparison', label: 'Compare', icon: GitCompare },
        { to: '/voice-chat', label: 'Voice AI', icon: Mic },
      ],
    },
    {
      label: 'Team & System',
      items: [
        { to: '/collaboration', label: 'Collaboration', icon: Users },
        { to: '/analytics', label: 'Analytics', icon: BarChart3 },
        { to: '/notifications', label: 'Notifications', icon: Bell },
        { to: '/about-me', label: 'About Me', icon: User },
        { to: '/settings', label: 'Settings', icon: Settings },
        ...(isAdmin ? [{ to: '/admin', label: 'Admin Portal', icon: ShieldCheck }] : []),
      ],
    },
  ];

  const handleSignOut = async () => {
    await signOut();
    navigate('/login');
  };

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
      <div className="flex items-center justify-between px-5 h-16 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <NavLink to="/dashboard" className="font-display font-bold text-lg tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
          DocuMind AI
        </NavLink>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Primary navigation">
        {groups.map((group) => (
          <div key={group.label}>
            <div className="px-3 mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                    }`
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{label}</span>
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-slate-800 shrink-0 space-y-2">
        <div className="flex items-center gap-2.5 px-2 py-1.5">
          {user?.photoURL ? (
            <img
              src={user.photoURL}
              alt={profile?.displayName || 'Account avatar'}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0">
              {(profile?.displayName || user?.email || 'U').slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
              {profile?.displayName || user?.displayName || 'Member'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {user?.email}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleTheme}
            className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/50 dark:hover:text-red-300 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile sidebar drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => setMobileOpen(false)} />
          <div className="relative z-50 w-72 max-w-[85vw] h-full">{SidebarContent}</div>
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-16 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 dark:text-slate-400 hidden sm:inline whitespace-nowrap">DocuMind AI</span>
              <span className="text-slate-300 dark:text-slate-600 hidden sm:inline" aria-hidden="true">/</span>
              <h1 className="font-display font-semibold text-slate-900 dark:text-slate-100 truncate whitespace-nowrap">
                {pageTitle}
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate('/documents?upload=1')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            Upload document
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
