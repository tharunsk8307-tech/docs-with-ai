import {
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
} from 'firebase/auth';
import { auth } from './firebase';
import {
  disconnectNativeDrive,
  hasNativeDriveBridge,
  isAndroidAppWebView,
  NATIVE_DRIVE_SCOPES,
  requestNativeDriveToken,
} from './nativeBridge';

/**
 * Google Drive OAuth scopes:
 * - Browser OAuth popup flow keeps the existing Drive scope configuration untouched.
 * - Android native AuthorizationClient requests drive.readonly + drive.file.
 */
export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
] as const;

export { NATIVE_DRIVE_SCOPES };

export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
export const GOOGLE_DOC_MIME = 'application/vnd.google-apps.document';
export const GOOGLE_SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
export const GOOGLE_SLIDE_MIME = 'application/vnd.google-apps.presentation';

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  starred?: boolean;
  trashed?: boolean;
  webViewLink?: string;
  iconLink?: string;
  parents?: string[];
}

export class DriveAuthError extends Error {
  readonly code: string;

  constructor(
    message = 'Your Google Drive session has expired. Please reconnect Google Drive.',
    code = 'drive/auth-expired'
  ) {
    super(message);
    this.name = 'DriveAuthError';
    this.code = code;
  }
}

export class DriveConnectError extends Error {
  readonly code: string;
  readonly rawMessage?: string;

  constructor(code: string, message: string, rawMessage?: string) {
    super(message);
    this.name = 'DriveConnectError';
    this.code = code;
    this.rawMessage = rawMessage;
  }
}

export function isEmbeddedInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function getLinkedGoogleEmail(): string | undefined {
  const user = auth.currentUser;
  if (!user) return undefined;
  const googleProviderData = user.providerData.find((p) => p.providerId === 'google.com');
  return googleProviderData?.email || undefined;
}

function mapDriveConnectError(err: unknown): DriveConnectError {
  const errObj = err as {
    code?: string;
    message?: string;
    customData?: Record<string, unknown>;
  };
  const code = typeof errObj?.code === 'string' && errObj.code ? errObj.code : 'unknown';
  const rawMessage = err instanceof Error ? err.message : String(err);
  const inIframe = isEmbeddedInIframe();
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  // Log only safe error metadata — never log access tokens or credentials.
  console.error('[GoogleDrive Connect Error]', {
    code,
    host,
    inIframe,
    isAndroidWebView: isAndroidAppWebView(),
    hasNativeDriveBridge: hasNativeDriveBridge(),
  });

  switch (code) {
    case 'auth/popup-blocked':
      return new DriveConnectError(
        code,
        'Your browser blocked the Google permission popup. Allow popups for this site and click "Sign in with Google" again.',
        rawMessage
      );
    case 'auth/popup-closed-by-user':
      return new DriveConnectError(
        code,
        inIframe
          ? 'The Google permission popup closed before completing. Embedded preview iframes often block or interrupt Google OAuth popups — click "Open in new tab" below and connect Drive there.'
          : 'Google permission popup was closed before completing. Please complete the Google sign-in and Drive permission prompts, then try again.',
        rawMessage
      );
    case 'auth/cancelled-popup-request':
      return new DriveConnectError(
        code,
        'Another Google sign-in popup interrupted this request. Wait a moment and click "Sign in with Google" once.',
        rawMessage
      );
    case 'auth/unauthorized-domain':
      return new DriveConnectError(
        code,
        `This domain (${host || 'current domain'}) is not authorized for Google OAuth. Add it in Firebase Console → Authentication → Settings → Authorized domains.`,
        rawMessage
      );
    case 'auth/operation-not-allowed':
      return new DriveConnectError(
        code,
        'Google Sign-In is disabled in Firebase Authentication. Enable it in Firebase Console → Authentication → Sign-in method.',
        rawMessage
      );
    case 'auth/credential-already-in-use':
      return new DriveConnectError(
        code,
        'That Google account is already linked to a different DocsMind account. To avoid switching your signed-in account, choose a different Google account or sign in with that Google account directly.',
        rawMessage
      );
    case 'auth/provider-already-linked':
      return new DriveConnectError(
        code,
        'A Google account is already linked to your profile. Please click "Sign in with Google" again to refresh Drive permission.',
        rawMessage
      );
    case 'auth/user-mismatch': {
      const expected = getLinkedGoogleEmail();
      return new DriveConnectError(
        code,
        expected
          ? `Please select the Google account linked to your profile (${expected}) instead of a different account.`
          : 'Please select the same Google account that is linked to your profile.',
        rawMessage
      );
    }
    case 'auth/email-already-in-use':
      return new DriveConnectError(
        code,
        'That Google email is already used by another account. Please pick a matching Google account to link.',
        rawMessage
      );
    case 'auth/network-request-failed':
    case 'drive/network-error':
      return new DriveConnectError(
        code,
        'Network error while connecting to Google Drive. Check your internet connection and try again.',
        rawMessage
      );
    case 'drive/cancelled':
      return new DriveConnectError(
        code,
        'Google Drive permission request was cancelled. Click "Connect Google Drive" when you are ready.',
        rawMessage
      );
    case 'drive/permission-denied':
      return new DriveConnectError(
        code,
        'Google Drive permission was denied. Please allow access to Google Drive to browse and save files.',
        rawMessage
      );
    case 'drive/developer-error':
      return new DriveConnectError(
        code,
        'Google Drive authorization is not configured properly for this Android build. Verify the package name and SHA-1 certificate in Google Cloud Console.',
        rawMessage
      );
    case 'drive/timeout':
      return new DriveConnectError(
        code,
        'Google Drive authorization timed out. Please try again.',
        rawMessage
      );
    case 'drive/native-update-required':
      return new DriveConnectError(
        code,
        'Please update the DocsMind AI Android app to connect Google Drive directly inside the app.',
        rawMessage
      );
    case 'auth/account-exists-with-different-credential':
      return new DriveConnectError(
        code,
        'An account already exists with the same email under a different sign-in method. Sign in with your existing method first, then connect Google Drive.',
        rawMessage
      );
    case 'auth/internal-error':
      return new DriveConnectError(
        code,
        inIframe
          ? 'Google OAuth encountered an internal error inside the embedded preview frame. Open this app in a new tab and retry.'
          : 'Google OAuth encountered an internal error. Verify your Google Drive API, OAuth consent screen, and authorized domains.',
        rawMessage
      );
    case 'drive/missing-access-token':
      return new DriveConnectError(code, rawMessage, rawMessage);
    default:
      return new DriveConnectError(
        code,
        rawMessage || 'Unable to connect to Google Drive. Please try again.',
        rawMessage
      );
  }
}

// Strictly in-memory OAuth access token cache (never stored in localStorage/sessionStorage or logged).
let cachedDriveAccessToken: string | null = null;
let nativeRefreshInFlight: Promise<string> | null = null;
const tokenListeners = new Set<(token: string | null) => void>();

function setDriveAccessToken(token: string | null) {
  cachedDriveAccessToken = token;
  tokenListeners.forEach((listener) => listener(token));
}

export function getDriveAccessToken(): string | null {
  return cachedDriveAccessToken;
}

export function clearDriveAccessToken(): void {
  setDriveAccessToken(null);
}

export function subscribeDriveToken(listener: (token: string | null) => void): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

// Automatically clear in-memory Drive token when the user signs out.
onAuthStateChanged(auth, (user) => {
  if (!user && cachedDriveAccessToken) {
    setDriveAccessToken(null);
  }
});

function buildDriveProvider(options: { selectAccount: boolean; loginHint?: string }): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = {
    prompt: options.selectAccount ? 'consent select_account' : 'consent',
  };
  if (options.loginHint) {
    params.login_hint = options.loginHint;
  }
  provider.setCustomParameters(params);
  return provider;
}

/**
 * Connects Google Drive:
 * - Inside the DocsMind AI Android app with the native Drive bridge, calls Play Services
 *   AuthorizationClient (drive.readonly + drive.file) via the origin-locked JS bridge.
 * - In browsers, keeps the synchronous Google OAuth popup flow unchanged.
 * Tokens are stored strictly in memory and never logged.
 */
export function connectGoogleDrive(options?: { forceRefresh?: boolean }): Promise<string> {
  if (isAndroidAppWebView()) {
    if (!hasNativeDriveBridge()) {
      return Promise.reject(
        new DriveConnectError(
          'drive/native-update-required',
          'Please update the DocsMind AI Android app to connect Google Drive directly inside the app.'
        )
      );
    }

    const linkedGoogleEmail = getLinkedGoogleEmail();
    return requestNativeDriveToken({
      forceRefresh: Boolean(options?.forceRefresh),
      accountEmail: linkedGoogleEmail,
    }).then((res) => {
      if (res.ok && res.accessToken) {
        setDriveAccessToken(res.accessToken);
        return res.accessToken;
      }
      throw mapDriveConnectError({
        code: res.errorCode || 'drive/unknown-error',
        message: res.errorMessage || 'Unable to connect to Google Drive.',
      });
    });
  }

  const currentUser = auth.currentUser;
  const hasGoogleLinked = Boolean(
    currentUser?.providerData.some((p) => p.providerId === 'google.com')
  );
  const loginHint = hasGoogleLinked ? getLinkedGoogleEmail() : currentUser?.email || undefined;
  const provider = buildDriveProvider({
    selectAccount: !currentUser,
    loginHint,
  });

  // Start the popup synchronously inside the user gesture before any await.
  const popupPromise = currentUser
    ? hasGoogleLinked
      ? reauthenticateWithPopup(currentUser, provider)
      : linkWithPopup(currentUser, provider)
    : signInWithPopup(auth, provider);

  return popupPromise
    .then((result) => {
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const accessToken = credential?.accessToken;
      if (!accessToken) {
        throw new DriveConnectError(
          'drive/missing-access-token',
          'Google Drive access token was not returned. Make sure you check the Google Drive permission box and retry.'
        );
      }
      setDriveAccessToken(accessToken);
      return accessToken;
    })
    .catch((err: unknown) => {
      const code = (err as { code?: string })?.code || '';
      if (currentUser && !hasGoogleLinked && code === 'auth/credential-already-in-use') {
        try {
          const errorCred = GoogleAuthProvider.credentialFromError(
            err as Parameters<typeof GoogleAuthProvider.credentialFromError>[0]
          );
          if (errorCred?.accessToken) {
            setDriveAccessToken(errorCred.accessToken);
            return errorCred.accessToken;
          }
        } catch {
          // Fall through to structured error mapping below
        }
      }
      if (err instanceof DriveConnectError) {
        throw err;
      }
      throw mapDriveConnectError(err);
    });
}

/**
 * Disconnects Google Drive, clearing the in-memory token and (inside the Android app)
 * revoking Drive scopes in Google Play Services.
 */
export async function disconnectGoogleDrive(): Promise<void> {
  clearDriveAccessToken();
  if (hasNativeDriveBridge()) {
    try {
      await disconnectNativeDrive();
    } catch {
      // In-memory token is already cleared; ignore native teardown errors.
    }
  }
}

async function refreshNativeDriveTokenOnce(): Promise<string> {
  if (!hasNativeDriveBridge()) {
    throw new DriveAuthError();
  }
  if (!nativeRefreshInFlight) {
    nativeRefreshInFlight = connectGoogleDrive({ forceRefresh: true }).finally(() => {
      nativeRefreshInFlight = null;
    });
  }
  try {
    return await nativeRefreshInFlight;
  } catch (err) {
    clearDriveAccessToken();
    if (err instanceof DriveConnectError) {
      throw new DriveAuthError(err.message, err.code);
    }
    throw new DriveAuthError();
  }
}

async function driveFetch(
  url: string,
  token: string,
  init: RequestInit = {},
  hasRetried = false
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });

  if (res.status === 401) {
    if (!hasRetried && hasNativeDriveBridge()) {
      const freshToken = await refreshNativeDriveTokenOnce();
      return driveFetch(url, freshToken, init, true);
    }
    clearDriveAccessToken();
    throw new DriveAuthError();
  }

  return res;
}

async function readDriveError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    const reason = data?.error?.errors?.[0]?.reason || '';
    if (res.status === 403 && (reason === 'insufficientPermissions' || reason === 'insufficientFilePermissions')) {
      return 'Permission denied for this file. With DocsMind AI permissions you can view/import all files and edit or delete files created by DocsMind AI.';
    }
    return data?.error?.message || fallback;
  } catch {
    return fallback;
  }
}

export type DriveCategory = 'all' | 'docs' | 'sheets' | 'slides' | 'images' | 'folders' | 'starred';

function escapeDriveQuery(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function listDriveFiles(options: {
  token: string;
  folderId?: string;
  search?: string;
  category?: DriveCategory;
  pageToken?: string;
}): Promise<{ files: DriveFileItem[]; nextPageToken?: string }> {
  const clauses = ['trashed = false'];
  const trimmedSearch = options.search?.trim() || '';
  const category = options.category || 'all';

  if (trimmedSearch) {
    clauses.push(`name contains '${escapeDriveQuery(trimmedSearch)}'`);
  } else if (category !== 'starred') {
    clauses.push(`'${escapeDriveQuery(options.folderId || 'root')}' in parents`);
  }

  if (category === 'docs') {
    clauses.push(
      `(mimeType = 'application/pdf' or mimeType = '${GOOGLE_DOC_MIME}' or mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' or mimeType = 'application/msword' or mimeType = 'text/plain' or mimeType = 'text/markdown')`
    );
  } else if (category === 'sheets') {
    clauses.push(
      `(mimeType = '${GOOGLE_SHEET_MIME}' or mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' or mimeType = 'text/csv')`
    );
  } else if (category === 'slides') {
    clauses.push(
      `(mimeType = '${GOOGLE_SLIDE_MIME}' or mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation')`
    );
  } else if (category === 'images') {
    clauses.push(`mimeType contains 'image/'`);
  } else if (category === 'folders') {
    clauses.push(`mimeType = '${DRIVE_FOLDER_MIME}'`);
  } else if (category === 'starred') {
    clauses.push('starred = true');
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,starred,trashed,webViewLink,iconLink,parents)',
    orderBy: 'folder,modifiedTime desc',
    pageSize: '40',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });
  if (options.pageToken) {
    params.set('pageToken', options.pageToken);
  }

  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, options.token);
  if (!res.ok) {
    throw new Error(await readDriveError(res, 'Failed to list Google Drive files.'));
  }
  const data = (await res.json()) as { files?: DriveFileItem[]; nextPageToken?: string };
  return { files: data.files || [], nextPageToken: data.nextPageToken };
}

export async function createDriveFolder(
  token: string,
  name: string,
  parentId = 'root'
): Promise<DriveFileItem> {
  const res = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,modifiedTime,webViewLink', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: name.trim(),
      mimeType: DRIVE_FOLDER_MIME,
      parents: [parentId],
    }),
  });
  if (!res.ok) {
    throw new Error(await readDriveError(res, 'Failed to create folder in Google Drive.'));
  }
  return (await res.json()) as DriveFileItem;
}

export async function uploadFileToDrive(
  token: string,
  file: File,
  parentId = 'root'
): Promise<DriveFileItem> {
  const metadata = {
    name: file.name,
    parents: [parentId],
  };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', file);

  const res = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink',
    token,
    {
      method: 'POST',
      body: form,
    }
  );
  if (!res.ok) {
    throw new Error(await readDriveError(res, `Failed to upload ${file.name} to Google Drive.`));
  }
  return (await res.json()) as DriveFileItem;
}

export async function renameDriveFile(
  token: string,
  fileId: string,
  newName: string
): Promise<DriveFileItem> {
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,modifiedTime`,
    token,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() }),
    }
  );
  if (!res.ok) {
    throw new Error(await readDriveError(res, 'Failed to rename Google Drive file.'));
  }
  return (await res.json()) as DriveFileItem;
}

export async function deleteOrTrashDriveFile(
  token: string,
  fileId: string,
  permanent = false
): Promise<void> {
  const encodedId = encodeURIComponent(fileId);
  const res = permanent
    ? await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodedId}`, token, {
        method: 'DELETE',
      })
    : await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodedId}`, token, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      });

  if (!res.ok) {
    throw new Error(await readDriveError(res, permanent ? 'Failed to permanently delete file.' : 'Failed to move file to Drive trash.'));
  }
}

export function canImportDriveItem(item: DriveFileItem): boolean {
  if (item.mimeType === DRIVE_FOLDER_MIME) return false;
  if (
    item.mimeType === GOOGLE_DOC_MIME ||
    item.mimeType === GOOGLE_SHEET_MIME ||
    item.mimeType === GOOGLE_SLIDE_MIME
  ) {
    return true;
  }
  const supportedPrefixes = ['text/', 'image/'];
  if (supportedPrefixes.some((p) => item.mimeType.startsWith(p))) return true;
  const supportedMimes = new Set([
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ]);
  return supportedMimes.has(item.mimeType);
}

export async function downloadDriveItemAsFile(token: string, item: DriveFileItem): Promise<File> {
  const encodedId = encodeURIComponent(item.id);
  let url = `https://www.googleapis.com/drive/v3/files/${encodedId}?alt=media`;
  let fileName = item.name;
  let mimeType = item.mimeType;

  if (item.mimeType === GOOGLE_DOC_MIME) {
    mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    url = `https://www.googleapis.com/drive/v3/files/${encodedId}/export?mimeType=${encodeURIComponent(mimeType)}`;
    if (!fileName.toLowerCase().endsWith('.docx')) fileName = `${fileName}.docx`;
  } else if (item.mimeType === GOOGLE_SHEET_MIME) {
    mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    url = `https://www.googleapis.com/drive/v3/files/${encodedId}/export?mimeType=${encodeURIComponent(mimeType)}`;
    if (!fileName.toLowerCase().endsWith('.xlsx')) fileName = `${fileName}.xlsx`;
  } else if (item.mimeType === GOOGLE_SLIDE_MIME) {
    mimeType = 'text/plain';
    url = `https://www.googleapis.com/drive/v3/files/${encodedId}/export?mimeType=${encodeURIComponent(mimeType)}`;
    if (!fileName.toLowerCase().endsWith('.txt')) fileName = `${fileName}.txt`;
  }

  const res = await driveFetch(url, token);
  if (!res.ok) {
    throw new Error(await readDriveError(res, `Unable to download "${item.name}" from Google Drive.`));
  }
  const blob = await res.blob();
  return new File([blob], fileName, { type: blob.type || mimeType });
}

export function getDriveFileTypeLabel(mimeType: string): string {
  if (mimeType === DRIVE_FOLDER_MIME) return 'Folder';
  if (mimeType === GOOGLE_DOC_MIME) return 'Google Doc';
  if (mimeType === GOOGLE_SHEET_MIME) return 'Google Sheet';
  if (mimeType === GOOGLE_SLIDE_MIME) return 'Google Slides';
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType.includes('wordprocessingml') || mimeType === 'application/msword') return 'Word';
  if (mimeType.includes('spreadsheetml') || mimeType === 'application/vnd.ms-excel') return 'Excel';
  if (mimeType === 'text/csv') return 'CSV';
  if (mimeType.startsWith('image/')) return 'Image';
  if (mimeType === 'text/plain') return 'Text';
  if (mimeType === 'text/markdown') return 'Markdown';
  if (mimeType === 'text/html') return 'HTML';
  return 'File';
}
