export interface DocumentInput {
  id: string;
  title: string;
  extractedText: string;
}

interface ScoredChunk {
  documentId: string;
  documentTitle: string;
  pageNumber: number;
  content: string;
  score: number;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'how', 'are', 'was', 'were',
  'have', 'has', 'had', 'about', 'into', 'your', 'our', 'can', 'will', 'would', 'should',
  'could', 'tell', 'give', 'explain', 'list', 'show', 'does', 'did', 'when', 'where', 'who',
]);

function splitIntoPageChunks(
  text: string,
  maxChars = 1200,
  overlap = 120,
  maxChunksPerDoc = 40
): Array<{ pageNumber: number; content: string }> {
  const normalized = (text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const pageSections = normalized.split(/\[PAGE\s+(\d+)\]/i);
  const pages: Array<{ pageNumber: number; content: string }> = [];

  if (pageSections.length > 1) {
    for (let i = 1; i < pageSections.length; i += 2) {
      const pNum = Math.max(1, parseInt(pageSections[i], 10) || 1);
      const body = (pageSections[i + 1] || '').trim();
      if (body) pages.push({ pageNumber: pNum, content: body });
    }
  } else {
    const step = 2200;
    let pNum = 1;
    for (let i = 0; i < normalized.length; i += step) {
      const body = normalized.slice(i, i + step).trim();
      if (body) pages.push({ pageNumber: pNum++, content: body });
    }
  }

  const chunks: Array<{ pageNumber: number; content: string }> = [];
  for (const page of pages) {
    let start = 0;
    while (start < page.content.length && chunks.length < maxChunksPerDoc) {
      const end = Math.min(page.content.length, start + maxChars);
      const slice = page.content.slice(start, end).trim();
      if (slice.length > 20) {
        chunks.push({ pageNumber: page.pageNumber, content: slice });
      }
      if (end >= page.content.length) break;
      start = Math.max(start + 1, end - overlap);
    }
  }
  return chunks;
}

/**
 * Selects only the most relevant page-tagged chunks from the user's selected documents
 * before sending the chat request over mobile/WebView networks.
 * Keeps [PAGE X] markers intact so server citations remain accurate.
 */
export function selectRelevantDocumentExcerpts(
  docs: DocumentInput[],
  query: string,
  maxTotalChars = 10000,
  maxChunks = 8
): DocumentInput[] {
  if (docs.length === 0) return [];

  const qLower = query.trim().toLowerCase();
  const qTerms = qLower
    .split(/[^a-z0-9\u0B80-\u0BFF]+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));

  const candidates: Array<{
    documentId: string;
    documentTitle: string;
    pageNumber: number;
    content: string;
  }> = [];

  for (const doc of docs) {
    if (!doc.extractedText) continue;
    const chunks = splitIntoPageChunks(doc.extractedText);
    for (const ch of chunks) {
      candidates.push({
        documentId: doc.id,
        documentTitle: doc.title,
        pageNumber: ch.pageNumber,
        content: ch.content,
      });
    }
  }

  if (candidates.length === 0) return [];

  const N = candidates.length;
  const docFreq = new Map<string, number>();
  if (qTerms.length > 0) {
    for (const ch of candidates) {
      const lower = ch.content.toLowerCase();
      for (const term of qTerms) {
        if (lower.includes(term)) {
          docFreq.set(term, (docFreq.get(term) || 0) + 1);
        }
      }
    }
  }

  const scored: ScoredChunk[] = candidates.map((ch, idx) => {
    const lower = ch.content.toLowerCase();
    let score = 0;
    for (const term of qTerms) {
      const df = docFreq.get(term) || 0;
      if (df === 0) continue;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const occurrences = lower.split(term).length - 1;
      if (occurrences > 0) {
        score += idf * ((occurrences * 2.2) / (occurrences + 1.2));
      }
    }
    if (qLower.length > 4 && lower.includes(qLower)) {
      score += 3.5;
    }
    // Slight preference for earlier intro pages when query is generic (e.g. "summarize")
    if (score === 0) {
      score = 1 / (1 + idx * 0.15);
    }
    return { ...ch, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const grouped = new Map<string, { id: string; title: string; parts: string[] }>();
  let totalChars = 0;
  let count = 0;

  for (const item of scored) {
    if (count >= maxChunks) break;
    if (totalChars + item.content.length > maxTotalChars && count > 0) break;
    const existing = grouped.get(item.documentId) || {
      id: item.documentId,
      title: item.documentTitle,
      parts: [],
    };
    existing.parts.push(`[PAGE ${item.pageNumber}]\n${item.content}`);
    grouped.set(item.documentId, existing);
    totalChars += item.content.length;
    count += 1;
  }

  return Array.from(grouped.values()).map((g) => ({
    id: g.id,
    title: g.title,
    extractedText: g.parts.join('\n\n'),
  }));
}

/**
 * Picks only the chunks most relevant to a single document query (e.g. AI Tutor topic).
 */
export function extractRelevantExcerpt(text: string, query: string, maxChars = 8000): string {
  const normalized = (text || '').trim();
  if (!normalized || normalized.length <= maxChars) return normalized;
  const picked = selectRelevantDocumentExcerpts(
    [{ id: 'doc', title: 'doc', extractedText: normalized }],
    query,
    maxChars,
    7
  );
  return picked[0]?.extractedText || normalized.slice(0, maxChars);
}

/**
 * Samples representative chunks evenly across the beginning, middle, and end of a document
 * for whole-document tasks (summaries, quizzes, flashcards, mind maps, comparisons).
 */
export function sampleRepresentativeText(text: string, maxChars = 9000): string {
  const normalized = (text || '').trim();
  if (!normalized || normalized.length <= maxChars) return normalized;
  const chunks = splitIntoPageChunks(normalized, 1100, 100, 40);
  if (chunks.length === 0) return normalized.slice(0, maxChars);

  const targetCount = Math.max(3, Math.floor(maxChars / 1100));
  const step = Math.max(1, (chunks.length - 1) / Math.max(1, targetCount - 1));
  const used = new Set<number>();
  const parts: string[] = [];
  let total = 0;

  for (let i = 0; i < targetCount; i++) {
    const idx = Math.min(chunks.length - 1, Math.round(i * step));
    if (used.has(idx)) continue;
    const ch = chunks[idx];
    if (total + ch.content.length > maxChars && parts.length > 0) break;
    used.add(idx);
    parts.push(`[PAGE ${ch.pageNumber}]\n${ch.content}`);
    total += ch.content.length;
  }

  return parts.join('\n\n');
}
