import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Plus,
  Send,
  Square,
  Copy,
  ThumbsUp,
  ThumbsDown,
  Download,
  Trash2,
  FileText,
  RotateCcw,
  MessageSquare,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import {
  addChatMessage,
  createConversation,
  deleteConversation,
  listConversations,
  listMessages,
  listUserDocuments,
  logUsage,
  updateMessageFeedback,
} from '../lib/db';
import { exportAsMarkdown } from '../lib/export';
import { selectRelevantDocumentExcerpts } from '../lib/rag';
import { buildModelOptions, getOllamaRequestFields } from '../lib/ollama';
import type { ChatMessage, Citation, Conversation, DocumentRecord, PreferredLanguage } from '../types';

const SUGGESTED_PROMPTS = [
  'Summarize the key findings and recommendations with page citations.',
  'Extract all important dates, numbers, and obligations into a table.',
  'Explain the most complex concept in simple terms with an example.',
  'List potential questions an exam or reviewer might ask about this.',
];

interface ChatMessageBubbleProps {
  message: ChatMessage;
  onNavigateDoc: (docId: string, pageNumber: number) => void;
  onCopy: (content: string) => void;
  onFeedback: (msgId: string, value: 'up' | 'down') => void;
  onRegenerate: () => void;
}

const ChatMessageBubble = memo(function ChatMessageBubble({
  message: m,
  onNavigateDoc,
  onCopy,
  onFeedback,
  onRegenerate,
}: ChatMessageBubbleProps) {
  return (
    <div className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
      <div
        className={`max-w-[85%] rounded-xl px-4 py-3 text-sm ${
          m.role === 'user'
            ? 'bg-slate-900 dark:bg-blue-600 text-white'
            : 'bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'
        }`}
      >
        {m.role === 'user' ? (
          <p className="whitespace-pre-wrap">{m.content}</p>
        ) : (
          <div className="dm-prose">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
          </div>
        )}
      </div>

      {m.role === 'assistant' && (
        <div className="mt-2 max-w-[85%] space-y-2">
          {m.citations && m.citations.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {m.citations.map((c, idx) => (
                <button
                  key={`${c.documentId}_${idx}`}
                  type="button"
                  onClick={() => onNavigateDoc(c.documentId, c.pageNumber)}
                  className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <FileText className="w-3 h-3" />
                  {c.documentTitle} · p.{c.pageNumber} · {c.score}%
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <button
              type="button"
              onClick={() => onCopy(m.content)}
              className="p-1 hover:text-slate-700 dark:hover:text-slate-200"
              title="Copy"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onFeedback(m.id, 'up')}
              className={`p-1 ${m.feedback === 'up' ? 'text-emerald-600' : 'hover:text-emerald-600'}`}
              title="Helpful"
            >
              <ThumbsUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onFeedback(m.id, 'down')}
              className={`p-1 ${m.feedback === 'down' ? 'text-red-500' : 'hover:text-red-500'}`}
              title="Needs improvement"
            >
              <ThumbsDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onRegenerate}
              className="p-1 hover:text-slate-700 dark:hover:text-slate-200"
              title="Regenerate"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <span>{m.model}</span>
          </div>
        </div>
      )}
    </div>
  );
});

export function ChatPage() {
  const { id: routeConvId } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [model, setModel] = useState(profile?.preferredModel || 'gemini-3.5-flash-lite');
  const [language, setLanguage] = useState<PreferredLanguage>(profile?.preferredLanguage || 'en');
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [streamCitations, setStreamCitations] = useState<Citation[]>([]);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [ollamaReady, setOllamaReady] = useState<boolean | null>(null);
  const modelOptions = useMemo(() => buildModelOptions(), []);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    const savedUrl = getOllamaRequestFields().ollamaBaseUrl;
    fetch('/api/ollama/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(savedUrl ? { ollamaBaseUrl: savedUrl } : {}),
    })
      .then((r) => r.json())
      .then((d: { reachable?: boolean }) => {
        if (active) setOllamaReady(Boolean(d.reachable));
      })
      .catch(() => {
        if (active) setOllamaReady(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const [dList, cList] = await Promise.all([listUserDocuments(true), listConversations()]);
        if (!active) return;
        const usableDocs = dList.filter((d) => !d.isTrashed);
        setDocs(usableDocs);
        setConvs(cList);

        const docParam = searchParams.get('doc');
        if (docParam && usableDocs.some((d) => d.id === docParam)) {
          setSelectedDocIds([docParam]);
        } else if (usableDocs.length > 0 && !routeConvId) {
          setSelectedDocIds([usableDocs[0].id]);
        }

        if (routeConvId) {
          const found = cList.find((c) => c.id === routeConvId) || null;
          setActiveConv(found);
          if (found) {
            setSelectedDocIds(found.documentIds);
            setModel(found.model);
            setLanguage(found.language);
            const msgs = await listMessages(found.id);
            if (active) setMessages(msgs);
          }
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to load chat workspace.', 'error');
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [routeConvId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: streaming ? 'auto' : 'smooth' });
  }, [messages, streamText, streaming]);

  const activeDocs = useMemo(
    () => docs.filter((d) => selectedDocIds.includes(d.id)),
    [docs, selectedDocIds]
  );

  const toggleDocSelection = (docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((x) => x !== docId) : [...prev, docId].slice(0, 10)
    );
  };

  const handleNewChat = () => {
    abortRef.current?.abort();
    setActiveConv(null);
    setMessages([]);
    setStreamText('');
    setStreamCitations([]);
    setFallbackNotice(null);
    setErrorBanner(null);
    navigate('/chat');
  };

  const handleSelectConv = async (c: Conversation) => {
    setActiveConv(c);
    setSelectedDocIds(c.documentIds);
    setModel(c.model);
    setLanguage(c.language);
    const msgs = await listMessages(c.id);
    setMessages(msgs);
    navigate(`/chat/${c.id}`);
  };

  const handleDeleteConv = async (convId: string) => {
    await deleteConversation(convId);
    setConvs((prev) => prev.filter((c) => c.id !== convId));
    if (activeConv?.id === convId) {
      handleNewChat();
    }
  };

  const sendQuestion = async (questionText: string) => {
    const q = questionText.trim();
    if (!q || streaming) return;

    const priorMessages = messages;
    const tempUserId = `tmp_u_${Date.now()}`;
    const optimisticUser: ChatMessage = {
      id: tempUserId,
      conversationId: activeConv?.id || '',
      ownerId: profile?.uid || '',
      role: 'user',
      content: q,
      model,
      tokensUsed: Math.ceil(q.length / 4),
      citations: [],
      feedback: 'none',
      createdAt: new Date(),
    };

    const nextHistory = [...priorMessages, optimisticUser];
    const mode = activeDocs.length > 1 ? 'multi' : activeDocs.length === 1 ? 'single' : 'workspace';
    const currentDocs = activeDocs;
    const currentModel = model;
    const currentLang = language;

    setInput('');
    setMessages(nextHistory);
    setStreaming(true);
    setStreamText('');
    setStreamCitations([]);
    setFallbackNotice(null);
    setErrorBanner(null);

    const controller = new AbortController();
    abortRef.current = controller;

    // Persist conversation & user message in parallel so AI streaming starts with zero DB wait
    let convPromise: Promise<Conversation>;
    if (activeConv) {
      convPromise = Promise.resolve(activeConv);
    } else {
      convPromise = createConversation(
        q.slice(0, 64),
        currentDocs.map((d) => d.id),
        currentDocs.map((d) => d.title),
        mode,
        currentModel,
        currentLang
      ).then((created) => {
        setActiveConv(created);
        setConvs((prev) => [created, ...prev]);
        return created;
      });
    }

    const userPersistPromise = convPromise
      .then((c) =>
        addChatMessage(c.id, 'user', q, currentModel, Math.ceil(q.length / 4), [], priorMessages.length + 1).then(
          (savedUser) => {
            setMessages((prev) => prev.map((m) => (m.id === tempUserId ? savedUser : m)));
            return c;
          }
        )
      )
      .catch((err) => {
        showToast(err instanceof Error ? err.message : 'Unable to save message.', 'error');
        return null;
      });

    let rafId: number | null = null;
    try {
      const res = await fetch('/api/ai/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          question: q,
          model: currentModel,
          ...getOllamaRequestFields(),
          language: currentLang,
          mode: currentDocs.length > 1 ? 'multi' : 'single',
          documents: selectRelevantDocumentExcerpts(
            currentDocs.map((d) => ({ id: d.id, title: d.title, extractedText: d.extractedText })),
            q,
            10000,
            8
          ),
          history: nextHistory.slice(-6).map((m) => ({ role: m.role, content: m.content.slice(0, 1000) })),
        }),
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Chat stream failed.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';
      let citations: Citation[] = [];
      let tokensUsed = 0;
      let latencyMs = 0;
      let usedModel = currentModel;
      let wasCached = false;

      const scheduleFlush = () => {
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          setStreamText(accumulated);
        });
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || '';
        for (const chunk of lines) {
          const line = chunk.trim();
          if (!line.startsWith('data:')) continue;
          try {
            const evt = JSON.parse(line.slice(5).trim()) as {
              type: string;
              text?: string;
              citations?: Citation[];
              fallbackUsed?: boolean;
              fallbackReason?: string;
              tokensUsed?: number;
              latencyMs?: number;
              model?: string;
              cached?: boolean;
              error?: string;
            };
            if (evt.type === 'meta') {
              citations = evt.citations || [];
              setStreamCitations(citations);
              if (evt.fallbackUsed) {
                setFallbackNotice(
                  evt.fallbackReason || `Switched to ${evt.model || 'gemini-3.5-flash-lite'}.`
                );
                if (evt.model) setModel(evt.model);
              }
            } else if (evt.type === 'delta' && evt.text) {
              accumulated += evt.text;
              scheduleFlush();
            } else if (evt.type === 'done') {
              tokensUsed = evt.tokensUsed || (evt.cached ? 0 : Math.ceil(accumulated.length / 4));
              latencyMs = evt.latencyMs || 0;
              usedModel = evt.model || currentModel;
              wasCached = Boolean(evt.cached);
              if (evt.fallbackUsed && evt.fallbackReason) {
                setFallbackNotice(evt.fallbackReason);
              }
            } else if (evt.type === 'error') {
              throw new Error(evt.error || 'Model streaming error.');
            }
          } catch (parseErr) {
            if (parseErr instanceof Error && parseErr.message !== 'Unexpected end of JSON input') {
              throw parseErr;
            }
          }
        }
      }

      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }

      if (accumulated.trim()) {
        const tempAssistantId = `tmp_a_${Date.now()}`;
        const optimisticAssistant: ChatMessage = {
          id: tempAssistantId,
          conversationId: activeConv?.id || '',
          ownerId: profile?.uid || '',
          role: 'assistant',
          content: accumulated,
          model: usedModel,
          tokensUsed,
          citations,
          feedback: 'none',
          createdAt: new Date(),
        };
        setMessages((prev) => [...prev, optimisticAssistant]);

        // Persist assistant message & usage in the background so UI unlocks immediately
        void userPersistPromise.then(async (savedConv) => {
          if (!savedConv) return;
          try {
            const savedAssistant = await addChatMessage(
              savedConv.id,
              'assistant',
              accumulated,
              usedModel,
              tokensUsed,
              citations,
              nextHistory.length + 1
            );
            setMessages((prev) => prev.map((m) => (m.id === tempAssistantId ? savedAssistant : m)));
            if (!wasCached) {
              void logUsage('chat', usedModel, tokensUsed, latencyMs);
            }
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Unable to save assistant response.', 'error');
          }
        });
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const msg = err instanceof Error ? err.message : 'Unable to generate response.';
        setErrorBanner(msg);
        showToast(msg, 'error');
      }
    } finally {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      setStreaming(false);
      setStreamText('');
      setStreamCitations([]);
      abortRef.current = null;
    }
  };

  const handleFeedback = useCallback(async (msgId: string, value: 'up' | 'down') => {
    if (!activeConv || msgId.startsWith('tmp_')) return;
    await updateMessageFeedback(activeConv.id, msgId, value);
    setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, feedback: value } : m)));
  }, [activeConv]);

  const handleNavigateDoc = useCallback((docId: string, pageNumber: number) => {
    navigate(`/documents/${docId}?page=${pageNumber}`);
  }, [navigate]);

  const handleCopy = useCallback((content: string) => {
    void navigator.clipboard.writeText(content);
    showToast('Copied response.', 'success');
  }, [showToast]);

  const handleRegenerate = useCallback(() => {
    const prevUser = [...messages].reverse().find((x) => x.role === 'user');
    if (prevUser) void sendQuestion(prevUser.content);
  }, [messages, sendQuestion]);

  const handleExportChat = () => {
    if (messages.length === 0) return;
    const body = messages.map((m) => `### ${m.role === 'user' ? 'You' : 'DocuMind AI'}\n\n${m.content}`).join('\n\n---\n\n');
    exportAsMarkdown(activeConv?.title || 'DocuMind Chat', body);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[calc(100vh-10rem)]">
      {/* Left column: History + Scope */}
      <aside className="lg:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden max-h-[calc(100vh-9rem)]">
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Conversations</span>
          <button
            type="button"
            onClick={handleNewChat}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" /> New
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {convs.length === 0 ? (
            <p className="p-3 text-xs text-slate-500">Your saved chats will appear here.</p>
          ) : (
            convs.map((c) => (
              <div
                key={c.id}
                className={`group flex items-center justify-between gap-1 px-2.5 py-2 rounded-lg text-xs cursor-pointer transition-colors ${
                  activeConv?.id === c.id
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white font-medium'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
                onClick={() => void handleSelectConv(c)}
              >
                <span className="truncate">{c.title}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteConv(c.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-red-500"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 max-h-56 overflow-y-auto">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Source documents ({selectedDocIds.length})
          </div>
          {docs.length === 0 ? (
            <p className="text-xs text-slate-500">No documents uploaded yet.</p>
          ) : (
            docs.map((d) => (
              <label key={d.id} className="flex items-start gap-2 text-xs cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={selectedDocIds.includes(d.id)}
                  onChange={() => toggleDocSelection(d.id)}
                  className="mt-0.5 rounded border-slate-300"
                />
                <span className="truncate">{d.title}</span>
              </label>
            ))
          )}
        </div>
      </aside>

      {/* Right column: Main Chat Canvas */}
      <section className="lg:col-span-9 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden max-h-[calc(100vh-9rem)]">
        {/* Toolbar */}
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {modelOptions.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </select>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as PreferredLanguage)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="en">English</option>
              <option value="ta">Tamil (தமிழ்)</option>
              <option value="bilingual">Bilingual</option>
            </select>
            {fallbackNotice && (
              <span className="inline-flex flex-wrap items-center gap-2 text-xs text-amber-600 dark:text-amber-400">
                <span>{fallbackNotice}</span>
                {fallbackNotice.toLowerCase().includes('ollama') && (
                  <button
                    type="button"
                    onClick={() => navigate('/settings#ollama')}
                    className="underline font-medium hover:text-amber-700 dark:hover:text-amber-300"
                  >
                    Configure Ollama
                  </button>
                )}
              </span>
            )}
            {!fallbackNotice &&
              (model.startsWith('ollama-') || model.startsWith('ollama:')) &&
              ollamaReady === false && (
                <span className="inline-flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                  <span>Ollama not connected yet</span>
                  <button
                    type="button"
                    onClick={() => navigate('/settings#ollama')}
                    className="underline font-medium hover:text-amber-700 dark:hover:text-amber-300"
                  >
                    Configure
                  </button>
                </span>
              )}
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleExportChat}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" /> Export
            </button>
          )}
        </div>

        {errorBanner && (
          <div role="alert" className="mx-4 mt-3 px-3 py-2 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
            {errorBanner}
          </div>
        )}

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {messages.length === 0 && !streaming ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-xl mx-auto py-8 space-y-5">
              <MessageSquare className="w-8 h-8 text-blue-600 dark:text-blue-400" />
              <div className="space-y-1.5">
                <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                  Ask anything about your documents
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {activeDocs.length > 0
                    ? `Grounded across ${activeDocs.length} selected source${activeDocs.length === 1 ? '' : 's'} with verifiable page citations.`
                    : 'Select one or more documents on the left to enable citation-grounded answers.'}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
                {SUGGESTED_PROMPTS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => void sendQuestion(p)}
                    className="p-3 text-left text-xs rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 text-slate-700 dark:text-slate-300 transition-colors"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {messages.map((m) => (
                <ChatMessageBubble
                  key={m.id}
                  message={m}
                  onNavigateDoc={handleNavigateDoc}
                  onCopy={handleCopy}
                  onFeedback={handleFeedback}
                  onRegenerate={handleRegenerate}
                />
              ))}

              {streaming && (
                <div className="flex flex-col items-start">
                  <div className="max-w-[85%] rounded-xl px-4 py-3 text-sm bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                    <div className="dm-prose">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{streamText || 'Retrieving relevant passages...'}</ReactMarkdown>
                    </div>
                  </div>
                  {streamCitations.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-2 text-xs text-slate-500">
                      {streamCitations.map((c, i) => (
                        <span key={i}>
                          {c.documentTitle} · p.{c.pageNumber}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div ref={bottomRef} />
            </>
          )}
        </div>

        {/* Input box */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendQuestion(input);
          }}
          className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 bg-white dark:bg-slate-900"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask a question about your selected documents..."
            className="flex-1 px-4 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          />
          {streaming ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-red-600 text-white text-sm font-medium shrink-0"
            >
              <Square className="w-4 h-4" /> Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium shrink-0"
            >
              <Send className="w-4 h-4" /> Send
            </button>
          )}
        </form>
      </section>
    </div>
  );
}
