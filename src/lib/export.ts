import './nativeBridge';

export function downloadFile(content: string, fileName: string, mimeType = 'text/plain;charset=utf-8'): void {
  if (typeof window !== 'undefined' && window.DocsMindDownloads?.saveTextFile) {
    window.DocsMindDownloads.saveTextFile(content, fileName, mimeType);
    return;
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function exportAsMarkdown(title: string, body: string): void {
  const safe = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60) || 'documind-export';
  downloadFile(`# ${title}\n\n${body}\n`, `${safe}.md`, 'text/markdown;charset=utf-8');
}

export function exportAsText(title: string, body: string): void {
  const safe = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60) || 'documind-export';
  downloadFile(`${title}\n${'='.repeat(Math.min(title.length, 60))}\n\n${body}\n`, `${safe}.txt`, 'text/plain;charset=utf-8');
}

export function exportAsJson(fileName: string, data: unknown): void {
  downloadFile(JSON.stringify(data, null, 2), `${fileName}.json`, 'application/json;charset=utf-8');
}

export function exportAsCsv(fileName: string, headers: string[], rows: Array<Array<string | number>>): void {
  const escape = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))];
  downloadFile(lines.join('\n'), `${fileName}.csv`, 'text/csv;charset=utf-8');
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatTimestamp(ts: unknown): string {
  if (!ts) return 'Just now';
  const maybe = ts as { toDate?: () => Date; seconds?: number };
  let date: Date | null = null;
  if (typeof maybe.toDate === 'function') date = maybe.toDate();
  else if (typeof maybe.seconds === 'number') date = new Date(maybe.seconds * 1000);
  else if (ts instanceof Date) date = ts;
  else if (typeof ts === 'string' || typeof ts === 'number') date = new Date(ts);
  if (!date || Number.isNaN(date.getTime())) return 'Recent';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
