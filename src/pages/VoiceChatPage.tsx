import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Mic, MicOff, Volume2, Loader2, Send, Square } from 'lucide-react';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { listUserDocuments, logUsage } from '../lib/db';
import { selectRelevantDocumentExcerpts } from '../lib/rag';
import { getOllamaRequestFields } from '../lib/ollama';
import type { DocumentRecord } from '../types';

interface VoiceTurn {
  role: 'user' | 'assistant';
  text: string;
}

type SpeechRecInstance = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

export function VoiceChatPage() {
  const { showToast } = useToast();
  const { profile } = useAuth();
  const activeModel = profile?.preferredModel || 'gemini-3.5-flash-lite';
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [docId, setDocId] = useState('');
  const [language, setLanguage] = useState<'en' | 'ta' | 'bilingual'>('en');
  const [voice, setVoice] = useState<'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr'>('Kore');
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [turns, setTurns] = useState<VoiceTurn[]>([]);

  const recRef = useRef<SpeechRecInstance | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    listUserDocuments(true)
      .then((list) => {
        const usable = list.filter((d) => !d.isTrashed);
        setDocs(usable);
        if (usable.length > 0) setDocId(usable[0].id);
      })
      .catch(() => {});
  }, []);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setSpeaking(false);
  };

  const speakText = async (text: string) => {
    stopAudio();
    setSpeaking(true);
    try {
      const plain = text.replace(/[#*`>\-\[\]]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1800);
      const res = await fetch('/api/ai/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: plain,
          voice,
          language: language === 'ta' ? 'ta-IN' : 'en-US',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.audioBase64) throw new Error(data.error || 'Voice playback unavailable.');
      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      audioRef.current = audio;
      audio.onended = () => setSpeaking(false);
      audio.onerror = () => setSpeaking(false);
      await audio.play();
    } catch (err) {
      setSpeaking(false);
      showToast(err instanceof Error ? err.message : 'Unable to play spoken audio.', 'error');
    }
  };

  const askVoiceQuestion = async (question: string) => {
    const q = question.trim();
    if (!q || thinking) return;
    setTranscript('');
    setThinking(true);
    setTurns((prev) => [...prev, { role: 'user', text: q }]);

    const docRecord = docs.find((d) => d.id === docId);
    try {
      const res = await fetch('/api/ai/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          model: activeModel,
          ...getOllamaRequestFields(),
          language,
          mode: 'voice',
          documents: docRecord
            ? selectRelevantDocumentExcerpts(
                [{ id: docRecord.id, title: docRecord.title, extractedText: docRecord.extractedText }],
                q,
                8000,
                6
              )
            : [],
          history: turns.slice(-4).map((t) => ({ role: t.role, content: t.text.slice(0, 600) })),
        }),
      });
      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Voice query failed.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let reply = '';
      let usedModel = activeModel;
      let wasCached = false;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const p of parts) {
          const line = p.trim();
          if (!line.startsWith('data:')) continue;
          const evt = JSON.parse(line.slice(5).trim()) as {
            type: string;
            text?: string;
            error?: string;
            model?: string;
            cached?: boolean;
            fallbackUsed?: boolean;
            fallbackReason?: string;
          };
          if (evt.type === 'meta' && evt.fallbackUsed && evt.fallbackReason) {
            showToast(evt.fallbackReason, 'info');
          }
          if (evt.type === 'delta' && evt.text) reply += evt.text;
          if (evt.type === 'done') {
            if (evt.model) usedModel = evt.model;
            if (evt.cached) wasCached = true;
          }
          if (evt.type === 'error') throw new Error(evt.error || 'Voice response error.');
        }
      }
      if (reply.trim()) {
        setTurns((prev) => [...prev, { role: 'assistant', text: reply }]);
        if (!wasCached) {
          await logUsage('voice', usedModel, Math.ceil(reply.length / 4) + 200, 900);
        }
        void speakText(reply);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Voice assistant error.', 'error');
    } finally {
      setThinking(false);
    }
  };

  const toggleMic = () => {
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecInstance;
      webkitSpeechRecognition?: new () => SpeechRecInstance;
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      showToast('Speech recognition is not supported in this browser. Type your question below instead.', 'info');
      return;
    }

    const instance = new Rec();
    instance.lang = language === 'ta' ? 'ta-IN' : 'en-US';
    instance.interimResults = true;
    instance.continuous = false;
    instance.onresult = (event) => {
      let combined = '';
      for (let i = 0; i < event.results.length; i++) {
        combined += event.results[i][0].transcript;
      }
      setTranscript(combined);
    };
    instance.onerror = (event) => {
      setListening(false);
      showToast(`Microphone error: ${event.error}`, 'error');
    };
    instance.onend = () => {
      setListening(false);
    };

    recRef.current = instance;
    setListening(true);
    instance.start();
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Voice AI</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Ask spoken questions in English or Tamil and hear grounded answers synthesized with natural speech.
        </p>
      </div>

      {/* Controls */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
        <label className="block space-y-1.5 text-xs">
          <span className="font-medium">Document context</span>
          <select
            value={docId}
            onChange={(e) => setDocId(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">General workspace</option>
            {docs.map((d) => (
              <option key={d.id} value={d.id}>{d.title}</option>
            ))}
          </select>
        </label>
        <label className="block space-y-1.5 text-xs">
          <span className="font-medium">Speech language</span>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as typeof language)}
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="en">English (US)</option>
            <option value="ta">Tamil (தமிழ்)</option>
            <option value="bilingual">Bilingual</option>
          </select>
        </label>
        <label className="block space-y-1.5 text-xs">
          <span className="font-medium">Spoken voice</span>
          <select
            value={voice}
            onChange={(e) => setVoice(e.target.value as typeof voice)}
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            {(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'] as const).map((v) => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>
        </label>
      </div>

      {/* Microphone Hub */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 flex flex-col items-center text-center space-y-5">
        <button
          type="button"
          onClick={toggleMic}
          className={`w-20 h-20 rounded-full flex items-center justify-center transition-colors ${
            listening
              ? 'bg-red-600 text-white'
              : 'bg-blue-600 hover:bg-blue-700 text-white'
          }`}
          aria-label={listening ? 'Stop listening' : 'Start microphone'}
        >
          {listening ? <MicOff className="w-8 h-8" /> : <Mic className="w-8 h-8" />}
        </button>

        <div className="space-y-1">
          <p className="font-medium text-slate-900 dark:text-slate-100">
            {listening ? 'Listening... tap to stop' : thinking ? 'Thinking...' : speaking ? 'Speaking answer...' : 'Tap microphone to speak'}
          </p>
          <p className="text-xs text-slate-500">Or edit/type your spoken prompt below and send.</p>
        </div>

        <div className="w-full max-w-xl flex gap-2">
          <input
            type="text"
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void askVoiceQuestion(transcript)}
            placeholder="Your spoken question appears here..."
            className="flex-1 px-4 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
          />
          {speaking && (
            <button
              type="button"
              onClick={stopAudio}
              className="px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1"
            >
              <Square className="w-3.5 h-3.5" /> Mute
            </button>
          )}
          <button
            type="button"
            disabled={!transcript.trim() || thinking}
            onClick={() => void askVoiceQuestion(transcript)}
            className="px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            {thinking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            Ask
          </button>
        </div>
      </div>

      {/* Transcript History */}
      {turns.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          {turns.map((t, idx) => (
            <div key={idx} className="pb-4 border-b border-slate-100 dark:border-slate-800 last:border-b-0 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>{t.role === 'user' ? 'You' : 'DocuMind AI'}</span>
                {t.role === 'assistant' && (
                  <button
                    type="button"
                    onClick={() => void speakText(t.text)}
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <Volume2 className="w-3.5 h-3.5" /> Play
                  </button>
                )}
              </div>
              <div className="dm-prose text-sm">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{t.text}</ReactMarkdown>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
