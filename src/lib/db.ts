import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type {
  Announcement,
  AuditLog,
  ChatMessage,
  Citation,
  ComparisonRecord,
  Conversation,
  DocumentChunk,
  DocumentComment,
  DocumentRecord,
  FlashcardDeck,
  InvitationItem,
  MindMapRecord,
  NotificationItem,
  QuizRecord,
  StudyNote,
  UsageRecord,
} from '../types';

export function makeId(prefix = 'id'): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${rand}`;
}

function clampStr(val: string | undefined, max: number): string {
  return (val || '').slice(0, max);
}

function requireUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  return uid;
}

const READ_CACHE_TTL_MS = 30_000;
const readCache = new Map<string, { value: unknown; expiresAt: number }>();
const inFlightReads = new Map<string, Promise<unknown>>();
let cachedCacheUid = '';
let docOrderByIndexUnavailable = false;

function ensureCacheOwner(uid: string): void {
  if (cachedCacheUid !== uid) {
    readCache.clear();
    inFlightReads.clear();
    cachedCacheUid = uid;
  }
}

export function clearDbCache(): void {
  readCache.clear();
  inFlightReads.clear();
  cachedCacheUid = '';
}

function invalidateDbCache(...prefixes: string[]): void {
  for (const key of Array.from(readCache.keys())) {
    if (prefixes.some((p) => key.startsWith(p))) {
      readCache.delete(key);
    }
  }
}

async function cachedRead<T>(key: string, fetcher: () => Promise<T>, ttlMs = READ_CACHE_TTL_MS): Promise<T> {
  const uid = auth.currentUser?.uid || '';
  if (uid) ensureCacheOwner(uid);
  const fullKey = `${uid}:${key}`;
  const now = Date.now();
  const hit = readCache.get(fullKey);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }
  const existingFlight = inFlightReads.get(fullKey);
  if (existingFlight) {
    return existingFlight as Promise<T>;
  }
  const promise = fetcher()
    .then((result) => {
      readCache.set(fullKey, { value: result, expiresAt: Date.now() + ttlMs });
      return result;
    })
    .finally(() => {
      inFlightReads.delete(fullKey);
    });
  inFlightReads.set(fullKey, promise);
  return promise;
}

export async function logAudit(
  action: string,
  resourceType: string,
  resourceId: string,
  details: string
): Promise<void> {
  const userId = auth.currentUser?.uid;
  if (!userId) return;
  const id = makeId('log');
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      id,
      userId,
      action: clampStr(action, 100),
      resourceType: clampStr(resourceType, 64),
      resourceId: clampStr(resourceId, 128),
      details: clampStr(details, 1000),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit telemetry
  }
}

export async function logUsage(
  feature: UsageRecord['feature'],
  model: string,
  tokensEstimated: number,
  latencyMs: number
): Promise<void> {
  const userId = auth.currentUser?.uid;
  if (!userId) return;
  const id = makeId('use');
  try {
    await setDoc(doc(db, 'usageRecords', id), {
      id,
      userId,
      feature,
      model: clampStr(model, 64),
      tokensEstimated: Math.min(500000, Math.max(0, Math.round(tokensEstimated || 0))),
      latencyMs: Math.min(300000, Math.max(0, Math.round(latencyMs || 0))),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking usage telemetry
  }
}

export async function createNotification(
  title: string,
  message: string,
  type: NotificationItem['type'],
  link = '/dashboard'
): Promise<void> {
  const userId = auth.currentUser?.uid;
  if (!userId) return;
  const id = makeId('ntf');
  try {
    await setDoc(doc(db, 'notifications', id), {
      id,
      userId,
      title: clampStr(title, 160),
      message: clampStr(message, 600),
      type,
      isRead: false,
      link: clampStr(link, 240),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking notification creation
  }
}

// ---------- Documents ----------
export interface DocumentPageResult {
  docs: DocumentRecord[];
  lastCursor: QueryDocumentSnapshot | null;
  hasMore: boolean;
}

async function fetchOwnedDocuments(uid: string, pageSize: number, cursor: QueryDocumentSnapshot | null = null): Promise<{ docs: DocumentRecord[]; lastCursor: QueryDocumentSnapshot | null; hasMore: boolean }> {
  if (!docOrderByIndexUnavailable) {
    try {
      const ownedQ = cursor
        ? query(collection(db, 'documents'), where('ownerId', '==', uid), orderBy('updatedAt', 'desc'), startAfter(cursor), limit(pageSize))
        : query(collection(db, 'documents'), where('ownerId', '==', uid), orderBy('updatedAt', 'desc'), limit(pageSize));
      const snap = await getDocs(ownedQ);
      return {
        docs: snap.docs.map((d) => d.data() as DocumentRecord),
        lastCursor: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
        hasMore: snap.docs.length === pageSize,
      };
    } catch {
      docOrderByIndexUnavailable = true;
    }
  }

  const simpleQ = cursor
    ? query(collection(db, 'documents'), where('ownerId', '==', uid), startAfter(cursor), limit(pageSize))
    : query(collection(db, 'documents'), where('ownerId', '==', uid), limit(pageSize));
  const snap = await getDocs(simpleQ);
  return {
    docs: snap.docs.map((d) => d.data() as DocumentRecord),
    lastCursor: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
    hasMore: snap.docs.length === pageSize,
  };
}

export async function listUserDocumentsPage(
  pageSize = 25,
  cursor: QueryDocumentSnapshot | null = null,
  includeShared = true
): Promise<DocumentPageResult> {
  const uid = requireUid();
  const email = auth.currentUser?.email || '';
  const shouldFetchShared = !cursor && includeShared && Boolean(email) && Boolean(auth.currentUser?.emailVerified);

  try {
    const [ownedPage, sharedDocs] = await Promise.all([
      fetchOwnedDocuments(uid, pageSize, cursor),
      shouldFetchShared
        ? getDocs(query(collection(db, 'documents'), where('sharedWithEmails', 'array-contains', email), limit(25)))
            .then((s) => s.docs.map((d) => d.data() as DocumentRecord))
            .catch(() => [] as DocumentRecord[])
        : Promise.resolve([] as DocumentRecord[]),
    ]);
    const results = new Map<string, DocumentRecord>();
    ownedPage.docs.forEach((d) => results.set(d.id, d));
    sharedDocs.forEach((d) => results.set(d.id, d));
    return {
      docs: Array.from(results.values()),
      lastCursor: ownedPage.lastCursor,
      hasMore: ownedPage.hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'documents');
  }
}

export async function listUserDocuments(includeShared = true, maxOwned = 40): Promise<DocumentRecord[]> {
  const uid = requireUid();
  return cachedRead(`${uid}:docs:${includeShared ? '1' : '0'}:${maxOwned}`, async () => {
    const page = await listUserDocumentsPage(maxOwned, null, includeShared);
    return page.docs;
  });
}

export async function getDocumentById(docId: string): Promise<DocumentRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'documents', docId));
    return snap.exists() ? (snap.data() as DocumentRecord) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `documents/${docId}`);
  }
}

export async function saveDocumentWithChunks(
  record: Omit<DocumentRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  chunks: Array<{ pageNumber: number; chunkIndex: number; content: string; tokenEstimate: number }>
): Promise<DocumentRecord> {
  const uid = requireUid();
  const id = makeId('doc');
  const payload = {
    id,
    ownerId: uid,
    title: clampStr(record.title || record.fileName, 240),
    fileName: clampStr(record.fileName, 260),
    mimeType: clampStr(record.mimeType, 120),
    sizeBytes: Math.max(0, Math.round(record.sizeBytes)),
    pageCount: Math.max(1, Math.round(record.pageCount)),
    folder: clampStr(record.folder || 'General', 100),
    tags: (record.tags || []).slice(0, 10).map((t) => clampStr(t, 40)),
    language: record.language || 'en',
    isFavorite: Boolean(record.isFavorite),
    isArchived: Boolean(record.isArchived),
    isTrashed: Boolean(record.isTrashed),
    status: record.status || 'ready',
    summary: clampStr(record.summary, 11500),
    extractedText: clampStr(record.extractedText, 145000),
    wordCount: Math.max(0, Math.round(record.wordCount)),
    sharedWithEmails: (record.sharedWithEmails || []).slice(0, 20),
    version: Math.max(1, Math.round(record.version || 1)),
    checksum: clampStr(record.checksum, 128),
    ocrApplied: Boolean(record.ocrApplied),
    classification: clampStr(record.classification || 'General', 80),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'documents', id), payload);
    const batch = writeBatch(db);
    chunks.slice(0, 30).forEach((ch, idx) => {
      const chId = makeId(`c${idx}`);
      batch.set(doc(db, 'documents', id, 'chunks', chId), {
        id: chId,
        documentId: id,
        ownerId: uid,
        pageNumber: Math.max(1, Math.round(ch.pageNumber)),
        chunkIndex: Math.max(0, Math.round(ch.chunkIndex)),
        content: clampStr(ch.content, 4800),
        tokenEstimate: Math.max(0, Math.round(ch.tokenEstimate)),
        createdAt: serverTimestamp(),
      });
    });
    if (chunks.length > 0) await batch.commit();
    invalidateDbCache(`${uid}:docs:`);
    await logAudit('document.upload', 'document', id, `Uploaded ${payload.fileName}`);
    await createNotification('Document Ready', `${payload.title} processed (${payload.wordCount} words).`, 'upload', `/documents/${id}`);
    return payload as unknown as DocumentRecord;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `documents/${id}`);
  }
}

export async function updateDocumentFields(
  docId: string,
  updates: Partial<Pick<DocumentRecord, 'title' | 'folder' | 'tags' | 'language' | 'isFavorite' | 'isArchived' | 'isTrashed' | 'status' | 'summary' | 'extractedText' | 'wordCount' | 'pageCount' | 'sharedWithEmails' | 'version' | 'ocrApplied' | 'classification'>>
): Promise<void> {
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.title !== undefined) clean.title = clampStr(updates.title, 240);
    if (updates.folder !== undefined) clean.folder = clampStr(updates.folder, 100);
    if (updates.tags !== undefined) clean.tags = updates.tags.slice(0, 10);
    if (updates.language !== undefined) clean.language = updates.language;
    if (updates.isFavorite !== undefined) clean.isFavorite = Boolean(updates.isFavorite);
    if (updates.isArchived !== undefined) clean.isArchived = Boolean(updates.isArchived);
    if (updates.isTrashed !== undefined) clean.isTrashed = Boolean(updates.isTrashed);
    if (updates.status !== undefined) clean.status = updates.status;
    if (updates.summary !== undefined) clean.summary = clampStr(updates.summary, 11500);
    if (updates.extractedText !== undefined) clean.extractedText = clampStr(updates.extractedText, 145000);
    if (updates.wordCount !== undefined) clean.wordCount = Math.max(0, Math.round(updates.wordCount));
    if (updates.pageCount !== undefined) clean.pageCount = Math.max(1, Math.round(updates.pageCount));
    if (updates.sharedWithEmails !== undefined) clean.sharedWithEmails = updates.sharedWithEmails.slice(0, 20);
    if (updates.version !== undefined) clean.version = Math.max(1, Math.round(updates.version));
    if (updates.ocrApplied !== undefined) clean.ocrApplied = Boolean(updates.ocrApplied);
    if (updates.classification !== undefined) clean.classification = clampStr(updates.classification, 80);
    await updateDoc(doc(db, 'documents', docId), clean);
    invalidateDbCache(`${auth.currentUser?.uid || ''}:docs:`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `documents/${docId}`);
  }
}

export async function deleteDocumentPermanently(docId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'documents', docId));
    invalidateDbCache(`${auth.currentUser?.uid || ''}:docs:`);
    await logAudit('document.delete', 'document', docId, 'Permanently deleted document');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `documents/${docId}`);
  }
}

export async function listDocumentChunks(docId: string): Promise<DocumentChunk[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  try {
    const q = query(collection(db, 'documents', docId, 'chunks'), where('ownerId', '==', uid), limit(60));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as DocumentChunk).sort((a, b) => a.chunkIndex - b.chunkIndex);
  } catch {
    return [];
  }
}

export async function listDocumentComments(docId: string): Promise<DocumentComment[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  try {
    const q = query(collection(db, 'documents', docId, 'comments'), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as DocumentComment);
  } catch {
    return [];
  }
}

export async function addDocumentComment(
  docRecord: DocumentRecord,
  pageNumber: number,
  content: string
): Promise<DocumentComment> {
  const uid = requireUid();
  const id = makeId('cmt');
  const payload = {
    id,
    documentId: docRecord.id,
    ownerId: docRecord.ownerId,
    authorId: uid,
    authorName: clampStr(auth.currentUser?.displayName || auth.currentUser?.email || 'Member', 120),
    pageNumber: Math.max(1, Math.round(pageNumber)),
    content: clampStr(content.trim(), 2000),
    resolved: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'documents', docRecord.id, 'comments', id), payload);
    return payload as unknown as DocumentComment;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `documents/${docRecord.id}/comments/${id}`);
  }
}

export async function toggleCommentResolved(docId: string, commentId: string, resolved: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'documents', docId, 'comments', commentId), {
      resolved,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `documents/${docId}/comments/${commentId}`);
  }
}

// ---------- Conversations & Messages ----------
export async function listConversations(maxItems = 30): Promise<Conversation[]> {
  const uid = requireUid();
  return cachedRead(`${uid}:convs:${maxItems}`, async () => {
    try {
      const q = query(collection(db, 'conversations'), where('ownerId', '==', uid), limit(maxItems));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as Conversation);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'conversations');
    }
  });
}

export async function createConversation(
  title: string,
  documentIds: string[],
  documentTitles: string[],
  mode: Conversation['mode'],
  model: string,
  language: Conversation['language']
): Promise<Conversation> {
  const uid = requireUid();
  const id = makeId('cnv');
  const payload = {
    id,
    ownerId: uid,
    title: clampStr(title || 'New Conversation', 200),
    documentIds: documentIds.slice(0, 20),
    documentTitles: documentTitles.slice(0, 20).map((t) => clampStr(t, 120)),
    mode,
    model: clampStr(model, 64),
    language,
    messageCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'conversations', id), payload);
    invalidateDbCache(`${uid}:convs:`);
    return payload as unknown as Conversation;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `conversations/${id}`);
  }
}

export async function listMessages(convId: string): Promise<ChatMessage[]> {
  const uid = requireUid();
  try {
    const q = query(
      collection(db, 'conversations', convId, 'messages'),
      where('ownerId', '==', uid),
      limit(120)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as ChatMessage)
      .sort((a, b) => {
        const at = (a.createdAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
        const bt = (b.createdAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
        return at - bt;
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `conversations/${convId}/messages`);
  }
}

export async function addChatMessage(
  convId: string,
  role: 'user' | 'assistant',
  content: string,
  model: string,
  tokensUsed: number,
  citations: Citation[],
  nextMessageCount: number
): Promise<ChatMessage> {
  const uid = requireUid();
  const id = makeId('msg');
  const payload = {
    id,
    conversationId: convId,
    ownerId: uid,
    role,
    content: clampStr(content, 24000),
    model: clampStr(model, 64),
    tokensUsed: Math.max(0, Math.round(tokensUsed || 0)),
    citations: (citations || []).slice(0, 12),
    feedback: 'none' as const,
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'conversations', convId, 'messages', id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `conversations/${convId}/messages/${id}`);
  }
  try {
    await updateDoc(doc(db, 'conversations', convId), {
      messageCount: Math.max(0, Math.round(nextMessageCount)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `conversations/${convId}`);
  }
  return payload as unknown as ChatMessage;
}

export async function updateMessageFeedback(convId: string, msgId: string, feedback: 'up' | 'down' | 'none'): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', convId, 'messages', msgId), { feedback });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `conversations/${convId}/messages/${msgId}`);
  }
}

export async function deleteConversation(convId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'conversations', convId));
    invalidateDbCache(`${auth.currentUser?.uid || ''}:convs:`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `conversations/${convId}`);
  }
}

// ---------- Generic Owned Collection Helpers ----------
export async function listOwned<T>(colName: string, maxItems = 30): Promise<T[]> {
  const uid = requireUid();
  return cachedRead(`${uid}:col:${colName}:${maxItems}`, async () => {
    try {
      const q = query(collection(db, colName), where('ownerId', '==', uid), limit(maxItems));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as T);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, colName);
    }
  });
}

export async function saveNote(input: Omit<StudyNote, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<StudyNote> {
  const uid = requireUid();
  const id = makeId('note');
  const payload = {
    id,
    ownerId: uid,
    documentId: clampStr(input.documentId || 'general', 128),
    documentTitle: clampStr(input.documentTitle || 'General', 240),
    title: clampStr(input.title, 220),
    content: clampStr(input.content, 29000),
    category: input.category,
    tags: (input.tags || []).slice(0, 10),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'notes', id), payload);
    return payload as unknown as StudyNote;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `notes/${id}`);
  }
}

export async function updateNote(noteId: string, updates: Partial<Pick<StudyNote, 'title' | 'content' | 'category' | 'tags'>>): Promise<void> {
  try {
    await updateDoc(doc(db, 'notes', noteId), { ...updates, updatedAt: serverTimestamp() });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notes/${noteId}`);
  }
}

export async function removeOwned(colName: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, colName, id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${colName}/${id}`);
  }
}

export async function saveQuiz(input: Omit<QuizRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<QuizRecord> {
  const uid = requireUid();
  const id = makeId('quiz');
  const payload = {
    id,
    ownerId: uid,
    documentId: clampStr(input.documentId, 128),
    documentTitle: clampStr(input.documentTitle, 240),
    title: clampStr(input.title, 220),
    difficulty: input.difficulty,
    questionCount: Math.max(1, Math.min(30, Math.round(input.questionCount))),
    questions: input.questions.slice(0, 30),
    score: Math.min(100, Math.max(0, Number(input.score || 0))),
    completed: Boolean(input.completed),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'quizzes', id), payload);
    return payload as unknown as QuizRecord;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `quizzes/${id}`);
  }
}

export async function submitQuizAttempt(quizId: string, questions: QuizRecord['questions'], score: number): Promise<void> {
  try {
    await updateDoc(doc(db, 'quizzes', quizId), {
      questions: questions.slice(0, 30),
      score: Math.min(100, Math.max(0, Number(score))),
      completed: true,
      updatedAt: serverTimestamp(),
    });
    await createNotification('Quiz Completed', `You scored ${Math.round(score)}% on your quiz.`, 'quiz', '/quiz-generator');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `quizzes/${quizId}`);
  }
}

export async function saveFlashcardDeck(input: Omit<FlashcardDeck, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<FlashcardDeck> {
  const uid = requireUid();
  const id = makeId('deck');
  const payload = {
    id,
    ownerId: uid,
    documentId: clampStr(input.documentId, 128),
    documentTitle: clampStr(input.documentTitle, 240),
    title: clampStr(input.title, 220),
    cards: input.cards.slice(0, 50),
    masteredCount: Math.max(0, Math.round(input.masteredCount || 0)),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'flashcards', id), payload);
    return payload as unknown as FlashcardDeck;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `flashcards/${id}`);
  }
}

export async function updateFlashcardDeck(deckId: string, cards: FlashcardDeck['cards']): Promise<void> {
  const masteredCount = cards.filter((c) => c.confidence >= 3).length;
  try {
    await updateDoc(doc(db, 'flashcards', deckId), {
      cards: cards.slice(0, 50),
      masteredCount,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `flashcards/${deckId}`);
  }
}

export async function saveMindMap(input: Omit<MindMapRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<MindMapRecord> {
  const uid = requireUid();
  const id = makeId('map');
  const payload = {
    id,
    ownerId: uid,
    documentId: clampStr(input.documentId, 128),
    documentTitle: clampStr(input.documentTitle, 240),
    title: clampStr(input.title, 220),
    nodes: input.nodes.slice(0, 60),
    edges: input.edges.slice(0, 100),
    timeline: input.timeline.slice(0, 30),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'mindmaps', id), payload);
    return payload as unknown as MindMapRecord;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `mindmaps/${id}`);
  }
}

export async function saveComparison(input: Omit<ComparisonRecord, 'id' | 'ownerId' | 'createdAt'>): Promise<ComparisonRecord> {
  const uid = requireUid();
  const id = makeId('cmp');
  const payload = {
    id,
    ownerId: uid,
    docAId: clampStr(input.docAId, 128),
    docATitle: clampStr(input.docATitle, 240),
    docBId: clampStr(input.docBId, 128),
    docBTitle: clampStr(input.docBTitle, 240),
    similarityScore: Math.min(100, Math.max(0, Number(input.similarityScore))),
    summary: clampStr(input.summary, 14500),
    differences: input.differences.slice(0, 50),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'comparisons', id), payload);
    return payload as unknown as ComparisonRecord;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `comparisons/${id}`);
  }
}

// ---------- Notifications ----------
export async function listNotifications(maxItems = 30): Promise<NotificationItem[]> {
  const uid = requireUid();
  return cachedRead(`${uid}:notifs:${maxItems}`, async () => {
    try {
      const q = query(collection(db, 'notifications'), where('userId', '==', uid), limit(maxItems));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as NotificationItem);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'notifications');
    }
  });
}

export async function markNotificationRead(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', id), { isRead: true });
    invalidateDbCache(`${auth.currentUser?.uid || ''}:notifs:`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${id}`);
  }
}

// ---------- Invitations ----------
export async function listInvitations(): Promise<InvitationItem[]> {
  const uid = requireUid();
  const email = auth.currentUser?.email || '';
  const shouldFetchRecv = Boolean(email) && Boolean(auth.currentUser?.emailVerified);
  return cachedRead(`${uid}:invs:${shouldFetchRecv ? '1' : '0'}`, async () => {
    const map = new Map<string, InvitationItem>();
    try {
      const [sent, recv] = await Promise.all([
        getDocs(query(collection(db, 'invitations'), where('inviterId', '==', uid), limit(25))),
        shouldFetchRecv
          ? getDocs(query(collection(db, 'invitations'), where('inviteeEmail', '==', email), limit(25)))
          : Promise.resolve(null),
      ]);
      sent.forEach((d) => map.set(d.id, d.data() as InvitationItem));
      recv?.forEach((d) => map.set(d.id, d.data() as InvitationItem));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'invitations');
    }
    return Array.from(map.values());
  });
}

export async function createInvitation(
  inviteeEmail: string,
  role: InvitationItem['role'],
  workspaceName: string
): Promise<InvitationItem> {
  const uid = requireUid();
  const id = makeId('inv');
  const payload = {
    id,
    inviterId: uid,
    inviterName: clampStr(auth.currentUser?.displayName || auth.currentUser?.email || 'User', 120),
    inviteeEmail: clampStr(inviteeEmail.trim().toLowerCase(), 254),
    role,
    workspaceName: clampStr(workspaceName.trim() || 'DocuMind Workspace', 120),
    status: 'pending' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'invitations', id), payload);
    await logAudit('team.invite', 'invitation', id, `Invited ${payload.inviteeEmail} as ${role}`);
    return payload as unknown as InvitationItem;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `invitations/${id}`);
  }
}

export async function updateInvitationStatus(id: string, status: InvitationItem['status']): Promise<void> {
  try {
    await updateDoc(doc(db, 'invitations', id), { status, updatedAt: serverTimestamp() });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invitations/${id}`);
  }
}

// ---------- Usage & Audit ----------
export async function listUsageRecords(isAdminView = false): Promise<UsageRecord[]> {
  const uid = requireUid();
  return cachedRead(`${uid}:usage:${isAdminView ? 'adm' : 'usr'}`, async () => {
    try {
      const q = isAdminView
        ? query(collection(db, 'usageRecords'), limit(100))
        : query(collection(db, 'usageRecords'), where('userId', '==', uid), limit(60));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as UsageRecord);
    } catch {
      return [];
    }
  });
}

export async function listAuditLogs(isAdminView = false): Promise<AuditLog[]> {
  const uid = requireUid();
  return cachedRead(`${uid}:audit:${isAdminView ? 'adm' : 'usr'}`, async () => {
    try {
      const q = isAdminView
        ? query(collection(db, 'auditLogs'), limit(60))
        : query(collection(db, 'auditLogs'), where('userId', '==', uid), limit(40));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as AuditLog);
    } catch {
      return [];
    }
  });
}

// ---------- Announcements ----------
export async function listAnnouncements(includeInactive = false): Promise<Announcement[]> {
  const uid = auth.currentUser?.uid || 'anon';
  return cachedRead(`${uid}:ann:${includeInactive ? 'all' : 'act'}`, async () => {
    try {
      const q = includeInactive
        ? query(collection(db, 'announcements'), limit(20))
        : query(collection(db, 'announcements'), where('active', '==', true), limit(5));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as Announcement);
    } catch {
      return [];
    }
  }, 60_000);
}

export async function createAnnouncement(title: string, message: string, severity: 'info' | 'warning'): Promise<Announcement> {
  const uid = requireUid();
  const id = makeId('ann');
  const payload = {
    id,
    authorId: uid,
    title: clampStr(title, 160),
    message: clampStr(message, 1000),
    severity,
    active: true,
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'announcements', id), payload);
    return payload as unknown as Announcement;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `announcements/${id}`);
  }
}
