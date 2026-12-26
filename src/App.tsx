import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './components/Toast';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppLayout } from './components/AppLayout';
import { AuthScreenSkeleton, RouteSkeleton } from './components/Skeletons';

const AuthPage = lazy(() => import('./pages/AuthPage').then((m) => ({ default: m.AuthPage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const DocumentsPage = lazy(() => import('./pages/DocumentsPage').then((m) => ({ default: m.DocumentsPage })));
const DocumentDetailPage = lazy(() => import('./pages/DocumentDetailPage').then((m) => ({ default: m.DocumentDetailPage })));
const GoogleDrivePage = lazy(() => import('./pages/GoogleDrivePage').then((m) => ({ default: m.GoogleDrivePage })));
const ChatPage = lazy(() => import('./pages/ChatPage').then((m) => ({ default: m.ChatPage })));
const AiTutorPage = lazy(() => import('./pages/AiTutorPage').then((m) => ({ default: m.AiTutorPage })));
const QuizPage = lazy(() => import('./pages/QuizPage').then((m) => ({ default: m.QuizPage })));
const NotesPage = lazy(() => import('./pages/NotesPage').then((m) => ({ default: m.NotesPage })));
const FlashcardsPage = lazy(() => import('./pages/FlashcardsPage').then((m) => ({ default: m.FlashcardsPage })));
const ComparisonPage = lazy(() => import('./pages/ComparisonPage').then((m) => ({ default: m.ComparisonPage })));
const VoiceChatPage = lazy(() => import('./pages/VoiceChatPage').then((m) => ({ default: m.VoiceChatPage })));
const MindMapPage = lazy(() => import('./pages/MindMapPage').then((m) => ({ default: m.MindMapPage })));
const CollaborationPage = lazy(() => import('./pages/CollaborationPage').then((m) => ({ default: m.CollaborationPage })));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const AboutMePage = lazy(() => import('./pages/AboutMePage').then((m) => ({ default: m.AboutMePage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));

function Protected({ children }: { children: React.ReactNode }) {
  const { user, authReady } = useAuth();
  if (!authReady) return <AuthScreenSkeleton />;
  if (!user) return <Navigate to="/login" replace />;
  return (
    <AppLayout>
      <Suspense fallback={<RouteSkeleton />}>{children}</Suspense>
    </AppLayout>
  );
}

function PublicOnly({ children }: { children: React.ReactNode }) {
  const { user, authReady } = useAuth();
  if (!authReady) return <AuthScreenSkeleton />;
  if (user) return <Navigate to="/dashboard" replace />;
  return <Suspense fallback={<AuthScreenSkeleton />}>{children}</Suspense>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<PublicOnly><AuthPage mode="login" /></PublicOnly>} />
      <Route path="/register" element={<PublicOnly><AuthPage mode="register" /></PublicOnly>} />
      <Route path="/forgot-password" element={<PublicOnly><AuthPage mode="forgot" /></PublicOnly>} />
      <Route path="/forget-password" element={<Navigate to="/forgot-password" replace />} />

      <Route path="/dashboard" element={<Protected><DashboardPage /></Protected>} />
      <Route path="/documents" element={<Protected><DocumentsPage /></Protected>} />
      <Route path="/documents/:id" element={<Protected><DocumentDetailPage /></Protected>} />
      <Route path="/google-drive" element={<Protected><GoogleDrivePage /></Protected>} />
      <Route path="/chat" element={<Protected><ChatPage /></Protected>} />
      <Route path="/chat/:id" element={<Protected><ChatPage /></Protected>} />
      <Route path="/ai-tutor" element={<Protected><AiTutorPage /></Protected>} />
      <Route path="/quiz-generator" element={<Protected><QuizPage /></Protected>} />
      <Route path="/comparison" element={<Protected><ComparisonPage /></Protected>} />
      <Route path="/voice-chat" element={<Protected><VoiceChatPage /></Protected>} />
      <Route path="/notes" element={<Protected><NotesPage /></Protected>} />
      <Route path="/flashcards" element={<Protected><FlashcardsPage /></Protected>} />
      <Route path="/mindmap" element={<Protected><MindMapPage /></Protected>} />
      <Route path="/collaboration" element={<Protected><CollaborationPage /></Protected>} />
      <Route path="/analytics" element={<Protected><AnalyticsPage /></Protected>} />
      <Route path="/notifications" element={<Protected><NotificationsPage /></Protected>} />
      <Route path="/about-me" element={<Protected><AboutMePage /></Protected>} />
      <Route path="/settings" element={<Protected><SettingsPage /></Protected>} />
      <Route path="/admin" element={<Protected><AdminPage /></Protected>} />

      <Route path="/" element={<Navigate to="/dashboard" replace />} />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ToastProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
