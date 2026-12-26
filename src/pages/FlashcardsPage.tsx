import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Layers, Loader2, ChevronLeft, ChevronRight, RotateCw, Trash2, Sparkles } from 'lucide-react';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { listOwned, listUserDocuments, logUsage, removeOwned, saveFlashcardDeck, updateFlashcardDeck } from '../lib/db';
import { sampleRepresentativeText } from '../lib/rag';
import { getOllamaRequestFields } from '../lib/ollama';
import type { DocumentRecord, FlashcardDeck } from '../types';

export function FlashcardsPage() {
  const [searchParams] = useSearchParams();
  const { showToast } = useToast();
  const { profile } = useAuth();

  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [decks, setDecks] = useState<FlashcardDeck[]>([]);
  const [activeDeck, setActiveDeck] = useState<FlashcardDeck | null>(null);
  const [cardIdx, setCardIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);

  const [docId, setDocId] = useState(searchParams.get('doc') || '');
  const [count, setCount] = useState(8);
  const [language, setLanguage] = useState<'en' | 'ta' | 'bilingual'>('en');
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    Promise.all([listUserDocuments(true), listOwned<FlashcardDeck>('flashcards', 40)])
      .then(([dList, fList]) => {
        const usable = dList.filter((d) => !d.isTrashed);
        setDocs(usable);
        setDecks(fList);
        if (!docId && usable.length > 0) setDocId(usable[0].id);
        if (fList.length > 0) setActiveDeck(fList[0]);
      })
      .catch(() => {});
  }, []);

  const handleGenerate = async () => {
    if (generating) return;
    const docRecord = docs.find((d) => d.id === docId);
    if (!docRecord) return;
    setGenerating(true);
    try {
      const res = await fetch('/api/ai/flashcards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: docRecord.title,
          text: sampleRepresentativeText(docRecord.extractedText, 9000),
          count,
          language,
          model: profile?.preferredModel || 'gemini-3.5-flash-lite',
          ...getOllamaRequestFields(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Flashcard generation failed.');
      if (data.fallbackUsed && data.fallbackReason) showToast(data.fallbackReason, 'info');
      const saved = await saveFlashcardDeck({
        documentId: docRecord.id,
        documentTitle: docRecord.title,
        title: `${docRecord.title} Deck`,
        cards: data.cards,
        masteredCount: 0,
      });
      setDecks((prev) => [saved, ...prev]);
      setActiveDeck(saved);
      setCardIdx(0);
      setFlipped(false);
      if (!data.cached) {
        await logUsage('flashcards', data.model || 'gemini-3.5-flash-lite', data.tokensEstimated || 500, data.latencyMs || 1000);
      }
      showToast('Flashcard deck ready.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to generate flashcards.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const rateCard = async (nextConfidence: number) => {
    if (!activeDeck) return;
    const daysAhead = nextConfidence === 3 ? 7 : nextConfidence === 2 ? 3 : nextConfidence === 1 ? 1 : 0;
    const nextDate = new Date(Date.now() + daysAhead * 86400000).toISOString();
    const updatedCards = activeDeck.cards.map((c, idx) =>
      idx === cardIdx ? { ...c, confidence: nextConfidence, nextReviewDate: nextDate } : c
    );
    await updateFlashcardDeck(activeDeck.id, updatedCards);
    const updatedDeck: FlashcardDeck = {
      ...activeDeck,
      cards: updatedCards,
      masteredCount: updatedCards.filter((c) => c.confidence >= 3).length,
    };
    setActiveDeck(updatedDeck);
    setDecks((prev) => prev.map((d) => (d.id === updatedDeck.id ? updatedDeck : d)));
    setFlipped(false);
    setCardIdx((i) => (i + 1) % updatedCards.length);
  };

  const currentCard = activeDeck?.cards[cardIdx];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Flashcards</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Spaced repetition decks generated directly from your source documents.
        </p>
      </div>

      {/* Generator toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col md:flex-row gap-3">
        <select
          value={docId}
          onChange={(e) => setDocId(e.target.value)}
          className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="">Select document...</option>
          {docs.map((d) => (
            <option key={d.id} value={d.id}>{d.title}</option>
          ))}
        </select>
        <input
          type="number"
          min={4}
          max={20}
          value={count}
          onChange={(e) => setCount(Math.max(4, Math.min(20, Number(e.target.value) || 8)))}
          className="w-24 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
          title="Number of cards"
        />
        <select
          value={language}
          onChange={(e) => setLanguage(e.target.value as typeof language)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="en">English</option>
          <option value="ta">Tamil</option>
          <option value="bilingual">Bilingual</option>
        </select>
        <button
          type="button"
          disabled={generating || docs.length === 0}
          onClick={() => void handleGenerate()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60 whitespace-nowrap"
        >
          {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          Generate deck
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
            Saved decks ({decks.length})
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[55vh] overflow-y-auto">
            {decks.length === 0 ? (
              <p className="p-6 text-xs text-center text-slate-500">Generate your first deck above.</p>
            ) : (
              decks.map((deck) => (
                <div
                  key={deck.id}
                  onClick={() => {
                    setActiveDeck(deck);
                    setCardIdx(0);
                    setFlipped(false);
                  }}
                  className={`flex items-center justify-between p-4 cursor-pointer transition-colors ${
                    activeDeck?.id === deck.id ? 'bg-slate-100 dark:bg-slate-800' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{deck.title}</div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      {deck.masteredCount}/{deck.cards.length} mastered
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      await removeOwned('flashcards', deck.id);
                      const rest = decks.filter((d) => d.id !== deck.id);
                      setDecks(rest);
                      setActiveDeck(rest[0] || null);
                    }}
                    className="p-1 text-slate-400 hover:text-red-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>

        <section className="lg:col-span-8 space-y-4">
          {!activeDeck || !currentCard ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-2 text-slate-500">
              <Layers className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="font-medium text-slate-900 dark:text-slate-100">No flashcard deck selected</p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
                <span>Card {cardIdx + 1} of {activeDeck.cards.length} · {currentCard.category}</span>
                <span>Mastered: {activeDeck.masteredCount}/{activeDeck.cards.length}</span>
              </div>

              <button
                type="button"
                onClick={() => setFlipped((f) => !f)}
                className="w-full min-h-[280px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 rounded-xl p-8 flex flex-col items-center justify-center text-center transition-colors space-y-4"
              >
                <span className="text-xs font-medium text-blue-600 dark:text-blue-400">
                  {flipped ? 'Answer' : 'Prompt · Click to reveal'}
                </span>
                <p className="font-display text-xl sm:text-2xl font-semibold text-slate-900 dark:text-white max-w-xl leading-snug">
                  {flipped ? currentCard.back : currentCard.front}
                </p>
                {!flipped && currentCard.hint && (
                  <p className="text-xs text-slate-500 max-w-md">Hint: {currentCard.hint}</p>
                )}
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-400 pt-2">
                  <RotateCw className="w-3.5 h-3.5" /> Flip card
                </span>
              </button>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFlipped(false);
                      setCardIdx((i) => (i - 1 + activeDeck.cards.length) % activeDeck.cards.length);
                    }}
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFlipped(false);
                      setCardIdx((i) => (i + 1) % activeDeck.cards.length);
                    }}
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void rateCard(1)}
                    className="px-3.5 py-2 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-950/40"
                  >
                    Again (1d)
                  </button>
                  <button
                    type="button"
                    onClick={() => void rateCard(2)}
                    className="px-3.5 py-2 rounded-lg border border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300 text-xs font-medium hover:bg-amber-50 dark:hover:bg-amber-950/40"
                  >
                    Review (3d)
                  </button>
                  <button
                    type="button"
                    onClick={() => void rateCard(3)}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
                  >
                    Mastered (7d)
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
