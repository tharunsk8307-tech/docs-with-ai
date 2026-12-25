import {
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
} from 'firebase/auth';
import { auth } from './firebase';

/**
 * Google Drive OAuth scopes configured via AI Studio OAuth setup.
 * Keep in sync with the applet OAuth configuration.
 */
export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.activity',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/drive.apps.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.install',
  'https://www.googleapis.com/auth/drive.meet.readonly',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.photos.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
] as const;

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
  constructor(message = 'Your Google Drive session has expired. Please reconnect Google Drive.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

// Strictly in-memory OAuth access token cache (never stored in localStorage/sessionStorage).
let cachedDriveAccessToken: string | null = null;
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

function buildDriveProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({ prompt: 'consent select_account' });
  return provider;
}

/**
 * Prompts the user via Google OAuth popup (reusing the existing Firebase app/auth)
 * and stores the resulting short-lived OAuth access token strictly in memory.
 */
export async function connectGoogleDrive(): Promise<string> {
  const provider = buildDriveProvider();
  const currentUser = auth.currentUser;
  const hasGoogleLinked = Boolean(
    currentUser?.providerData.some((p) => p.providerId === 'google.com')
  );

  let result;
  if (currentUser && hasGoogleLinked) {
    result = await reauthenticateWithPopup(currentUser, provider);
  } else if (currentUser) {
    try {
      result = await linkWithPopup(currentUser, provider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/credential-already-in-use' || code === 'auth/provider-already-linked') {
        result = await signInWithPopup(auth, provider);
      } else {
        throw err;
      }
    }
  } else {
    result = await signInWithPopup(auth, provider);
  }

  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;
  if (!accessToken) {
    throw new Error('Google Drive access token was not returned. Please grant Drive permission and retry.');
  }

  setDriveAccessToken(accessToken);
  return accessToken;
}

async function driveFetch(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    clearDriveAccessToken();
    throw new DriveAuthError();
  }
  return res;
}

async function readDriveError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: { message?: string } };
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
