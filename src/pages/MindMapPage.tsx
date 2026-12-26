import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Network, Loader2, Sparkles, Download, Trash2, Calendar } from 'lucide-react';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { listOwned, listUserDocuments, logUsage, removeOwned, saveMindMap } from '../lib/db';
import { exportAsJson } from '../lib/export';
import { sampleRepresentativeText } from '../lib/rag';
import { getOllamaRequestFields } from '../lib/ollama';
import type { DocumentRecord, MindMapNode, MindMapRecord } from '../types';

const NODE_COLORS: Record<MindMapNode['type'], string> = {
  root: '#2563eb',
  concept: '#0f172a',
  person: '#7c3aed',
  org: '#0891b2',
  date: '#d97706',
  metric: '#16a34a',
};

export function MindMapPage() {
  const [searchParams] = useSearchParams();
  const { showToast } = useToast();
  const { profile } = useAuth();

  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [maps, setMaps] = useState<MindMapRecord[]>([]);
  const [active, setActive] = useState<MindMapRecord | null>(null);
  const [selectedNode, setSelectedNode] = useState<MindMapNode | null>(null);
  const [docId, setDocId] = useState(searchParams.get('doc') || '');
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    Promise.all([listUserDocuments(true), listOwned<MindMapRecord>('mindmaps', 30)])
      .then(([dList, mList]) => {
        const usable = dList.filter((d) => !d.isTrashed);
        setDocs(usable);
        setMaps(mList);
        if (!docId && usable.length > 0) setDocId(usable[0].id);
        if (mList.length > 0) {
          setActive(mList[0]);
          setSelectedNode(mList[0].nodes[0] || null);
        }
      })
      .catch(() => {});
  }, []);

  const handleGenerate = async () => {
    if (generating) return;
    const docRecord = docs.find((d) => d.id === docId);
    if (!docRecord) return;
    setGenerating(true);
    try {
      const res = await fetch('/api/ai/mindmap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: docRecord.title,
          text: sampleRepresentativeText(docRecord.extractedText, 10000),
          model: profile?.preferredModel || 'gemini-3.5-flash-lite',
          ...getOllamaRequestFields(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Mind map extraction failed.');
      if (data.fallbackUsed && data.fallbackReason) showToast(data.fallbackReason, 'info');
      const saved = await saveMindMap({
        documentId: docRecord.id,
        documentTitle: docRecord.title,
        title: `${docRecord.title} Graph`,
        nodes: data.nodes,
        edges: data.edges,
        timeline: data.timeline || [],
      });
      setMaps((prev) => [saved, ...prev]);
      setActive(saved);
      setSelectedNode(saved.nodes[0] || null);
      if (!data.cached) {
        await logUsage('mindmap', data.model || 'gemini-3.5-flash-lite', data.tokensEstimated || 700, data.latencyMs || 1400);
      }
      showToast('Knowledge graph extracted and saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to generate mind map.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  // Compute deterministic radial coordinates for SVG layout
  const positioned = useMemo(() => {
    const nodes = active?.nodes || [];
    const coords = new Map<string, { x: number; y: number }>();
    const cx = 460;
    const cy = 280;
    const l0 = nodes.filter((n) => n.level === 0);
    const l1 = nodes.filter((n) => n.level === 1);
    const l2 = nodes.filter((n) => n.level >= 2);

    l0.forEach((n, i) => coords.set(n.id, { x: cx + i * 20, y: cy }));
    l1.forEach((n, i) => {
      const angle = (2 * Math.PI * i) / Math.max(1, l1.length) - Math.PI / 2;
      coords.set(n.id, { x: cx + Math.cos(angle) * 145, y: cy + Math.sin(angle) * 125 });
    });
    l2.forEach((n, i) => {
      const angle = (2 * Math.PI * i) / Math.max(1, l2.length) - Math.PI / 2 + 0.25;
      coords.set(n.id, { x: cx + Math.cos(angle) * 285, y: cy + Math.sin(angle) * 220 });
    });
    return coords;
  }, [active?.nodes]);

  const relatedEdges = useMemo(() => {
    if (!active || !selectedNode) return [];
    return active.edges.filter((e) => e.source === selectedNode.id || e.target === selectedNode.id);
  }, [active, selectedNode]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Mind Maps & Knowledge Graphs</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Extract named entities, concept relationships, and chronological timelines from any document.
        </p>
      </div>

      {/* Generator bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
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
        <button
          type="button"
          disabled={generating || docs.length === 0}
          onClick={() => void handleGenerate()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60 whitespace-nowrap"
        >
          {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          Extract graph
        </button>
      </div>

      {active ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Interactive SVG Canvas */}
          <div className="xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="text-sm font-semibold truncate">{active.title}</div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportAsJson(active.title, active)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700"
                >
                  <Download className="w-3.5 h-3.5" /> JSON
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await removeOwned('mindmaps', active.id);
                    const rest = maps.filter((m) => m.id !== active.id);
                    setMaps(rest);
                    setActive(rest[0] || null);
                  }}
                  className="p-1.5 text-slate-400 hover:text-red-500"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto bg-slate-50/60 dark:bg-slate-950/60">
              <svg viewBox="0 0 920 560" className="w-full h-auto min-w-[680px]">
                {/* Edges */}
                {active.edges.map((edge) => {
                  const s = positioned.get(edge.source);
                  const t = positioned.get(edge.target);
                  if (!s || !t) return null;
                  const isActive = selectedNode && (edge.source === selectedNode.id || edge.target === selectedNode.id);
                  return (
                    <g key={edge.id}>
                      <line
                        x1={s.x}
                        y1={s.y}
                        x2={t.x}
                        y2={t.y}
                        stroke={isActive ? '#2563eb' : '#cbd5e1'}
                        strokeWidth={isActive ? 2.2 : 1.2}
                        strokeOpacity={isActive ? 0.95 : 0.7}
                      />
                      <text
                        x={(s.x + t.x) / 2}
                        y={(s.y + t.y) / 2 - 4}
                        textAnchor="middle"
                        fontSize="10"
                        fill={isActive ? '#2563eb' : '#64748b'}
                      >
                        {edge.label}
                      </text>
                    </g>
                  );
                })}

                {/* Nodes */}
                {active.nodes.map((node) => {
                  const pos = positioned.get(node.id);
                  if (!pos) return null;
                  const isSel = selectedNode?.id === node.id;
                  const fill = NODE_COLORS[node.type] || '#334155';
                  const r = node.level === 0 ? 34 : node.level === 1 ? 24 : 18;
                  return (
                    <g
                      key={node.id}
                      transform={`translate(${pos.x}, ${pos.y})`}
                      onClick={() => setSelectedNode(node)}
                      className="cursor-pointer"
                    >
                      <circle
                        r={r + (isSel ? 5 : 0)}
                        fill={isSel ? '#dbeafe' : 'transparent'}
                        stroke={isSel ? '#2563eb' : 'transparent'}
                        strokeWidth={2}
                      />
                      <circle r={r} fill={fill} />
                      <text
                        y={r + 15}
                        textAnchor="middle"
                        fontSize={node.level === 0 ? 12 : 10.5}
                        fontWeight={node.level === 0 ? 700 : 500}
                        className="fill-slate-800 dark:fill-slate-200"
                      >
                        {node.label.length > 22 ? node.label.slice(0, 20) + '…' : node.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Right detail panel */}
          <aside className="xl:col-span-4 space-y-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h3 className="text-xs font-semibold text-slate-500">Selected entity</h3>
              {selectedNode ? (
                <>
                  <div className="font-display text-lg font-semibold text-slate-900 dark:text-white">{selectedNode.label}</div>
                  <div className="text-xs text-slate-500 capitalize">
                    Type: {selectedNode.type} · Level {selectedNode.level}
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{selectedNode.description}</p>
                  {relatedEdges.length > 0 && (
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                      <div className="text-xs font-medium text-slate-500">Connections</div>
                      {relatedEdges.map((e) => {
                        const otherId = e.source === selectedNode.id ? e.target : e.source;
                        const other = active.nodes.find((n) => n.id === otherId);
                        return (
                          <div key={e.id} className="text-xs text-slate-700 dark:text-slate-300">
                            {e.label} · <span className="font-medium">{other?.label || otherId}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-slate-500">Click any node in the graph to inspect details.</p>
              )}
            </div>

            {active.timeline && active.timeline.length > 0 && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                  <Calendar className="w-3.5 h-3.5" /> Extracted timeline
                </div>
                <div className="space-y-3">
                  {active.timeline.map((t, idx) => (
                    <div key={idx} className="space-y-0.5 pb-2.5 border-b border-slate-100 dark:border-slate-800 last:border-b-0">
                      <div className="text-xs font-semibold text-blue-600 dark:text-blue-400">{t.date}</div>
                      <div className="text-sm font-medium">{t.title}</div>
                      <p className="text-xs text-slate-500">{t.description}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {maps.length > 1 && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1.5">
                <div className="text-xs font-semibold text-slate-500 mb-2">Saved graphs</div>
                {maps.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setActive(m);
                      setSelectedNode(m.nodes[0] || null);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs ${
                      active.id === m.id ? 'bg-slate-100 dark:bg-slate-800 font-medium' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    {m.title}
                  </button>
                ))}
              </div>
            )}
          </aside>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-2 text-slate-500">
          <Network className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="font-medium text-slate-900 dark:text-slate-100">No knowledge graph yet</p>
          <p className="text-sm">Select a document above to extract entities, relationships, and timelines.</p>
        </div>
      )}
    </div>
  );
}
