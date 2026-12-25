import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './components/Toast';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppLayout } from './components/AppLayout';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { DocumentsPage } from './pages/DocumentsPage';
import { DocumentDetailPage } from './pages/DocumentDetailPage';
import { GoogleDrivePage } from './pages/GoogleDrivePage';
import { ChatPage } from './pages/ChatPage';
import { AiTutorPage } from './pages/AiTutorPage';
import { QuizPage } from './pages/QuizPage';
import { NotesPage } from './pages/NotesPage';
import { FlashcardsPage } from './pages/FlashcardsPage';
import { ComparisonPage } from './pages/ComparisonPage';
import { VoiceChatPage } from './pages/VoiceChatPage';
import { MindMapPage } from './pages/MindMapPage';
import { CollaborationPage } from './pages/CollaborationPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { AboutMePage } from './pages/AboutMePage';
import { SettingsPage } from './pages/SettingsPage';
import { AdminPage } from './pages/AdminPage';

function LoadingScreen() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center gap-3 text-slate-600 dark:text-slate-300">
      <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
      <span className="text-sm font-medium">Loading DocuMind AI...</span>
    </div>
  );
}

function Protected({ children }: { children: React.ReactNode }) {
  const { user, authReady } = useAuth();
  if (!authReady) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  return <AppLayout>{children}</AppLayout>;
}

function PublicOnly({ children }: { children: React.ReactNode }) {
  const { user, authReady } = useAuth();
  if (!authReady) return <LoadingScreen />;
  if (user) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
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
