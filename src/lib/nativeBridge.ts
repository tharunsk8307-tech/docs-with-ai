/**
 * Optional TypeScript bridge declarations injected by the DocsMind AI Android app.
 * In regular web browsers these globals are undefined and standard web APIs are used.
 */
export interface DocsMindNativeAuthBridge {
  requestGoogleSignIn: () => void;
  clearGoogleSession: () => void;
}

export interface DocsMindDownloadsBridge {
  saveTextFile: (content: string, fileName: string, mimeType: string) => void;
}

export interface DocsMindPrintBridge {
  printPage: () => void;
}

declare global {
  interface Window {
    DocsMindNativeAuth?: DocsMindNativeAuthBridge;
    DocsMindDownloads?: DocsMindDownloadsBridge;
    DocsMindPrint?: DocsMindPrintBridge;
    __documindOnNativeGoogleToken?: (idToken: string | null, errorMessage?: string | null) => void;
  }
}

export function isAndroidAppWebView(): boolean {
  return typeof window !== 'undefined' && Boolean(window.DocsMindNativeAuth);
}
