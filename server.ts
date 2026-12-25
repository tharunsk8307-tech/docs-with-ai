import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { diffSentences } from 'diff';
import { z } from 'zod';
import { GoogleGenAI } from '@google/genai';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Shared server-side Gemini client (API key stays strictly on server)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for transcription and TTS
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const ALLOWED_GEMINI_MODELS = new Set(['gemini-helium', 'gemini-3.5-flash-lite']);

function resolveModel(requested?: string): { model: string; fallbackUsed: boolean; requestedModel: string } {
  const req = (requested || 'gemini-helium').trim();
  if (ALLOWED_GEMINI_MODELS.has(req)) {
    return { model: req, fallbackUsed: false, requestedModel: req };
  }
  return { model: 'gemini-helium', fallbackUsed: true, requestedModel: req };
}

async function callOllamaIfConfigured(modelId: string, prompt: string, systemInstruction: string): Promise<string | null> {
  const ollamaBase = process.env.OLLAMA_BASE_URL;
  if (!ollamaBase || !modelId.startsWith('ollama-')) return null;
  const ollamaModel = modelId === 'ollama-qwen2' ? 'qwen2.5' : 'llama3';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${ollamaBase.replace(/\/$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: ollamaModel,
        stream: false,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { message?: { content?: string } };
    return data?.message?.content || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil((text || '').length / 4));
}

function detectLanguage(text: string): 'en' | 'ta' | 'bilingual' | 'other' {
  const tamilMatches = (text.match(/[\u0B80-\u0BFF]/g) || []).length;
  const latinMatches = (text.match(/[a-zA-Z]/g) || []).length;
  if (tamilMatches > 20 && latinMatches > 40) return 'bilingual';
  if (tamilMatches > 20) return 'ta';
  if (latinMatches > 10) return 'en';
  return 'other';
}

function chunkTextByPage(text: string, maxChars = 1400, overlap = 200): Array<{ pageNumber: number; chunkIndex: number; content: string; tokenEstimate: number }> {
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
    // Approximate pages every ~2200 chars when markers are absent
    const step = 2200;
    let pNum = 1;
    for (let i = 0; i < normalized.length; i += step) {
      const body = normalized.slice(i, i + step).trim();
      if (body) pages.push({ pageNumber: pNum++, content: body });
    }
  }

  const chunks: Array<{ pageNumber: number; chunkIndex: number; content: string; tokenEstimate: number }> = [];
  let idx = 0;
  for (const page of pages) {
    let start = 0;
    while (start < page.content.length && chunks.length < 40) {
      const end = Math.min(page.content.length, start + maxChars);
      const slice = page.content.slice(start, end).trim();
      if (slice.length > 20) {
        chunks.push({
          pageNumber: page.pageNumber,
          chunkIndex: idx++,
          content: slice,
          tokenEstimate: estimateTokens(slice),
        });
      }
      if (end >= page.content.length) break;
      start = Math.max(start + 1, end - overlap);
    }
  }
  return chunks;
}

function rankChunksHybrid(
  query: string,
  chunks: Array<{ documentId: string; documentTitle: string; pageNumber: number; content: string }>,
  topK = 8
): Array<{ documentId: string; documentTitle: string; pageNumber: number; content: string; score: number }> {
  const stopWords = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'how', 'are', 'was', 'were', 'have', 'has', 'had', 'about', 'into', 'your', 'our', 'can', 'will', 'would', 'should', 'could', 'tell', 'give', 'explain', 'list', 'show']);
  const qTerms = query
    .toLowerCase()
    .split(/[^a-z0-9\u0B80-\u0BFF]+/)
    .filter((t) => t.length > 1 && !stopWords.has(t));

  if (chunks.length === 0) return [];
  const docFreq = new Map<string, number>();
  for (const ch of chunks) {
    const unique = new Set(ch.content.toLowerCase().split(/[^a-z0-9\u0B80-\u0BFF]+/));
    for (const term of qTerms) {
      if (unique.has(term)) docFreq.set(term, (docFreq.get(term) || 0) + 1);
    }
  }

  const N = chunks.length;
  const scored = chunks.map((ch) => {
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
    // Exact phrase boost
    if (query.trim().length > 4 && lower.includes(query.trim().toLowerCase())) {
      score += 3.5;
    }
    return { ...ch, score: Number(score.toFixed(3)) };
  });

  scored.sort((a, b) => b.score - a.score);
  const nonZero = scored.filter((s) => s.score > 0);
  const selected = (nonZero.length > 0 ? nonZero : scored).slice(0, topK);
  const maxScore = Math.max(...selected.map((s) => s.score), 1);
  return selected.map((s) => ({
    ...s,
    score: s.score > 0 ? Math.min(99, Math.round((s.score / maxScore) * 95)) : 55,
  }));
}

function formatApiError(error: unknown): { status: number; message: string } {
  const raw = error instanceof Error ? error.message : String(error);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return { status: 403, message: 'Gemini API key is invalid or unauthorized. Check Settings > Secrets.' };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return { status: 429, message: 'API rate limit or quota reached. Wait briefly and retry.' };
  }
  return { status: 500, message: raw || 'Unexpected server error.' };
}

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const cleaned = raw.trim().replace(/^```json\s*/i, '').replace(/```$/, '').trim();
    return JSON.parse(cleaned) as T;
  } catch {
    return fallback;
  }
}

function buildContextFromDocs(docs: Array<{ id: string; title: string; extractedText: string }>, query: string, maxChars = 24000) {
  const allChunks: Array<{ documentId: string; documentTitle: string; pageNumber: number; content: string }> = [];
  for (const doc of docs) {
    const pageChunks = chunkTextByPage(doc.extractedText, 1200, 150);
    for (const ch of pageChunks) {
      allChunks.push({
        documentId: doc.id,
        documentTitle: doc.title,
        pageNumber: ch.pageNumber,
        content: ch.content,
      });
    }
  }
  const ranked = rankChunksHybrid(query, allChunks, 10);
  let total = 0;
  const chosen: typeof ranked = [];
  for (const item of ranked) {
    if (total + item.content.length > maxChars && chosen.length > 0) break;
    chosen.push(item);
    total += item.content.length;
  }
  const contextText = chosen
    .map((c, idx) => `[Source ${idx + 1} | Document: "${c.documentTitle}" | Page ${c.pageNumber} | Relevance ${c.score}%]\n${c.content}`)
    .join('\n\n---\n\n');

  const citations = chosen.slice(0, 6).map((c) => ({
    documentId: c.documentId,
    documentTitle: c.documentTitle,
    pageNumber: c.pageNumber,
    excerpt: c.content.slice(0, 220).replace(/\s+/g, ' ').trim(),
    score: c.score,
  }));

  return { contextText, citations };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const app = express();
app.use(express.json({ limit: '15mb' }));

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// 1. Health check
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    ollamaConfigured: Boolean(process.env.OLLAMA_BASE_URL),
    models: ['gemini-helium', 'gemini-3.5-flash-lite'],
  });
});

// 2. Document Upload, Extraction & OCR (PDF, DOCX, XLSX, CSV, TXT, MD, HTML, PNG, JPG)
app.post('/api/documents/extract', upload.single('file'), async (req, res) => {
  const startedAt = Date.now();
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No file provided.' });
      return;
    }

    const originalName = file.originalname || 'document';
    const ext = path.extname(originalName).toLowerCase();
    const mimeType = file.mimetype || 'application/octet-stream';
    const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex').slice(0, 32);
    const forceOcr = req.body?.forceOcr === 'true';
    const languageHint = (req.body?.languageHint as string) || 'auto';

    let extractedText = '';
    let ocrApplied = false;

    if (ext === '.txt' || ext === '.md' || ext === '.json' || ext === '.csv') {
      extractedText = file.buffer.toString('utf-8');
    } else if (ext === '.html' || ext === '.htm') {
      extractedText = file.buffer
        .toString('utf-8')
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    } else if (ext === '.docx') {
      const result = await mammoth.extractRawText({ buffer: file.buffer });
      extractedText = result.value || '';
    } else if (ext === '.xlsx' || ext === '.xls') {
      const workbook = XLSX.read(file.buffer, { type: 'buffer' });
      const parts: string[] = [];
      workbook.SheetNames.forEach((name, idx) => {
        const sheet = workbook.Sheets[name];
        const csv = XLSX.utils.sheet_to_csv(sheet);
        parts.push(`[PAGE ${idx + 1}]\nSheet: ${name}\n${csv}`);
      });
      extractedText = parts.join('\n\n');
    } else if (ext === '.pdf' || mimeType === 'application/pdf') {
      ocrApplied = true;
      const base64Pdf = file.buffer.toString('base64');
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: [
          { type: 'document', mime_type: 'application/pdf', data: base64Pdf },
          {
            type: 'text',
            text: `Extract ALL readable text from this PDF accurately, including scanned pages, tables (in Markdown), headings, and Tamil or English scripts (hint: ${languageHint}). Insert exact page markers like [PAGE 1], [PAGE 2], etc. Do not invent or omit text.`,
          },
        ],
        store: false,
      });
      extractedText = interaction.output_text || '';
    } else if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext) || mimeType.startsWith('image/')) {
      ocrApplied = true;
      const base64Img = file.buffer.toString('base64');
      const normalizedMime = mimeType.startsWith('image/') ? mimeType : 'image/png';
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: [
          { type: 'image', mime_type: normalizedMime, data: base64Img },
          {
            type: 'text',
            text: `Perform high-accuracy OCR on this image (${languageHint === 'ta' ? 'Tamil and English' : languageHint}). Extract every heading, paragraph, list, and table cleanly in Markdown format, prefixed with [PAGE 1]. Preserve original Tamil and English text verbatim.`,
          },
        ],
        store: false,
      });
      extractedText = interaction.output_text || '';
    } else {
      // Fallback UTF-8 attempt for other text-like files (.doc/.pptx note)
      const fallbackText = file.buffer.toString('utf-8').replace(/[^\x20-\x7E\n\r\t\u0B80-\u0BFF]/g, ' ').replace(/\s+/g, ' ').trim();
      if (fallbackText.length > 40) {
        extractedText = fallbackText;
      } else {
        res.status(415).json({ error: `Unsupported binary format (${ext || mimeType}). Please upload PDF, DOCX, XLSX, CSV, TXT, MD, HTML, PNG, or JPG.` });
        return;
      }
    }

    if (forceOcr && !ocrApplied && (ext === '.pdf' || mimeType.startsWith('image/'))) {
      ocrApplied = true;
    }

    const cappedText = extractedText.slice(0, 140000);
    const words = cappedText.split(/\s+/).filter(Boolean);
    const wordCount = words.length;
    const chunks = chunkTextByPage(cappedText, 1300, 180);
    const maxPage = chunks.reduce((m, c) => Math.max(m, c.pageNumber), 1);
    const language = detectLanguage(cappedText);

    // Quick summary + classification with gemini-helium
    let summary = '';
    let classification = 'General Document';
    if (cappedText.trim().length > 30) {
      const sumInteraction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: 'Return valid JSON with keys: "summary" (2-4 concise sentences capturing core purpose, facts, and takeaways) and "classification" (short 1-3 word category like "Research Paper", "Contract", "Lecture Notes", "Financial Report", "Technical Spec", "Study Guide").',
        input: `Filename: ${originalName}\n\nDocument excerpt:\n${cappedText.slice(0, 14000)}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              classification: { type: 'string' },
            },
            required: ['summary', 'classification'],
          },
        },
        store: false,
      });
      const parsed = safeJsonParse<{ summary?: string; classification?: string }>(sumInteraction.output_text, {});
      summary = (parsed.summary || cappedText.slice(0, 280)).slice(0, 11000);
      classification = (parsed.classification || 'General Document').slice(0, 75);
    }

    res.json({
      fileName: originalName,
      mimeType,
      sizeBytes: file.size,
      checksum,
      extractedText: cappedText,
      wordCount,
      pageCount: Math.max(1, maxPage),
      language,
      ocrApplied,
      summary,
      classification,
      chunks: chunks.slice(0, 35),
      latencyMs: Date.now() - startedAt,
      tokensEstimated: estimateTokens(cappedText.slice(0, 14000)) + estimateTokens(summary),
    });
  } catch (error) {
    const { status, message } = formatApiError(error);
    res.status(status).json({ error: message });
  }
});

// 3. Dedicated OCR endpoint for uploaded images / scanned PDFs (Tamil & English)
app.post('/api/ai/ocr', upload.single('file'), async (req, res) => {
  const startedAt = Date.now();
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please attach an image or PDF file for OCR.' });
      return;
    }
    const language = (req.body?.language as string) || 'bilingual';
    const isPdf = file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf');
    const block = isPdf
      ? { type: 'document' as const, mime_type: 'application/pdf', data: file.buffer.toString('base64') }
      : { type: 'image' as const, mime_type: file.mimetype || 'image/png', data: file.buffer.toString('base64') };

    const prompt =
      language === 'ta'
        ? 'Perform high-precision Tamil & English OCR. Output all Tamil script verbatim, preserve structure and Markdown tables, and add [PAGE N] markers.'
        : language === 'bilingual'
          ? 'Extract all text verbatim in both Tamil and English. Preserve headings, lists, and Markdown tables. Include an English translation summary at the end if Tamil text is present.'
          : 'Extract all readable text, headings, lists, and Markdown tables verbatim from this file.';

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: [block, { type: 'text', text: prompt }],
      store: false,
    });

    const text = interaction.output_text || '';
    res.json({
      text,
      language: detectLanguage(text),
      wordCount: text.split(/\s+/).filter(Boolean).length,
      latencyMs: Date.now() - startedAt,
      tokensEstimated: estimateTokens(text) + 500,
    });
  } catch (error) {
    const { status, message } = formatApiError(error);
    res.status(status).json({ error: message });
  }
});

// 4. Streaming Document-Grounded RAG Chat (SSE)
const chatSchema = z.object({
  question: z.string().min(1).max(6000),
  model: z.string().optional(),
  language: z.enum(['en', 'ta', 'bilingual']).optional(),
  mode: z.enum(['single', 'multi', 'workspace', 'tutor', 'voice']).optional(),
  documents: z.array(z.object({ id: z.string(), title: z.string(), extractedText: z.string() })).max(12),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() })).max(16).optional(),
});

app.post('/api/ai/chat/stream', async (req, res) => {
  const startedAt = Date.now();
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat request payload.' });
    return;
  }

  const { question, model: reqModel, language = 'en', mode = 'single', documents, history = [] } = parsed.data;
  const { model, fallbackUsed } = resolveModel(reqModel);
  const { contextText, citations } = buildContextFromDocs(documents, question);

  const langRule =
    language === 'ta'
      ? 'Respond clearly in natural Tamil (keep technical terms in English brackets when helpful).'
      : language === 'bilingual'
        ? 'Respond bilingually: give the answer clearly in English first, then a concise Tamil explanation.'
        : 'Respond clearly in English.';

  const systemInstruction = `You are DocuMind AI, an enterprise document intelligence assistant.
Answer strictly grounded in the provided document context below. Whenever you cite a fact, include an inline citation like [Document Title, p.X]. If the answer cannot be found in the documents, explicitly state what is missing instead of fabricating facts.
${langRule}
Format responses using clean Markdown with headings, bullets, or tables when helpful.
Mode: ${mode}.`;

  // Send SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  sendEvent({ type: 'meta', citations, model: reqModel && !fallbackUsed ? model : model, fallbackUsed });

  try {
    // Check optional local Ollama first if user requested Ollama
    if (reqModel?.startsWith('ollama-')) {
      const localPrompt = `${contextText ? `DOCUMENT CONTEXT:\n${contextText}\n\n` : ''}USER QUESTION: ${question}`;
      const localReply = await callOllamaIfConfigured(reqModel, localPrompt, systemInstruction);
      if (localReply) {
        sendEvent({ type: 'delta', text: localReply });
        sendEvent({ type: 'done', tokensUsed: estimateTokens(localReply + contextText), latencyMs: Date.now() - startedAt, model: reqModel, fallbackUsed: false });
        res.end();
        return;
      }
    }

    const historyText = history
      .slice(-6)
      .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.content.slice(0, 1200)}`)
      .join('\n\n');

    const fullInput = [
      contextText ? `GROUNDED DOCUMENT CONTEXT:\n${contextText}` : 'No document text provided; answer generally and remind the user to select or upload a document.',
      historyText ? `CONVERSATION HISTORY:\n${historyText}` : '',
      `CURRENT QUESTION:\n${question}`,
    ]
      .filter(Boolean)
      .join('\n\n===\n\n');

    const stream = await ai.interactions.create({
      model,
      system_instruction: systemInstruction,
      input: fullInput,
      stream: true,
      store: false,
    });

    let totalText = '';
    for await (const event of stream) {
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        totalText += event.delta.text;
        sendEvent({ type: 'delta', text: event.delta.text });
      }
    }

    sendEvent({
      type: 'done',
      tokensUsed: estimateTokens(fullInput + totalText),
      latencyMs: Date.now() - startedAt,
      model,
      fallbackUsed,
    });
    res.end();
  } catch (error) {
    const { message } = formatApiError(error);
    sendEvent({ type: 'error', error: message });
    res.end();
  }
});

// 5. Hybrid RAG Search Inspector
app.post('/api/rag/search', (req, res) => {
  const schema = z.object({
    query: z.string().min(1).max(1000),
    documents: z.array(z.object({ id: z.string(), title: z.string(), extractedText: z.string() })).max(20),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid search query.' });
    return;
  }
  const allChunks: Array<{ documentId: string; documentTitle: string; pageNumber: number; content: string }> = [];
  for (const d of parsed.data.documents) {
    for (const ch of chunkTextByPage(d.extractedText, 1100, 140)) {
      allChunks.push({ documentId: d.id, documentTitle: d.title, pageNumber: ch.pageNumber, content: ch.content });
    }
  }
  const results = rankChunksHybrid(parsed.data.query, allChunks, 12);
  res.json({ results });
});

// 6. AI Summarizer & Study Notes Generator
app.post('/api/ai/summarize', async (req, res) => {
  const startedAt = Date.now();
  const schema = z.object({
    title: z.string(),
    text: z.string().min(20).max(100000),
    mode: z.enum(['short', 'detailed', 'executive', 'bullet', 'chapter', 'definitions', 'dates', 'action_items', 'notes', 'outline', 'exam_prep']),
    language: z.enum(['en', 'ta', 'bilingual']).optional(),
    model: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid summarization request.' });
    return;
  }
  const { title, text, mode, language = 'en', model: reqModel } = parsed.data;
  const { model } = resolveModel(reqModel);

  const modePromptMap: Record<string, string> = {
    short: 'Write a crisp 1-paragraph summary (4-6 sentences) covering the main message.',
    detailed: 'Write a comprehensive detailed summary organized by themes with clear headings.',
    executive: 'Write an executive briefing: Context, Core Findings, Risks/Implications, and Strategic Recommendations.',
    bullet: 'Extract the most important takeaways as clear, high-signal bullet points.',
    chapter: 'Create a section-by-section / chapter-wise summary with page references where present.',
    definitions: 'Extract a structured glossary of key terms, acronyms, and exact definitions from the document.',
    dates: 'Extract all important dates, deadlines, milestones, and numerical metrics in a Markdown table.',
    action_items: 'Extract concrete action items, responsibilities, and next steps mentioned or implied in the document.',
    notes: 'Create clean, structured study notes ideal for revision with bold terms and examples.',
    outline: 'Generate a hierarchical outline of the document topics and subtopics.',
    exam_prep: 'Generate an exam preparation sheet with likely essay/short questions, key formulas or frameworks, and common pitfalls.',
  };

  const langRule =
    language === 'ta' ? 'Write the entire output in Tamil.' : language === 'bilingual' ? 'Provide the output in English followed by a Tamil summary.' : 'Write in clear English.';

  try {
    const interaction = await ai.interactions.create({
      model,
      system_instruction: `You are DocuMind AI's expert editor and study note architect. Output crisp Markdown grounded strictly in the provided text. ${langRule}`,
      input: `Document Title: ${title}\nTask: ${modePromptMap[mode]}\n\nDocument Content:\n${text.slice(0, 35000)}`,
      store: false,
    });
    const output = interaction.output_text || '';
    res.json({
      content: output,
      model,
      latencyMs: Date.now() - startedAt,
      tokensEstimated: estimateTokens(text.slice(0, 35000) + output),
    });
  } catch (error) {
    const { status, message } = formatApiError(error);
    res.status(status).json({ error: message });
  }
});

// 7. AI Tutor
app.post('/api/ai/tutor', async (req, res) => {
  const startedAt = Date.now();
  const schema = z.object({
    topic: z.string().min(1).max(2000),
    documentText: z.string().max(50000).optional(),
    documentTitle: z.string().optional(),
    level: z.enum(['beginner', 'intermediate', 'advanced']),
    style: z.enum(['explain', 'step_by_step', 'examples', 'study_plan', 'exam_qa']),
    language: z.enum(['en', 'ta', 'bilingual']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid tutor request.' });
    return;
  }
  const { topic, documentText = '', documentTitle = '', level, style, language = 'en' } = parsed.data;
  const styleDesc: Record<string, string> = {
    explain: 'Give a clear conceptual explanation tailored to the student level.',
    step_by_step: 'Break this down step-by-step with numbered stages and check-for-understanding prompts.',
    examples: 'Teach using 3 vivid real-world analogies and practical worked examples.',
    study_plan: 'Build a structured 7-day study plan with daily objectives, review blocks, and active recall tasks.',
    exam_qa: 'Provide likely exam questions with model answers and marking rubric tips.',
  };
  const langRule = language === 'ta' ? 'Explain in Tamil.' : language === 'bilingual' ? 'Explain bilingually in English and Tamil.' : 'Explain in English.';

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: `You are an encouraging, rigorous AI Tutor inside DocuMind AI. Teaching level: ${level}. ${styleDesc[style]} ${langRule} Ground explanations in the attached document when provided, and end with 2 thoughtful follow-up practice questions.`,
      input: `${documentText ? `Source Document (${documentTitle}):\n${documentText.slice(0, 22000)}\n\n` : ''}Topic / Student Request: ${topic}`,
      store: false,
    });
    const content = interaction.output_text || '';
    res.json({ content, latencyMs: Date.now() - startedAt, tokensEstimated: estimateTokens(content + topic + documentText.slice(0, 22000)) });
  } catch (error) {
    const { status, message } = formatApiError(error);
    res.status(status).json({ error: message });
  }
});

// 8. Quiz Generator
app.post('/api/ai/quiz', async (req, res) => {
  const startedAt = Date.now();
  const schema = z.object({
    title: z.string(),
    text: z.string().min(40).max(50000),
    difficulty: z.enum(['easy', 'medium', 'hard']),
    count: z.number().int().min(1).max(20),
    types: z.array(z.enum(['mcq', 'true_false', 'fill_blank', 'short_answer'])).min(1),
    language: z.enum(['en', 'ta', 'bilingual']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid quiz request.' });
    return;
  }
  const { title, text, difficulty, count, types, language = 'en' } = parsed.data;
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: `Generate exactly ${count} grounded quiz questions from the document. Difficulty: ${difficulty}. Allowed types: ${types.join(', ')}. Language: ${language}. For true_false, options must be ["True", "False"]. For mcq, provide 4 distinct options where correctAnswer matches one option verbatim. For fill_blank or short_answer, options must be []. Include a clear explanation for every answer.`,
      input: `Document: ${title}\n\nContent:\n${text.slice(0, 24000)}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            questions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: { type: 'string' },
                  question: { type: 'string' },
                  options: { type: 'array', items: { type: 'string' } },
                  correctAnswer: { type: 'string' },
                  explanation: { type: 'string' },
                },
                required: ['type', 'question', 'options', 'correctAnswer', 'explanation'],
              },
            },
          },
          required: ['questions'],
        },
      },
      store: false,
    });
    const result = safeJsonParse<{ questions?: Array<{ type: string; question: string; options: string[]; correctAnswer: string; explanation: string }> }>(interaction.output_text, { questions: [] });
    const questions = (result.questions || []).slice(0, count).map((q, idx) => ({
      id: `q_${idx + 1}`,
      type: ['mcq', 'true_false', 'fill_blank', 'short_answer'].includes(q.type) ? q.type : 'mcq',
      question: q.question,
      options: Array.isArray(q.options) ? q.options : [],
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
    }));
    res.json({ questions, latencyMs: Date.now() - startedAt, tokensEstimated: estimateTokens(text.slice(0, 24000)) + 600 });
  } catch (error) {
    const { status, message } = formatApiError(error);
    res.status(status).json({ error: message });
  }
});

// 9. Flashcard Generator
app.post('/api/ai/flashcards', async (req, res) => {
  const startedAt = Date.now();
  const schema = z.object({
    title: z.string(),
    text: z.string().min(40).max(50000),
    count: z.number().int().min(3).max(25),
    language: z.enum(['en', 'ta', 'bilingual']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid flashcard request.' });
    return;
  }
  const { title, text, count, language = 'en' } = parsed.data;
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: `Create ${count} high-retention spaced-repetition flashcards grounded in the document. Language: ${language}. Each card has a concise question/term front, accurate answer back, a short memory hint, and a topic category.`,
      input: `Document: ${title}\n\n${text.slice(0, 24000)}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            cards: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  front: { type: 'string' },
                  back: { type: 'string' },
                  hint: { type: 'string' },
                  category: { type: 'string' },
                },
                required: ['front', 'back', 'hint', 'category'],
              },
            },
          },
          required: ['cards'],
        },
      },
      store: false,
    });
    const result = safeJsonParse<{ cards?: Array<{ front: string; back: string; hint: string; category: string }> }>(interaction.output_text, { cards: [] });
    const nowIso = new Date().toISOString();
    const cards = (result.cards || []).slice(0, count).map((c, idx) => ({
      id: `card_${idx + 1}`,
      front: c.front,
      back: c.back,
      hint: c.hint,
      category: c.category,
      confidence: 0,
      nextReviewDate: nowIso,
    }));
    res.json({ cards, latencyMs: Date.now() - startedAt, tokensEstimated: estimateTokens(text.slice(0, 24000)) + 500 });
  } catch (error) {
    const { status, message } = formatApiError(error);
    res.status(status).json({ error: message });
  }
});

// 10. Knowledge Graph / Mind Map / Entity & Timeline Extractor
app.post('/api/ai/mindmap', async (req, res) => {
  const startedAt = Date.now();
  const schema = z.object({
    title: z.string(),
    text: z.string().min(40).max(50000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid mind map request.' });
    return;
  }
  const { title, text } = parsed.data;
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: 'Extract a rich knowledge graph and timeline from the document. Include 1 root node (level 0), 4-6 primary concepts/entities (level 1), and 6-12 secondary sub-concepts, people, organizations, dates, or metrics (level 2). Connect them with labeled relationship edges. Include up to 8 timeline/milestone events if present.',
      input: `Document: ${title}\n\n${text.slice(0, 26000)}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            nodes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  label: { type: 'string' },
                  type: { type: 'string' },
                  description: { type: 'string' },
                  level: { type: 'integer' },
                },
                required: ['id', 'label', 'type', 'description', 'level'],
              },
            },
            edges: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  source: { type: 'string' },
                  target: { type: 'string' },
                  label: { type: 'string' },
                },
                required: ['source', 'target', 'label'],
              },
            },
            timeline: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  date: { type: 'string' },
                  title: { type: 'string' },
                  description: { type: 'string' },
                },
                required: ['date', 'title', 'description'],
              },
            },
          },
          required: ['nodes', 'edges', 'timeline'],
        },
      },
      store: false,
    });
    const parsedOut = safeJsonParse<{
      nodes?: Array<{ id: string; label: string; type: string; description: string; level: number }>;
      edges?: Array<{ source: string; target: string; label: string }>;
      timeline?: Array<{ date: string; title: string; description: string }>;
    }>(interaction.output_text, { nodes: [], edges: [], timeline: [] });

    const nodes = (parsedOut.nodes || []).slice(0, 24).map((n, i) => ({
      id: n.id || `n_${i}`,
      label: n.label.slice(0, 50),
      type: ['root', 'concept', 'person', 'org', 'date', 'metric'].includes(n.type) ? n.type : 'concept',
      description: (n.description || '').slice(0, 240),
      level: Math.min(2, Math.max(0, Number(n.level) || (i === 0 ? 0 : 1))),
    }));
    const validIds = new Set(nodes.map((n) => n.id));
    const edges = (parsedOut.edges || [])
      .filter((e) => validIds.has(e.source) && validIds.has(e.target))
      .slice(0, 40)
      .map((e, i) => ({ id: `e_${i}`, source: e.source, target: e.target, label: (e.label || 'relates to').slice(0, 40) }));

    res.json({
      nodes,
      edges,
      timeline: (parsedOut.timeline || []).slice(0, 12),
      latencyMs: Date.now() - startedAt,
      tokensEstimated: estimateTokens(text.slice(0, 26000)) + 800,
    });
  } catch (error) {
    const { status, message } = formatApiError(error);
    res.status(status).json({ error: message });
  }
});

// 11. Document Comparison (Real diffing + semantic AI analysis)
app.post('/api/ai/compare', async (req, res) => {
  const startedAt = Date.now();
  const schema = z.object({
    docATitle: z.string(),
    docAText: z.string().min(10).max(50000),
    docBTitle: z.string(),
    docBText: z.string().min(10).max(50000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid comparison payload.' });
    return;
  }
  const { docATitle, docAText, docBTitle, docBText } = parsed.data;

  // Deterministic Jaccard + sentence diff similarity score
  const wordsA = new Set(docAText.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  const wordsB = new Set(docBText.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  let intersect = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) intersect++;
  }
  const union = wordsA.size + wordsB.size - intersect || 1;
  const similarityScore = Math.round((intersect / union) * 100);

  const sentenceDiffs = diffSentences(docAText.slice(0, 8000), docBText.slice(0, 8000))
    .filter((d) => d.value.trim().length > 0)
    .slice(0, 80)
    .map((d) => ({ value: d.value, added: Boolean(d.added), removed: Boolean(d.removed) }));

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: 'Compare Document A and Document B deeply. Return JSON with "summary" (Markdown executive comparison highlighting similarities, missing content, changed numbers/clauses, and recommendations) and "differences" (array of up to 10 structured items with section, type: "added"|"removed"|"changed", docAText, docBText, impact).',
      input: `DOCUMENT A (${docATitle}):\n${docAText.slice(0, 14000)}\n\n---\n\nDOCUMENT B (${docBTitle}):\n${docBText.slice(0, 14000)}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            differences: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  section: { type: 'string' },
                  type: { type: 'string' },
                  docAText: { type: 'string' },
                  docBText: { type: 'string' },
                  impact: { type: 'string' },
                },
                required: ['section', 'type', 'docAText', 'docBText', 'impact'],
              },
            },
          },
          required: ['summary', 'differences'],
        },
      },
      store: false,
    });
    const out = safeJsonParse<{ summary?: string; differences?: Array<{ section: string; type: string; docAText: string; docBText: string; impact: string }> }>(interaction.output_text, {});
    res.json({
      similarityScore,
      summary: out.summary || 'Comparison completed.',
      differences: (out.differences || []).slice(0, 12).map((d) => ({
        section: d.section,
        type: ['added', 'removed', 'changed'].includes(d.type) ? d.type : 'changed',
        docAText: (d.docAText || '').slice(0, 400),
        docBText: (d.docBText || '').slice(0, 400),
        impact: (d.impact || '').slice(0, 240),
      })),
      sentenceDiffs,
      latencyMs: Date.now() - startedAt,
      tokensEstimated: estimateTokens(docAText.slice(0, 14000) + docBText.slice(0, 14000)) + 700,
    });
  } catch (error) {
    const { status, message } = formatApiError(error);
    res.status(status).json({ error: message });
  }
});

// 12. Translation (English <-> Tamil)
app.post('/api/ai/translate', async (req, res) => {
  const schema = z.object({
    text: z.string().min(1).max(15000),
    targetLanguage: z.enum(['en', 'ta', 'bilingual']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid translation request.' });
    return;
  }
  try {
    const target = parsed.data.targetLanguage === 'ta' ? 'Tamil' : parsed.data.targetLanguage === 'en' ? 'English' : 'Bilingual English and Tamil';
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: `Translate the following text accurately into ${target}. Preserve formatting, technical meaning, and Markdown structure.`,
      input: parsed.data.text,
      store: false,
    });
    res.json({ translated: interaction.output_text || '' });
  } catch (error) {
    const { status, message } = formatApiError(error);
    res.status(status).json({ error: message });
  }
});

// 13. Text-to-Speech (Gemini 3.8 Flash Lite TTS on v1beta)
app.post('/api/ai/tts', async (req, res) => {
  const schema = z.object({
    text: z.string().min(1).max(4000),
    voice: z.enum(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']).optional(),
    language: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid TTS payload.' });
    return;
  }
  try {
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: parsed.data.text.slice(0, 3000),
          annotations: [{ type: 'speech_metadata', style: 'Clear, calm, articulate assistant' }],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ language: parsed.data.language || 'en-US', voice: parsed.data.voice || 'Kore' }],
      },
      store: false,
    });
    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: 'No audio returned from speech synthesizer.' });
      return;
    }
    res.json({ audioBase64: audio.data, mimeType: audio.mime_type || 'audio/wav' });
  } catch (error) {
    const { status, message } = formatApiError(error);
    res.status(status).json({ error: message });
  }
});

// 14. Audio Transcription (Gemini 3.5 Transcribe on v1beta)
app.post('/api/ai/transcribe', upload.single('audio'), async (req, res) => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No audio file uploaded.' });
      return;
    }
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        { type: 'audio', data: file.buffer.toString('base64'), mime_type: file.mimetype || 'audio/webm' },
        { type: 'text', text: 'Transcribe this speech accurately in English or Tamil as spoken.' },
      ],
      store: false,
    });
    res.json({ text: interaction.output_text || '' });
  } catch (error) {
    const { status, message } = formatApiError(error);
    res.status(status).json({ error: message });
  }
});

// Vite dev middleware or production static serving
async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const serverDir = import.meta.dirname ?? process.cwd();
    const distPath = fs.existsSync(path.resolve(serverDir, 'dist'))
      ? path.resolve(serverDir, 'dist')
      : path.resolve(process.cwd(), 'dist');

    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found.' });
          return;
        }
        if (req.path.startsWith('/assets/') || req.path.startsWith('/src/')) {
          res.status(404).type('text/plain').send('Asset not found');
          return;
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      console.error(`Production build directory not found at ${distPath}. Run "npm run build" first.`);
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found.' });
          return;
        }
        res
          .status(503)
          .type('text/html')
          .send('<h1>DocuMind AI build not found</h1><p>Please run the production build before starting the server.</p>');
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DocuMind AI server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DocuMind AI server:', err);
  process.exit(1);
});
