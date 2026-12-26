import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Upload,
  Search,
  Star,
  Archive,
  Trash2,
  RotateCcw,
  FileText,
  MessageSquare,
  FolderOpen,
  Loader2,
  ScanText,
  X,
  HardDrive,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import {
  deleteDocumentPermanently,
  listUserDocumentsPage,
  logUsage,
  saveDocumentWithChunks,
  updateDocumentFields,
} from '../lib/db';
import { TableRowSkeleton } from '../components/Skeletons';
import { formatBytes, formatTimestamp } from '../lib/export';
import type { DocumentRecord } from '../types';

type FilterTab = 'all' | 'favorites' | 'shared' | 'archived' | 'trash';

export function DocumentsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [lastCursor, setLastCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [showUploadPanel, setShowUploadPanel] = useState(searchParams.get('upload') === '1');
  const [dragActive, setDragActive] = useState(false);
  const [folderInput, setFolderInput] = useState('General');
  const [tagsInput, setTagsInput] = useState('');
  const [languageHint, setLanguageHint] = useState('auto');
  const [searchQuery, setSearchQuery] = useState('');
  const [tab, setTab] = useState<FilterTab>('all');

  const refresh = async () => {
    setLoading(true);
    try {
      const page = await listUserDocumentsPage(25, null, true);
      setDocs(page.docs);
      setLastCursor(page.lastCursor);
      setHasMore(page.hasMore);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load documents', 'error');
    } finally {
      setLoading(false);
    }
  };

  const loadMore = async () => {
    if (!lastCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await listUserDocumentsPage(25, lastCursor, false);
      setDocs((prev) => {
        const seen = new Set(prev.map((d) => d.id));
        return [...prev, ...page.docs.filter((d) => !seen.has(d.id))];
      });
      setLastCursor(page.lastCursor);
      setHasMore(page.hasMore);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load more documents', 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    if (searchParams.get('upload') === '1') {
      setShowUploadPanel(true);
    }
  }, [searchParams]);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    let successCount = 0;

    try {
      for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        setUploadStatus(`Processing ${file.name} (${i + 1}/${fileList.length})...`);
        const formData = new FormData();
        formData.append('file', file);
        formData.append('languageHint', languageHint);

        const res = await fetch('/api/documents/extract', { method: 'POST', body: formData });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Failed to process ${file.name}`);
        }

        const isDuplicate = docs.some((d) => d.checksum && d.checksum === data.checksum && !d.isTrashed);
        if (isDuplicate) {
          showToast(`Notice: ${file.name} matches an existing document checksum.`, 'info');
        }

        const tags = tagsInput
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 10);

        await saveDocumentWithChunks(
          {
            title: file.name.replace(/\.[^.]+$/, ''),
            fileName: data.fileName,
            mimeType: data.mimeType,
            sizeBytes: data.sizeBytes,
            pageCount: data.pageCount || 1,
            folder: folderInput.trim() || 'General',
            tags,
            language: data.language || 'en',
            isFavorite: false,
            isArchived: false,
            isTrashed: false,
            status: 'ready',
            summary: data.summary || '',
            extractedText: data.extractedText || '',
            wordCount: data.wordCount || 0,
            sharedWithEmails: [],
            version: isDuplicate ? 2 : 1,
            checksum: data.checksum || '',
            ocrApplied: Boolean(data.ocrApplied),
            classification: data.classification || 'General Document',
          },
          data.chunks || []
        );

        await logUsage(data.ocrApplied ? 'ocr' : 'rag', data.model || 'gemini-3.5-flash-lite', data.tokensEstimated || 300, data.latencyMs || 500);
        successCount++;
      }

      showToast(`${successCount} document${successCount === 1 ? '' : 's'} uploaded and indexed.`, 'success');
      setShowUploadPanel(false);
      setTagsInput('');
      setSearchParams({}, { replace: true });
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploading(false);
      setUploadStatus('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleOcrFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    await handleFiles(e.target.files);
  };

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return docs.filter((d) => {
      if (tab === 'trash') {
        if (!d.isTrashed) return false;
      } else if (d.isTrashed) {
        return false;
      }
      if (tab === 'favorites' && !d.isFavorite) return false;
      if (tab === 'archived' && !d.isArchived) return false;
      if (tab === 'shared' && d.ownerId === user?.uid) return false;
      if (tab === 'all' && d.isArchived) return false;

      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.fileName.toLowerCase().includes(q) ||
        d.folder.toLowerCase().includes(q) ||
        d.classification.toLowerCase().includes(q) ||
        d.tags.some((t) => t.toLowerCase().includes(q)) ||
        d.summary.toLowerCase().includes(q)
      );
    });
  }, [docs, tab, searchQuery, user?.uid]);

  const toggleFavorite = async (d: DocumentRecord) => {
    await updateDocumentFields(d.id, { isFavorite: !d.isFavorite });
    setDocs((prev) => prev.map((x) => (x.id === d.id ? { ...x, isFavorite: !d.isFavorite } : x)));
  };

  const toggleArchive = async (d: DocumentRecord) => {
    await updateDocumentFields(d.id, { isArchived: !d.isArchived });
    setDocs((prev) => prev.map((x) => (x.id === d.id ? { ...x, isArchived: !d.isArchived } : x)));
    showToast(d.isArchived ? 'Restored from archive.' : 'Moved to archive.', 'info');
  };

  const moveToTrash = async (d: DocumentRecord) => {
    await updateDocumentFields(d.id, { isTrashed: true });
    setDocs((prev) => prev.map((x) => (x.id === d.id ? { ...x, isTrashed: true } : x)));
    showToast('Moved to trash.', 'info');
  };

  const restoreFromTrash = async (d: DocumentRecord) => {
    await updateDocumentFields(d.id, { isTrashed: false });
    setDocs((prev) => prev.map((x) => (x.id === d.id ? { ...x, isTrashed: false } : x)));
    showToast('Document restored.', 'success');
  };

  const permanentDelete = async (d: DocumentRecord) => {
    await deleteDocumentPermanently(d.id);
    setDocs((prev) => prev.filter((x) => x.id !== d.id));
    showToast('Document permanently deleted.', 'success');
  };

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Document library</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Upload PDF, DOCX, XLSX, CSV, TXT, MD, HTML, PNG, or JPG files with automatic Tamil & English OCR.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => navigate('/google-drive')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <HardDrive className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            Google Drive
          </button>
          <button
            type="button"
            onClick={() => setShowUploadPanel((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-sm font-medium hover:opacity-90 whitespace-nowrap shrink-0"
          >
            {showUploadPanel ? <X className="w-4 h-4" /> : <Upload className="w-4 h-4" />}
            {showUploadPanel ? 'Close uploader' : 'Add documents'}
          </button>
        </div>
      </div>

      {/* Upload Dropzone Panel */}
      {showUploadPanel && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="space-y-1.5 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-300">Folder</span>
              <input
                type="text"
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                placeholder="e.g. Research, Legal, Courses"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-300">Tags (comma separated)</span>
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="e.g. exam, q4, policy"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-300">OCR language hint</span>
              <select
                value={languageHint}
                onChange={(e) => setLanguageHint(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="auto">Auto-detect (English / Tamil)</option>
                <option value="en">English</option>
                <option value="ta">Tamil (தமிழ்)</option>
                <option value="bilingual">Tamil + English bilingual</option>
              </select>
            </label>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              void handleFiles(e.dataTransfer.files);
            }}
            onClick={() => !uploading && fileInputRef.current?.click()}
            className={`cursor-pointer border-2 border-dashed rounded-xl p-10 text-center transition-colors ${
              dragActive
                ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/30'
                : 'border-slate-300 dark:border-slate-700 hover:border-blue-500'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.doc,.docx,.xlsx,.xls,.csv,.txt,.md,.html,.htm,.png,.jpg,.jpeg,.webp"
              onChange={handleOcrFile}
              className="hidden"
            />
            {uploading ? (
              <div className="space-y-2">
                <Loader2 className="w-8 h-8 text-blue-600 animate-spin mx-auto" />
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{uploadStatus || 'Extracting and indexing...'}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">PDFs and images are processed with multimodal OCR and semantic chunking.</p>
              </div>
            ) : (
              <div className="space-y-2">
                <ScanText className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Drop files here or click to browse</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  PDF, DOCX, XLSX, CSV, TXT, MD, HTML, PNG, JPG · Max 25 MB per file
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Search and filter tabs */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
          {([
            ['all', 'All'],
            ['favorites', 'Favorites'],
            ['shared', 'Shared with me'],
            ['archived', 'Archived'],
            ['trash', 'Trash'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === key
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search title, folder, tags..."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      {/* Document Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <TableRowSkeleton rows={5} />
        ) : filteredDocs.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <FolderOpen className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="font-medium text-slate-900 dark:text-slate-100">No documents match this view</p>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {tab === 'all' ? 'Upload a file above to get started.' : 'Switch tabs or clear your search filter.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-5 py-3">Document</th>
                  <th className="px-5 py-3 hidden md:table-cell">Metadata</th>
                  <th className="px-5 py-3 hidden lg:table-cell text-right">Words</th>
                  <th className="px-5 py-3 hidden sm:table-cell text-right">Updated</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredDocs.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="px-5 py-3.5">
                      <button
                        type="button"
                        onClick={() => navigate(`/documents/${d.id}`)}
                        className="text-left group flex items-start gap-2.5"
                      >
                        <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate max-w-xs">
                            {d.title}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xs">
                            {d.fileName} · v{d.version}
                          </div>
                        </div>
                      </button>
                    </td>
                    <td className="px-5 py-3.5 hidden md:table-cell text-xs text-slate-500 dark:text-slate-400">
                      {d.folder} · {d.classification} · {d.language.toUpperCase()}{d.ocrApplied ? ' · OCR' : ''}
                    </td>
                    <td className="px-5 py-3.5 hidden lg:table-cell text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {d.wordCount.toLocaleString()}
                      <span className="text-xs text-slate-400 block">{formatBytes(d.sizeBytes)}</span>
                    </td>
                    <td className="px-5 py-3.5 hidden sm:table-cell text-right tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatTimestamp(d.updatedAt || d.createdAt)}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-1">
                        {!d.isTrashed ? (
                          <>
                            <button
                              type="button"
                              onClick={() => navigate(`/chat?doc=${d.id}`)}
                              title="Chat with document"
                              className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <MessageSquare className="w-4 h-4" />
                            </button>
                            {d.ownerId === user?.uid && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void toggleFavorite(d)}
                                  title="Toggle favorite"
                                  className={`p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 ${
                                    d.isFavorite ? 'text-amber-500' : 'text-slate-400 hover:text-amber-500'
                                  }`}
                                >
                                  <Star className="w-4 h-4" fill={d.isFavorite ? 'currentColor' : 'none'} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void toggleArchive(d)}
                                  title={d.isArchived ? 'Unarchive' : 'Archive'}
                                  className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <Archive className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void moveToTrash(d)}
                                  title="Move to trash"
                                  className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => void restoreFromTrash(d)}
                              title="Restore"
                              className="p-1.5 rounded-md text-slate-500 hover:text-emerald-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void permanentDelete(d)}
                              title="Delete permanently"
                              className="p-1.5 rounded-md text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {hasMore && (
              <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-center">
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  {loadingMore ? 'Loading more...' : 'Load more documents'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
