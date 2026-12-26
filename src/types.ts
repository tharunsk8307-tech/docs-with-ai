export type UserRole = 'user' | 'student' | 'teacher' | 'admin';
export type UserPlan = 'free' | 'pro' | 'business' | 'enterprise';
export type PreferredLanguage = 'en' | 'ta' | 'bilingual';
export type ThemeMode = 'light' | 'dark';

export interface UserProfile {
  uid: string;
  email: string;
  username?: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  plan: UserPlan;
  preferredLanguage: PreferredLanguage;
  preferredModel: string;
  theme: ThemeMode;
  bio?: string;
  organization?: string;
  jobTitle?: string;
  studyFocus?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DocumentRecord {
  id: string;
  ownerId: string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  pageCount: number;
  folder: string;
  tags: string[];
  language: 'en' | 'ta' | 'bilingual' | 'other';
  isFavorite: boolean;
  isArchived: boolean;
  isTrashed: boolean;
  status: 'processing' | 'ready' | 'error';
  summary: string;
  extractedText: string;
  wordCount: number;
  sharedWithEmails: string[];
  version: number;
  checksum: string;
  ocrApplied: boolean;
  classification: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DocumentChunk {
  id: string;
  documentId: string;
  ownerId: string;
  pageNumber: number;
  chunkIndex: number;
  content: string;
  tokenEstimate: number;
  createdAt?: unknown;
}

export interface DocumentComment {
  id: string;
  documentId: string;
  ownerId: string;
  authorId: string;
  authorName: string;
  pageNumber: number;
  content: string;
  resolved: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Citation {
  documentId: string;
  documentTitle: string;
  pageNumber: number;
  excerpt: string;
  score: number;
}

export interface Conversation {
  id: string;
  ownerId: string;
  title: string;
  documentIds: string[];
  documentTitles: string[];
  mode: 'single' | 'multi' | 'workspace' | 'tutor' | 'voice';
  model: string;
  language: PreferredLanguage;
  messageCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  ownerId: string;
  role: 'user' | 'assistant';
  content: string;
  model: string;
  tokensUsed: number;
  citations: Citation[];
  feedback: 'up' | 'down' | 'none';
  createdAt?: unknown;
}

export interface StudyNote {
  id: string;
  ownerId: string;
  documentId: string;
  documentTitle: string;
  title: string;
  content: string;
  category: 'summary' | 'notes' | 'outline' | 'definitions' | 'exam_prep';
  tags: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QuizQuestion {
  id: string;
  type: 'mcq' | 'true_false' | 'fill_blank' | 'short_answer';
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  userAnswer?: string;
  isCorrect?: boolean;
}

export interface QuizRecord {
  id: string;
  ownerId: string;
  documentId: string;
  documentTitle: string;
  title: string;
  difficulty: 'easy' | 'medium' | 'hard';
  questionCount: number;
  questions: QuizQuestion[];
  score: number;
  completed: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FlashcardItem {
  id: string;
  front: string;
  back: string;
  hint: string;
  category: string;
  confidence: number; // 0 = new, 1 = learning, 2 = review, 3 = mastered
  nextReviewDate: string;
}

export interface FlashcardDeck {
  id: string;
  ownerId: string;
  documentId: string;
  documentTitle: string;
  title: string;
  cards: FlashcardItem[];
  masteredCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MindMapNode {
  id: string;
  label: string;
  type: 'root' | 'concept' | 'person' | 'org' | 'date' | 'metric';
  description: string;
  level: number;
}

export interface MindMapEdge {
  id: string;
  source: string;
  target: string;
  label: string;
}

export interface TimelineEvent {
  date: string;
  title: string;
  description: string;
}

export interface MindMapRecord {
  id: string;
  ownerId: string;
  documentId: string;
  documentTitle: string;
  title: string;
  nodes: MindMapNode[];
  edges: MindMapEdge[];
  timeline: TimelineEvent[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ComparisonDiffItem {
  section: string;
  type: 'added' | 'removed' | 'changed';
  docAText: string;
  docBText: string;
  impact: string;
}

export interface ComparisonRecord {
  id: string;
  ownerId: string;
  docAId: string;
  docATitle: string;
  docBId: string;
  docBTitle: string;
  similarityScore: number;
  summary: string;
  differences: ComparisonDiffItem[];
  createdAt?: unknown;
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 'upload' | 'processing' | 'share' | 'quiz' | 'system' | 'comment';
  isRead: boolean;
  link: string;
  createdAt?: unknown;
}

export interface InvitationItem {
  id: string;
  inviterId: string;
  inviterName: string;
  inviteeEmail: string;
  role: 'viewer' | 'editor' | 'admin';
  workspaceName: string;
  status: 'pending' | 'accepted' | 'revoked';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  userId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  details: string;
  createdAt?: unknown;
}

export interface UsageRecord {
  id: string;
  userId: string;
  feature: 'chat' | 'summary' | 'quiz' | 'tutor' | 'flashcards' | 'mindmap' | 'ocr' | 'compare' | 'voice' | 'rag';
  model: string;
  tokensEstimated: number;
  latencyMs: number;
  createdAt?: unknown;
}

export interface Announcement {
  id: string;
  authorId: string;
  title: string;
  message: string;
  severity: 'info' | 'warning';
  active: boolean;
  createdAt?: unknown;
}

export interface ModelOption {
  id: string;
  label: string;
  provider: 'gemini' | 'ollama';
  description: string;
}

export const AVAILABLE_MODELS: ModelOption[] = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini Flash Lite (Default)', provider: 'gemini', description: 'Fast, high-quota default for chat, tutor, summaries, quizzes & OCR' },
  { id: 'gemini-helium', label: 'Gemini Helium', provider: 'gemini', description: 'Deeper reasoning (limited free-tier requests per day)' },
  { id: 'ollama-llama3', label: 'Llama 3 (Ollama Local)', provider: 'ollama', description: 'Uses local Ollama if configured, else Gemini Flash Lite fallback' },
  { id: 'ollama-qwen2', label: 'Qwen 2.5 (Ollama Local)', provider: 'ollama', description: 'Local multilingual model with automatic Gemini fallback' },
];
