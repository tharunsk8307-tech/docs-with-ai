import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const rootElement = document.getElementById('root');

function renderStartupError(message: string) {
  if (!rootElement) return;
  const wrapper = document.createElement('div');
  wrapper.style.cssText =
    'min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#f8fafc;color:#0f172a;font-family:system-ui,sans-serif;';
  const card = document.createElement('div');
  card.style.cssText =
    'max-width:440px;width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;text-align:center;';
  const title = document.createElement('h1');
  title.textContent = 'DocuMind AI failed to start';
  title.style.cssText = 'font-size:18px;font-weight:600;margin:0 0 8px;';
  const detail = document.createElement('p');
  detail.textContent = message;
  detail.style.cssText = 'font-size:14px;color:#475569;margin:0 0 16px;word-break:break-word;';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Reload page';
  btn.style.cssText =
    'padding:8px 16px;border-radius:8px;border:none;background:#2563eb;color:#ffffff;font-size:14px;font-weight:500;cursor:pointer;';
  btn.addEventListener('click', () => window.location.reload());
  card.appendChild(title);
  card.appendChild(detail);
  card.appendChild(btn);
  wrapper.appendChild(card);
  rootElement.replaceChildren(wrapper);
}

if (!rootElement) {
  console.error('Root container #root is missing from index.html.');
} else {
  try {
    createRoot(rootElement).render(<App />);
  } catch (err) {
    console.error('Fatal startup error:', err);
    renderStartupError(err instanceof Error ? err.message : 'Unexpected initialization error.');
  }
}

