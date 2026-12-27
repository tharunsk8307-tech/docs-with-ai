/**
 * TypeScript bridge declarations injected by the DocsMind AI Android app.
 * - DocsMindNativeAuth: Credential Manager Google Sign-In bridge (ID token only).
 * - DocsMindNativeDrive: Origin-locked Chromium WebMessageListener injected ONLY into our
 *   exact allowlisted HTTPS app origins for native Google Drive OAuth access tokens.
 * In regular web browsers these globals are undefined and standard web OAuth APIs are used.
 */
export interface DocsMindNativeAuthBridge {
  requestGoogleSignIn: () => void;
  clearGoogleSession: () => void;
}

export interface DocsMindNativeDriveBridge {
  postMessage: (message: string) => void;
  addEventListener: (type: 'message', listener: (event: MessageEvent<string>) => void) => void;
  removeEventListener: (type: 'message', listener: (event: MessageEvent<string>) => void) => void;
}

export interface DocsMindDownloadsBridge {
  saveTextFile: (content: string, fileName: string, mimeType: string) => void;
}

export interface DocsMindPrintBridge {
  printPage: () => void;
}

export interface NativeDriveAuthResponse {
  ok: boolean;
  accessToken?: string;
  grantedScopes?: string[];
  errorCode?: string;
  errorMessage?: string;
  requestId?: string;
}

export const NATIVE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
] as const;

declare global {
  interface Window {
    DocsMindNativeAuth?: DocsMindNativeAuthBridge;
    DocsMindNativeDrive?: DocsMindNativeDriveBridge;
    DocsMindDownloads?: DocsMindDownloadsBridge;
    DocsMindPrint?: DocsMindPrintBridge;
    __documindOnNativeGoogleToken?: (idToken: string | null, errorMessage?: string | null) => void;
  }
}

export function isAndroidAppWebView(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.DocsMindNativeAuth || window.DocsMindNativeDrive);
}

export function hasNativeDriveBridge(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.DocsMindNativeDrive &&
      typeof window.DocsMindNativeDrive.postMessage === 'function' &&
      typeof window.DocsMindNativeDrive.addEventListener === 'function'
  );
}

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `dm_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function sendDriveBridgeRequest(
  payload: Record<string, unknown>,
  timeoutMs: number
): Promise<NativeDriveAuthResponse> {
  const bridge = typeof window !== 'undefined' ? window.DocsMindNativeDrive : undefined;
  if (!bridge || typeof bridge.postMessage !== 'function') {
    return Promise.resolve({
      ok: false,
      errorCode: 'drive/bridge-unavailable',
      errorMessage: 'Native Google Drive bridge is not available in this app version.',
    });
  }

  const requestId = createRequestId();

  return new Promise<NativeDriveAuthResponse>((resolve) => {
    let settled = false;

    const cleanup = () => {
      window.clearTimeout(timer);
      try {
        bridge.removeEventListener('message', handleMessage);
      } catch {
        // Ignore teardown errors if the WebView bridge was detached.
      }
    };

    const finish = (response: NativeDriveAuthResponse) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(response);
    };

    const handleMessage = (event: MessageEvent<string>) => {
      if (typeof event.data !== 'string') return;
      let parsed: NativeDriveAuthResponse;
      try {
        parsed = JSON.parse(event.data) as NativeDriveAuthResponse;
      } catch {
        return;
      }
      if (parsed.requestId !== requestId) return;
      finish(parsed);
    };

    const timer = window.setTimeout(() => {
      finish({
        ok: false,
        errorCode: 'drive/timeout',
        errorMessage: 'Google Drive authorization timed out. Please try again.',
      });
    }, timeoutMs);

    try {
      bridge.addEventListener('message', handleMessage);
      bridge.postMessage(JSON.stringify({ ...payload, requestId }));
    } catch {
      finish({
        ok: false,
        errorCode: 'drive/bridge-error',
        errorMessage: 'Unable to communicate with the Android app for Google Drive access.',
      });
    }
  });
}

/**
 * Requests a Google Drive OAuth access token natively from Play Services AuthorizationClient.
 * Never logs or persists the returned access token.
 */
export function requestNativeDriveToken(options?: {
  forceRefresh?: boolean;
  accountEmail?: string;
}): Promise<NativeDriveAuthResponse> {
  const timeoutMs = options?.forceRefresh ? 45_000 : 120_000;
  return sendDriveBridgeRequest(
    {
      action: 'authorize',
      forceRefresh: Boolean(options?.forceRefresh),
      ...(options?.accountEmail ? { accountEmail: options.accountEmail } : {}),
    },
    timeoutMs
  );
}

/**
 * Clears the cached Drive access token and revokes Drive scopes natively inside Play Services.
 */
export function disconnectNativeDrive(): Promise<NativeDriveAuthResponse> {
  return sendDriveBridgeRequest({ action: 'disconnect' }, 15_000);
}
