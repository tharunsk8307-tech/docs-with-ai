import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Folder,
  FileText,
  FileSpreadsheet,
  Presentation,
  Image as ImageIcon,
  File as FileIcon,
  Search,
  RefreshCw,
  FolderPlus,
  Upload,
  Download,
  Pencil,
  Trash2,
  ChevronRight,
  Star,
  AlertCircle,
  Loader2,
  Unplug,
  HardDrive,
  ExternalLink,
  Copy,
  X,
} from 'lucide-react';
import { useToast } from '../components/Toast';
import { listUserDocuments, logUsage, saveDocumentWithChunks } from '../lib/db';
import { formatBytes } from '../lib/export';
import {
  canImportDriveItem,
  clearDriveAccessToken,
  connectGoogleDrive,
  createDriveFolder,
  deleteOrTrashDriveFile,
  downloadDriveItemAsFile,
  DRIVE_FOLDER_MIME,
  DriveAuthError,
  DriveConnectError,
  getDriveAccessToken,
  getDriveFileTypeLabel,
  GOOGLE_DOC_MIME,
  GOOGLE_SHEET_MIME,
  GOOGLE_SLIDE_MIME,
  isEmbeddedInIframe,
  listDriveFiles,
  renameDriveFile,
  subscribeDriveToken,
  uploadFileToDrive,
  type DriveCategory,
  type DriveFileItem,
} from '../lib/googleDrive';
import { isAndroidAppWebView } from '../lib/nativeBridge';
import type { DocumentRecord } from '../types';

interface FolderCrumb {
  id: string;
  name: string;
}

type ConfirmAction =
  | { kind: 'trash'; item: DriveFileItem }
  | { kind: 'delete'; item: DriveFileItem }
  | { kind: 'rename'; item: DriveFileItem; newName: string }
  | { kind: 'create_folder'; name: string };

const CATEGORY_TABS: Array<{ id: DriveCategory; label: string }> = [
  { id: 'all', label: 'All files' },
  { id: 'docs', label: 'Docs & PDFs' },
  { id: 'sheets', label: 'Sheets' },
  { id: 'slides', label: 'Slides' },
  { id: 'images', label: 'Images' },
  { id: 'folders', label: 'Folders' },
  { id: 'starred', label: 'Starred' },
];

function DriveItemIcon({ mimeType }: { mimeType: string }) {
  if (mimeType === DRIVE_FOLDER_MIME) {
    return <Folder className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />;
  }
  if (mimeType === GOOGLE_SHEET_MIME || mimeType.includes('spreadsheet') || mimeType === 'text/csv') {
    return <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />;
  }
  if (mimeType === GOOGLE_SLIDE_MIME || mimeType.includes('presentation')) {
    return <Presentation className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />;
  }
  if (mimeType.startsWith('image/')) {
    return <ImageIcon className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />;
  }
  if (
    mimeType === 'application/pdf' ||
    mimeType === GOOGLE_DOC_MIME ||
    mimeType.includes('wordprocessingml') ||
    mimeType === 'text/plain' ||
    mimeType === 'text/markdown'
  ) {
    return <FileText className="w-5 h-5 text-slate-600 dark:text-slate-300 shrink-0" />;
  }
  return <FileIcon className="w-5 h-5 text-slate-500 dark:text-slate-400 shrink-0" />;
}

export function GoogleDrivePage() {
  const { showToast } = useToast();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [token, setToken] = useState<string | null>(() => getDriveAccessToken());
  const [connecting, setConnecting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authErrorCode, setAuthErrorCode] = useState<string | null>(null);
  const isNativeWebView = isAndroidAppWebView();
  const inIframe = isEmbeddedInIframe();
  const currentPageUrl = typeof window !== 'undefined' ? window.location.href : '';

  const [breadcrumbs, setBreadcrumbs] = useState<FolderCrumb[]>([{ id: 'root', name: 'My Drive' }]);
  const [category, setCategory] = useState<DriveCategory>('all');
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');

  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [importingId, setImportingId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [libraryDocs, setLibraryDocs] = useState<DocumentRecord[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(false);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1];

  useEffect(() => {
    return subscribeDriveToken((nextToken) => {
      setToken(nextToken);
    });
  }, []);

  const loadFiles = useCallback(
    async (opts?: { pageToken?: string; append?: boolean; overrideToken?: string }) => {
      const activeToken = opts?.overrideToken ?? token;
      if (!activeToken) return;

      if (opts?.append) setLoadingMore(true);
      else setLoading(true);
      setFetchError(null);

      try {
        const result = await listDriveFiles({
          token: activeToken,
          folderId: currentFolder.id,
          search: activeSearch,
          category,
          pageToken: opts?.pageToken,
        });
        setFiles((prev) => (opts?.append ? [...prev, ...result.files] : result.files));
        setNextPageToken(result.nextPageToken);
      } catch (err) {
        if (err instanceof DriveAuthError) {
          setAuthError(err.message);
          setFiles([]);
          setNextPageToken(undefined);
        } else {
          setFetchError(err instanceof Error ? err.message : 'Unable to load Google Drive files.');
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [token, currentFolder.id, activeSearch, category]
  );

  useEffect(() => {
    if (token) {
      void loadFiles();
    }
  }, [token, currentFolder.id, activeSearch, category, loadFiles]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(currentPageUrl);
      showToast('Link copied. Open it in Chrome or your browser to connect Google Drive.', 'success');
    } catch {
      showToast('Copy this URL from your address bar and open it in your browser.', 'info');
    }
  };

  const handleConnect = () => {
    if (isNativeWebView) {
      setAuthErrorCode('drive/native-webview-unsupported');
      setAuthError('Open in browser to connect Drive');
      return;
    }

    // Call connectGoogleDrive synchronously inside the click gesture (no await before popup).
    setConnecting(true);
    setAuthError(null);
    setAuthErrorCode(null);
    setFetchError(null);

    connectGoogleDrive()
      .then((nextToken) => {
        setToken(nextToken);
        showToast('Connected to Google Drive.', 'success');
      })
      .catch((err: unknown) => {
        if (err instanceof DriveConnectError) {
          setAuthErrorCode(err.code);
          setAuthError(err.message);
        } else {
          const code = (err as { code?: string })?.code || 'unknown';
          const msg = err instanceof Error ? err.message : 'Unable to connect to Google Drive.';
          console.error('[GoogleDrive Connect Error]', { code, msg });
          setAuthErrorCode(code);
          setAuthError(msg);
        }
      })
      .finally(() => {
        setConnecting(false);
      });
  };

  const handleDisconnect = () => {
    clearDriveAccessToken();
    setToken(null);
    setFiles([]);
    setNextPageToken(undefined);
    setBreadcrumbs([{ id: 'root', name: 'My Drive' }]);
    setActiveSearch('');
    setSearchInput('');
    showToast('Disconnected Google Drive session.', 'info');
  };

  const handleOpenFolder = (folder: DriveFileItem) => {
    setActiveSearch('');
    setSearchInput('');
    setCategory('all');
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const handleBreadcrumbClick = (index: number) => {
    setActiveSearch('');
    setSearchInput('');
    setBreadcrumbs((prev) => prev.slice(0, index + 1));
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveSearch(searchInput.trim());
  };

  const handleImportToDocsMind = async (item: DriveFileItem) => {
    if (!token) return;
    setImportingId(item.id);
    try {
      const downloaded = await downloadDriveItemAsFile(token, item);
      const formData = new FormData();
      formData.append('file', downloaded);
      formData.append('languageHint', 'auto');

      const res = await fetch('/api/documents/extract', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Failed to process "${item.name}".`);
      }

      const newId = await saveDocumentWithChunks(
        {
          title: item.name.replace(/\.[^.]+$/, ''),
          fileName: data.fileName || downloaded.name,
          mimeType: data.mimeType || downloaded.type,
          sizeBytes: data.sizeBytes || downloaded.size,
          pageCount: data.pageCount || 1,
          folder: 'Google Drive',
          tags: ['google-drive'],
          language: data.language || 'en',
          isFavorite: false,
          isArchived: false,
          isTrashed: false,
          status: 'ready',
          summary: data.summary || '',
          extractedText: data.extractedText || '',
          wordCount: data.wordCount || 0,
          sharedWithEmails: [],
          version: 1,
          checksum: data.checksum || '',
          ocrApplied: Boolean(data.ocrApplied),
          classification: data.classification || 'Google Drive Import',
        },
        data.chunks || []
      );

      await logUsage(
        data.ocrApplied ? 'ocr' : 'rag',
        data.model || 'gemini-3.5-flash-lite',
        data.tokensEstimated || 300,
        data.latencyMs || 500
      );

      showToast(`Imported "${item.name}" into DocsMind AI.`, 'success');
      navigate(`/documents/${newId}`);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        setAuthError(err.message);
      } else {
        showToast(err instanceof Error ? err.message : 'Import failed.', 'error');
      }
    } finally {
      setImportingId(null);
    }
  };

  const handleUploadToDrive = async (fileList: FileList | null) => {
    if (!token || !fileList || fileList.length === 0) return;
    setUploading(true);
    try {
      for (let i = 0; i < fileList.length; i++) {
        await uploadFileToDrive(token, fileList[i], currentFolder.id);
      }
      showToast(`Uploaded ${fileList.length} file(s) to ${currentFolder.name}.`, 'success');
      await loadFiles();
    } catch (err) {
      if (err instanceof DriveAuthError) {
        setAuthError(err.message);
      } else {
        showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const openExportModal = async () => {
    setShowExportModal(true);
    setLoadingLibrary(true);
    try {
      const docs = await listUserDocuments(false);
      setLibraryDocs(docs);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load workspace documents.', 'error');
    } finally {
      setLoadingLibrary(false);
    }
  };

  const handleExportDocToDrive = async (docItem: DocumentRecord) => {
    if (!token) return;
    setBusyAction(true);
    try {
      const safeName = docItem.title.replace(/[^a-zA-Z0-9._ -]/g, '').trim() || 'documind-document';
      const content = [
        `# ${docItem.title}`,
        '',
        docItem.summary ? `## Summary\n\n${docItem.summary}\n` : '',
        '## Extracted Text',
        '',
        docItem.extractedText || 'No extracted text available.',
      ]
        .filter(Boolean)
        .join('\n');
      const file = new File([content], `${safeName}.md`, { type: 'text/markdown' });
      await uploadFileToDrive(token, file, currentFolder.id);
      showToast(`Saved "${safeName}.md" to ${currentFolder.name}.`, 'success');
      setShowExportModal(false);
      await loadFiles();
    } catch (err) {
      if (err instanceof DriveAuthError) {
        setShowExportModal(false);
        setAuthError(err.message);
      } else {
        showToast(err instanceof Error ? err.message : 'Failed to save document to Google Drive.', 'error');
      }
    } finally {
      setBusyAction(false);
    }
  };

  const executeConfirmAction = async () => {
    if (!token || !confirmAction) return;
    setBusyAction(true);
    try {
      if (confirmAction.kind === 'create_folder') {
        if (!confirmAction.name.trim()) {
          showToast('Please enter a folder name.', 'error');
          setBusyAction(false);
          return;
        }
        await createDriveFolder(token, confirmAction.name, currentFolder.id);
        showToast(`Created folder "${confirmAction.name.trim()}".`, 'success');
      } else if (confirmAction.kind === 'rename') {
        if (!confirmAction.newName.trim()) {
          showToast('Please enter a valid file name.', 'error');
          setBusyAction(false);
          return;
        }
        await renameDriveFile(token, confirmAction.item.id, confirmAction.newName);
        showToast(`Renamed to "${confirmAction.newName.trim()}".`, 'success');
      } else if (confirmAction.kind === 'trash') {
        await deleteOrTrashDriveFile(token, confirmAction.item.id, false);
        showToast(`Moved "${confirmAction.item.name}" to Google Drive Trash.`, 'success');
      } else if (confirmAction.kind === 'delete') {
        await deleteOrTrashDriveFile(token, confirmAction.item.id, true);
        showToast(`Permanently deleted "${confirmAction.item.name}".`, 'success');
      }
      setConfirmAction(null);
      await loadFiles();
    } catch (err) {
      if (err instanceof DriveAuthError) {
        setConfirmAction(null);
        setAuthError(err.message);
      } else {
        showToast(err instanceof Error ? err.message : 'Google Drive action failed.', 'error');
      }
    } finally {
      setBusyAction(false);
    }
  };

  // Signed-out / Drive-disconnected view
  if (!token) {
    return (
      <div className="max-w-2xl mx-auto py-8 sm:py-14">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 sm:p-10 space-y-6 text-center">
          <div className="w-14 h-14 mx-auto rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center">
            <HardDrive className="w-7 h-7 text-blue-600 dark:text-blue-400" />
          </div>

          <div className="space-y-2">
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Connect Google Drive
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
              Browse your Google Drive files, import PDFs, Docs, Sheets, Slides, and images straight into DocsMind AI for chat and OCR, and save workspace exports back to Drive.
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300 text-left flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p>{authError}</p>
                {authErrorCode && (
                  <p className="text-xs font-mono opacity-80 break-all">
                    Error code: {authErrorCode}
                  </p>
                )}
              </div>
            </div>
          )}

          {isNativeWebView ? (
            <div className="space-y-4">
              <div
                role="status"
                className="p-4 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-sm text-amber-900 dark:text-amber-200 text-left space-y-1.5"
              >
                <p className="font-semibold">Open in browser to connect Drive</p>
                <p className="text-xs leading-relaxed opacity-90">
                  The Android app WebView cannot open Google OAuth popups and only receives a sign-in ID token, not a Google Drive access token. Open DocsMind AI in Chrome or another mobile browser to connect Google Drive.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <a
                  href={currentPageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium text-sm transition-colors"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Open in browser</span>
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-medium text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <Copy className="w-4 h-4" />
                  <span>Copy link</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3">
              {inIframe && (
                <div className="w-full p-3 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-xs text-blue-900 dark:text-blue-200 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span>
                    You are viewing DocsMind AI inside an embedded preview frame, where Google OAuth popups may close early. For the most reliable Drive connection, open this page in a new tab.
                  </span>
                  <a
                    href={currentPageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open in new tab</span>
                  </a>
                </div>
              )}

              <button
                type="button"
                onClick={handleConnect}
                disabled={connecting}
                className="inline-flex items-center justify-center gap-3 px-6 py-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-medium text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-60 shadow-xs"
              >
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>{connecting ? 'Connecting...' : 'Sign in with Google'}</span>
              </button>

              {authErrorCode === 'auth/popup-closed-by-user' && inIframe && (
                <a
                  href={currentPageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open in new tab to connect Google Drive</span>
                </a>
              )}

              <p className="text-xs text-slate-500 dark:text-slate-400">
                Access tokens are kept in memory only and cleared automatically when you sign out.
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Google Drive
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Import files into DocsMind AI, organize folders, or save workspace summaries to Drive.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => void handleUploadToDrive(e.target.files)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            {uploading ? 'Uploading...' : 'Upload file'}
          </button>
          <button
            type="button"
            onClick={() => void openExportModal()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Save from library
          </button>
          <button
            type="button"
            onClick={() => setConfirmAction({ kind: 'create_folder', name: '' })}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <FolderPlus className="w-4 h-4" />
            New folder
          </button>
          <button
            type="button"
            onClick={handleDisconnect}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            title="Disconnect Google Drive"
          >
            <Unplug className="w-4 h-4" />
            Disconnect
          </button>
        </div>
      </div>

      {/* Inline Search + Breadcrumbs */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <nav aria-label="Google Drive folders" className="flex items-center flex-wrap gap-1 text-sm min-w-0">
            {breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={`${crumb.id}-${idx}`}>
                {idx > 0 && <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />}
                <button
                  type="button"
                  onClick={() => handleBreadcrumbClick(idx)}
                  className={`px-2 py-1 rounded-md truncate max-w-[180px] transition-colors ${
                    idx === breadcrumbs.length - 1
                      ? 'font-semibold text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {crumb.name}
                </button>
              </React.Fragment>
            ))}
          </nav>

          <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search Google Drive..."
                className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadFiles()}
              aria-label="Refresh Drive files"
              className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </form>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {CATEGORY_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setCategory(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                category === t.id
                  ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Fetch error banner */}
      {fetchError && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300 flex items-center justify-between gap-4"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {fetchError}
          </span>
          <button
            type="button"
            onClick={() => void loadFiles()}
            className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {/* Files Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="px-5 py-4 flex items-center gap-4 animate-pulse">
                <div className="w-5 h-5 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="flex-1 h-4 rounded bg-slate-200 dark:bg-slate-800 max-w-sm" />
                <div className="w-16 h-4 rounded bg-slate-200 dark:bg-slate-800 hidden sm:block" />
                <div className="w-24 h-4 rounded bg-slate-200 dark:bg-slate-800 hidden md:block" />
              </div>
            ))}
          </div>
        ) : files.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-2">
            <Folder className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No files found
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {activeSearch
                ? `No Google Drive items match "${activeSearch}".`
                : 'This folder is empty. Upload a file or save a document from your DocsMind AI library.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="text-left px-5 py-3">Name</th>
                  <th className="text-left px-4 py-3 hidden sm:table-cell">Type</th>
                  <th className="text-left px-4 py-3 hidden md:table-cell">Size</th>
                  <th className="text-left px-4 py-3 hidden lg:table-cell">Modified</th>
                  <th className="text-right px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {files.map((item) => {
                  const isFolder = item.mimeType === DRIVE_FOLDER_MIME;
                  const importable = canImportDriveItem(item);
                  const isImporting = importingId === item.id;
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-5 py-3.5 max-w-[320px]">
                        {isFolder ? (
                          <button
                            type="button"
                            onClick={() => handleOpenFolder(item)}
                            className="flex items-center gap-3 text-left font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 w-full min-w-0"
                          >
                            <DriveItemIcon mimeType={item.mimeType} />
                            <span className="truncate">{item.name}</span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-3 min-w-0">
                            <DriveItemIcon mimeType={item.mimeType} />
                            <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {item.name}
                            </span>
                            {item.starred && <Star className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400 hidden sm:table-cell whitespace-nowrap">
                        {getDriveFileTypeLabel(item.mimeType)}
                      </td>
                      <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400 hidden md:table-cell whitespace-nowrap">
                        {isFolder || !item.size ? '—' : formatBytes(Number(item.size))}
                      </td>
                      <td className="px-4 py-3.5 text-slate-500 dark:text-slate-400 hidden lg:table-cell whitespace-nowrap">
                        {item.modifiedTime
                          ? new Date(item.modifiedTime).toLocaleDateString(undefined, {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })
                          : '—'}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center justify-end gap-1.5">
                          {importable && (
                            <button
                              type="button"
                              onClick={() => void handleImportToDocsMind(item)}
                              disabled={isImporting}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-60 whitespace-nowrap"
                            >
                              {isImporting ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              {isImporting ? 'Importing...' : 'Import'}
                            </button>
                          )}
                          {item.webViewLink && (
                            <a
                              href={item.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Open ${item.name} in Google Drive`}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmAction({ kind: 'rename', item, newName: item.name })
                            }
                            aria-label={`Rename ${item.name}`}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmAction({ kind: 'trash', item })}
                            aria-label={`Move ${item.name} to Trash`}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {nextPageToken && !loading && (
          <div className="p-4 border-t border-slate-100 dark:border-slate-800 text-center">
            <button
              type="button"
              onClick={() => void loadFiles({ pageToken: nextPageToken, append: true })}
              disabled={loadingMore}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
            >
              {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
              Load more
            </button>
          </div>
        )}
      </div>

      {/* Explicit Confirmation Modal for Create Folder, Rename, Trash, Delete */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                {confirmAction.kind === 'create_folder' && 'Create Google Drive folder'}
                {confirmAction.kind === 'rename' && 'Rename Google Drive item'}
                {confirmAction.kind === 'trash' && 'Move file to Google Drive Trash?'}
                {confirmAction.kind === 'delete' && 'Permanently delete file?'}
              </h3>
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                aria-label="Close dialog"
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {confirmAction.kind === 'create_folder' && (
              <div className="space-y-2">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  This creates a new folder inside <span className="font-medium">{currentFolder.name}</span>.
                </p>
                <input
                  type="text"
                  autoFocus
                  value={confirmAction.name}
                  onChange={(e) => setConfirmAction({ ...confirmAction, name: e.target.value })}
                  placeholder="Folder name"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {confirmAction.kind === 'rename' && (
              <div className="space-y-2">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Rename <span className="font-medium">{confirmAction.item.name}</span> in Google Drive.
                </p>
                <input
                  type="text"
                  autoFocus
                  value={confirmAction.newName}
                  onChange={(e) => setConfirmAction({ ...confirmAction, newName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {confirmAction.kind === 'trash' && (
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Are you sure you want to move <span className="font-medium text-slate-900 dark:text-white">"{confirmAction.item.name}"</span> to your Google Drive Trash?
              </p>
            )}

            {confirmAction.kind === 'delete' && (
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Permanently delete <span className="font-medium text-slate-900 dark:text-white">"{confirmAction.item.name}"</span> from Google Drive? This action cannot be undone.
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                disabled={busyAction}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeConfirmAction()}
                disabled={busyAction}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-60 ${
                  confirmAction.kind === 'trash' || confirmAction.kind === 'delete'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {busyAction && <Loader2 className="w-4 h-4 animate-spin" />}
                {confirmAction.kind === 'create_folder' && 'Create folder'}
                {confirmAction.kind === 'rename' && 'Confirm rename'}
                {confirmAction.kind === 'trash' && 'Move to Trash'}
                {confirmAction.kind === 'delete' && 'Delete permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export DocsMind AI Document to Google Drive Modal */}
      {showExportModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Save document to Google Drive
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Uploads a Markdown copy (summary + extracted text) to {currentFolder.name}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                aria-label="Close modal"
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {loadingLibrary ? (
              <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading your DocsMind AI documents...
              </div>
            ) : libraryDocs.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No documents in your DocsMind AI library yet.
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {libraryDocs.map((docItem) => (
                  <div
                    key={docItem.id}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {docItem.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {docItem.fileName} · {docItem.wordCount.toLocaleString()} words
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleExportDocToDrive(docItem)}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-60 whitespace-nowrap"
                    >
                      Save
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
