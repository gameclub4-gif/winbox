import { useState, useRef, useEffect, useCallback, lazy, Suspense } from 'react';
import { useOS } from '../os/OS.jsx';
import { MenuBar, StatusBar, Dialog } from '../os/widgets.jsx';
import Icon from '../os/icons.jsx';
import * as fs from '../os/fs.js';
import { pickLocalFiles } from '../os/localFiles.js';
import { fmtSize } from '../os/actions.js';
import * as SmartTransfer from '../os/smartTransfer.js';
import { pickImageDialog, openTransferHistoryDialog } from '../os/smartTransferUI.jsx';

const PdfViewer = lazy(() => import('../utils/PdfViewer.jsx'));

const BM_KEY = 'win95.bookmarks';
const SEC_KEY = 'win95.browser.security';
const HOME_DISPLAY_URL = 'http://www.google.com?hl=en';

const START_LEFT_LINKS = [
  { title: 'Images', url: 'https://photo.zite.so/' },
  { title: 'Maps', url: 'https://grmagazin.blogspot.com/search/label/WEATHER' },
  { title: 'Play', url: 'https://grmagazin.blogspot.com/search/label/TOOLS' },
  { title: 'Paint', url: 'https://ndraw.base44.app/' },
  { title: 'News', url: 'https://grmagazin.blogspot.com/' },
  { title: 'Gmail', url: 'https://mail.google.com/mail/u/0/#inbox', external: true },
  { title: 'Drive', url: 'https://drive.google.com/drive/', external: true },
  { title: 'More>', url: 'https://grmagazin.blogspot.com/search/label/TOOLS' },
];

const START_RIGHT_LINKS = [
  { title: 'History', url: 'https://grmagazin.blogspot.com/search' },
  { title: 'Apps', url: 'https://grmagazin.blogspot.com/2026/05/50-amazing-free-applications.html' },
];

const DEFAULT_LINKS = [
  { title: 'Images', url: 'https://photo.zite.so/' },
  { title: 'Maps', url: 'https://grmagazin.blogspot.com/search/label/WEATHER' },
  { title: 'Play', url: 'https://grmagazin.blogspot.com/search/label/TOOLS' },
  { title: 'Paint', url: 'https://ndraw.base44.app/' },
  { title: 'News', url: 'https://grmagazin.blogspot.com/' },
  { title: 'Gmail', url: 'https://mail.google.com/mail/u/0/#inbox', external: true },
  { title: 'Drive', url: 'https://drive.google.com/drive/', external: true },
  { title: 'History', url: 'https://grmagazin.blogspot.com/search' },
  { title: 'Apps', url: 'https://grmagazin.blogspot.com/2026/05/50-amazing-free-applications.html' },
];

// Auth-gated apps that require the user's real browser session and strictly disallow iframe embedding
const AUTH_EXTERNAL_HOSTS = ['mail.google.com', 'drive.google.com', 'accounts.google.com', 'docs.google.com'];

// Sites that send X-Frame-Options / CSP frame-ancestors — auto-routed via compatibility proxy in Compatible mode
const FRAME_BLOCKED = [
  'google.com', 'youtube.com', 'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
  'linkedin.com', 'github.com', 'reddit.com', 'amazon.com', 'netflix.com', 'paypal.com',
  'apple.com', 'bing.com', 'duckduckgo.com', 'yahoo.com', 'stackoverflow.com', 'twitch.tv',
  'discord.com', 'tiktok.com', 'whatsapp.com', 'openai.com', 'chatgpt.com', 'microsoft.com',
  'live.com', 'outlook.com', 'spotify.com', 'pinterest.com', 'nasa.gov', 'medium.com',
];

const SECURITY_MODES = [
  { id: 'compatible', label: 'Low (Compatible + Unblock Proxy)', short: 'Compatible' },
  { id: 'standard', label: 'Standard (Balanced)', short: 'Standard' },
  { id: 'strict', label: 'Strict (Sandboxed)', short: 'Strict' },
];

const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const isFrameBlocked = (u) => { const h = host(u); return FRAME_BLOCKED.some((b) => h === b || h.endsWith('.' + b)); };
const isAuthExternal = (u) => { const h = host(u); return AUTH_EXTERNAL_HOSTS.some((b) => h === b || h.endsWith('.' + b)); };
const isPdfUrl = (u) => /\.pdf([?#].*)?$/i.test(u);

function normalize(input) {
  const t = input.trim();
  if (!t) return 'about:home';
  if (/^https?:\/\/(www\.)?google\.com\/?(\?hl=en)?$/i.test(t)) return 'about:home';
  if (/^(about:|blob:|data:|local:)/i.test(t)) return t;
  if (/^https?:\/\//i.test(t)) return t;
  if (/^localhost(:\d+)?([/?#].*)?$/i.test(t)) return 'http://' + t;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/.test(t) && !/\s/.test(t)) return 'https://' + t;
  return 'https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(t);
}

const loadBM = () => { try { return JSON.parse(localStorage.getItem(BM_KEY)) || []; } catch { return []; } };
const loadSec = () => {
  try {
    const v = localStorage.getItem(SEC_KEY);
    return ['compatible', 'standard', 'strict'].includes(v) ? v : 'compatible';
  } catch {
    return 'compatible';
  }
};

function ClassicGoogleLogo() {
  return (
    <svg className="br-google-svg" viewBox="0 0 278 94" role="img" aria-label="Google">
      {/* G */}
      <path
        fill="#4285F4"
        d="M 36 33.5 L 68.7 33.5 C 69.0 35.4 69.1 37.3 69.0 39.2 C 67.9 56.8 53.5 70 36 70 C 17.8 70 3 55.2 3 37 C 3 18.8 17.8 4 36 4 C 45.2 4 53.5 7.7 59.5 13.7 L 52.8 20.4 C 48.5 16.1 42.6 13.4 36 13.4 C 22.9 13.4 12.4 24.0 12.4 37 C 12.4 50.0 22.9 60.6 36 60.6 C 47.6 60.6 56.8 52.5 58.95 42.5 L 36 42.5 Z"
      />
      {/* o (red) */}
      <path
        fill="#EA4335"
        fillRule="evenodd"
        d="M 95 26 A 22 22 0 1 0 95 70 A 22 22 0 1 0 95 26 Z M 95 35.4 A 12.6 12.6 0 1 1 95 60.6 A 12.6 12.6 0 1 1 95 35.4 Z"
      />
      {/* o (yellow) */}
      <path
        fill="#FBBC05"
        fillRule="evenodd"
        d="M 143 26 A 22 22 0 1 0 143 70 A 22 22 0 1 0 143 26 Z M 143 35.4 A 12.6 12.6 0 1 1 143 60.6 A 12.6 12.6 0 1 1 143 35.4 Z"
      />
      {/* g (blue) */}
      <path
        fill="#4285F4"
        fillRule="evenodd"
        d="M 203.2 27.5 L 212.5 27.5 L 212.5 67.5 C 212.5 84.5 202.4 91 190.5 91 C 179.7 91 173.2 84.5 170.8 78.6 L 179.2 75.1 C 180.7 78.7 184.4 82.4 190.5 82.4 C 198.2 82.4 203.1 77.6 203.1 68.4 L 203.1 65.2 L 202.8 65.2 C 200.6 67.9 196.3 70 190.8 70 C 178.9 70 168.5 60.2 168.5 48 C 168.5 35.8 178.9 26 190.8 26 C 196.3 26 200.6 28.2 202.8 30.9 L 203.2 30.9 Z M 190.8 34.8 C 183.9 34.8 178.1 40.5 178.1 48 C 178.1 55.5 183.9 61.2 190.8 61.2 C 197.8 61.2 203.2 55.5 203.2 48 C 203.2 40.5 197.8 34.8 190.8 34.8 Z"
      />
      {/* l (green) */}
      <path fill="#34A853" d="M 218.5 5 H 228 V 69 H 218.5 Z" />
      {/* e (red) */}
      <path
        fill="#EA4335"
        fillRule="evenodd"
        d="M 263.4 55.4 L 271.1 60.5 C 268.6 64.2 262.6 70 253.8 70 C 241.7 70 232.5 60.6 232.5 48 C 232.5 34.9 241.8 26 252.8 26 C 264.1 26 269.7 35.1 271.5 40 L 272.5 42.5 L 243.4 54.5 C 245.6 58.9 249.1 61.2 253.8 61.2 C 258.5 61.2 261.8 58.9 263.4 55.4 Z M 242 47.4 L 261.4 39.3 C 260.3 36.6 257.1 34.6 253.2 34.6 C 248.4 34.6 241.8 38.9 242 47.4 Z"
      />
    </svg>
  );
}

function IeThrobberFlag() {
  return (
    <svg width="20" height="16" viewBox="0 0 20 16" aria-hidden="true">
      <path fill="#ff4d2e" d="M2 3 Q5 1 9 3 L8 8 Q4 6 1 8 Z" />
      <path fill="#7ad12d" d="M10 3.5 Q14 5.5 18 3.5 L17 8.5 Q13 10.5 9 8.5 Z" />
      <path fill="#29a9f5" d="M1 9 Q4 7 8 9 L7 14 Q3 12 0 14 Z" />
      <path fill="#ffd11a" d="M9 9.5 Q13 11.5 17 9.5 L16 14.5 Q12 16 8 14.5 Z" />
    </svg>
  );
}

function IePageIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" style={{ flex: 'none' }}>
      <path fill="#fff" stroke="#404040" d="M2.5 1.5h8l3 3v10h-11z" />
      <path fill="#c0c0c0" d="M10.5 1.5v3h3z" />
      <text x="5" y="12.5" fontSize="9.5" fontWeight="bold" fontStyle="italic" fontFamily="Georgia, serif" fill="#0b61d8">e</text>
    </svg>
  );
}

const IeIco = {
  back: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path fill="currentColor" d="M8 2L1.5 8 8 14v-3.5h6v-5H8z" />
    </svg>
  ),
  fwd: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path fill="currentColor" d="M8 2l6.5 6L8 14v-3.5H2v-5h6z" />
    </svg>
  ),
  stop: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" fill="#d93829" stroke="#5a150e" />
      <path stroke="#fff" strokeWidth="1.8" d="M5.2 5.2l5.6 5.6M10.8 5.2l-5.6 5.6" />
    </svg>
  ),
  refresh: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path fill="#fff" stroke="#505050" d="M3 2h7l3 3v9H3z" />
      <path fill="none" stroke="#188038" strokeWidth="1.6" d="M5.2 7.5A3.2 3.2 0 0 1 11 6.8M10.8 9.8A3.2 3.2 0 0 1 5 10.4" />
      <path fill="#188038" d="M11.6 4.8v2.6H9zM4.4 11.8V9.2H7z" />
    </svg>
  ),
  home: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path fill="#d4b97c" stroke="#404040" d="M3 8v6h10V8L8 3.5z" />
      <path fill="#b84a39" stroke="#404040" d="M1.2 8.2L8 2l6.8 6.2H13L8 3.6 3 8.2z" />
      <rect x="6.5" y="9.5" width="3" height="4.5" fill="#6b4423" />
    </svg>
  ),
  search: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="6.8" cy="6.8" r="4.5" fill="#9bd1ff" stroke="#1b4f9c" strokeWidth="1.2" />
      <circle cx="9.8" cy="9.4" r="3" fill="#fff" fillOpacity=".7" stroke="#222" strokeWidth="1.2" />
      <path stroke="#5a3818" strokeWidth="2" d="M12 11.6l2.6 2.6" />
    </svg>
  ),
  fav: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path fill="#f2cf66" stroke="#7d6418" d="M2 4h4l1.2 1.5H14v8H2z" />
      <path fill="#ffd52e" stroke="#8f6b00" strokeWidth=".7" d="M9 5.5l1 2.2 2.4.3-1.8 1.6.5 2.4-2.1-1.2-2.1 1.2.5-2.4-1.8-1.6 2.4-.3z" />
    </svg>
  ),
  history: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6" fill="#fff" stroke="#404040" />
      <path fill="#2d7a4d" d="M8 8V2.6a5.4 5.4 0 0 1 5.1 3.7z" />
      <path stroke="#000" strokeWidth="1.2" d="M8 4.2V8l2.5 1.8" />
    </svg>
  ),
  file: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path fill="#f7d560" stroke="#7c6318" d="M1.5 3.5h4.5l1.5 1.5h7v8h-13z" />
      <path fill="#fff" stroke="#666" d="M6.5 2.5h5.5v6h-5.5z" />
    </svg>
  ),
  print: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="4" y="2" width="8" height="4" fill="#fff" stroke="#404040" />
      <rect x="2" y="5.5" width="12" height="6" fill="#c0c0c0" stroke="#404040" />
      <rect x="4.5" y="9" width="7" height="5" fill="#fff" stroke="#404040" />
    </svg>
  ),
  go: (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
      <path fill="#28a745" stroke="#145c26" strokeWidth=".8" d="M2 11c0-3.5 2.6-5.5 6.5-5.5H10V3l4.5 4L10 11V8.5H8.5C6.2 8.5 4.8 9.6 4.8 11.8L2 11z" />
    </svg>
  ),
};

export default function Browser({ win, props, active }) {
  const os = useOS();
  const first = props.url ? normalize(props.url) : 'about:home';
  const [h, setH] = useState({ list: [first], i: 0 });
  const url = h.list[h.i];
  const [addr, setAddr] = useState(first === 'about:home' ? HOME_DISPLAY_URL : first);
  const [loading, setLoading] = useState(false);
  const [key, setKey] = useState(0);
  const [bm, setBm] = useState(loadBM);
  const [secLevel, setSecLevel] = useState(loadSec);
  const [proxyOverrides, setProxyOverrides] = useState(() => Object.create(null));
  const [hint, setHint] = useState(true);
  const [q, setQ] = useState('');
  const [localDocs, setLocalDocs] = useState(() => Object.create(null));
  const blobUrls = useRef([]);
  const frameRef = useRef(null);
  const preRef = useRef(null);
  const addrBoxRef = useRef(null);
  const addrInputRef = useRef(null);
  const searchInputRef = useRef(null);
  const lastClickedImgRef = useRef(null);
  const liveRef = useRef({});

  useEffect(() => () => {
    blobUrls.current.forEach((u) => { try { URL.revokeObjectURL(u); } catch { /* ignore */ } });
    blobUrls.current = [];
  }, []);

  useEffect(() => {
    try { localStorage.setItem(SEC_KEY, secLevel); } catch { /* ignore */ }
  }, [secLevel]);

  // Prevent status bar from staying stuck on "Opening ..." if a third-party frame silently stalls
  useEffect(() => {
    if (!loading) return;
    const t = setTimeout(() => setLoading(false), 9000);
    return () => clearTimeout(t);
  }, [loading, key, url]);

  const regBlob = (blob) => {
    const u = URL.createObjectURL(blob);
    blobUrls.current.push(u);
    return u;
  };

  const openBlobInBrowser = useCallback(async (blob, filename, rawHtmlOverride = null) => {
    const ext = fs.ext(filename);
    let kind = 'text';
    let docBlob = blob;
    let text = '';
    let rawHtml = rawHtmlOverride || '';

    // Sniff %PDF- header cleanly even if filename lacks .pdf extension
    let isPdf = ext === 'pdf' || blob.type === 'application/pdf';
    if (!isPdf && blob.size >= 5) {
      try {
        const head = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
        if (head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2d) {
          isPdf = true;
        }
      } catch { /* ignore */ }
    }

    if (isPdf) {
      kind = 'pdf';
      docBlob = blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
    } else if (ext === 'zip') {
      try {
        const { extractHtmlFromZip } = await import('../utils/htmlZip.js');
        const { wrapStandaloneHtml } = await import('../utils/rtf.js');
        const extracted = extractHtmlFromZip(new Uint8Array(await blob.arrayBuffer()), filename);
        rawHtml = extracted.rawHtml || extracted.html;
        const fullHtml = wrapStandaloneHtml(extracted.html, extracted.title);
        docBlob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
        kind = 'html';
      } catch (e) {
        os.msg({ icon: 'error', title: 'WinBox Explorer', text: e.message });
        return;
      }
    } else if (ext === 'rtf' || blob.type === 'application/rtf') {
      const { rtfToHtml, wrapStandaloneHtml } = await import('../utils/rtf.js');
      const htmlBody = rtfToHtml(await blob.text());
      rawHtml = wrapStandaloneHtml(htmlBody, filename);
      docBlob = new Blob([rawHtml], { type: 'text/html;charset=utf-8' });
      kind = 'html';
    } else if (['html', 'htm', 'xhtml', 'mhtml'].includes(ext) || blob.type === 'text/html' || blob.type === 'application/xhtml+xml') {
      kind = 'html';
      rawHtml = rawHtmlOverride ?? await blob.text();
      docBlob = new Blob([rawHtml], { type: 'text/html;charset=utf-8' });
    } else if (ext === 'svg' || blob.type === 'image/svg+xml') {
      kind = 'image';
      docBlob = blob.type === 'image/svg+xml' ? blob : new Blob([blob], { type: 'image/svg+xml' });
    } else if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'avif'].includes(ext) || blob.type?.startsWith('image/')) {
      kind = 'image';
    } else if (['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'].includes(ext) || blob.type?.startsWith('audio/')) {
      kind = 'audio';
    } else if (['mp4', 'webm', 'mov', 'ogv', 'mkv'].includes(ext) || blob.type?.startsWith('video/')) {
      kind = 'video';
    } else {
      const sample = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
      const hasNull = sample.includes(0);
      if (hasNull) {
        kind = 'binary';
      } else {
        kind = 'text';
        text = await blob.text();
      }
    }

    const docUrl = regBlob(docBlob);
    const localKey = `local:${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${filename}`;
    lastClickedImgRef.current = null;
    const entry = {
      kind,
      name: filename,
      mime: docBlob.type || blob.type || 'application/octet-stream',
      size: blob.size,
      blobUrl: docUrl,
      text,
      rawHtml,
      blob: docBlob,
    };
    setLocalDocs((prev) => ({ ...prev, [localKey]: entry }));
    setAddr(`local://${filename}`);
    setLoading(false);
    setHint(false);
    setH((s) => ({ list: [...s.list.slice(0, s.i + 1), localKey], i: s.i + 1 }));
  }, [os]);

  const openRemotePdf = useCallback(async (targetUrl) => {
    setLoading(true);
    try {
      const res = await fetch('/api/browse?url=' + encodeURIComponent(targetUrl));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const rawName = decodeURIComponent(targetUrl.split('?')[0].split('/').pop() || 'document.pdf');
      const filename = rawName.toLowerCase().endsWith('.pdf') ? rawName : rawName + '.pdf';
      await openBlobInBrowser(new Blob([blob], { type: 'application/pdf' }), filename);
    } catch (e) {
      setLoading(false);
      os.msg({ icon: 'error', title: 'WinBox Explorer', text: `Could not open PDF (${e.message}). Try "Open externally".` });
    }
  }, [openBlobInBrowser, os]);

  const receiveTransfer = useCallback(async (transfer) => {
    if (!transfer) return false;
    const base = (transfer.title || 'transfer').replace(/[^\w.-]+/g, '_');
    if (transfer.contentType?.startsWith('image/')) {
      const blob = transfer.payload instanceof Blob
        ? transfer.payload
        : await SmartTransfer.imageSrcToBlob(String(transfer.payload || ''));
      if (!blob) {
        os.msg({ icon: 'error', title: 'WinBox Explorer', text: 'Could not read image payload.' });
        return false;
      }
      const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      const name = /\.(png|jpe?g|webp|gif|svg)$/i.test(transfer.title || '') ? transfer.title : `${base}.${ext}`;
      await openBlobInBrowser(blob, name);
      return true;
    }
    if (transfer.contentType === 'text/html') {
      const raw = String(transfer.payload || '');
      const hasHtmlDoc = /<html[\s>]|<!doctype\s+html/i.test(raw);
      const docStr = hasHtmlDoc
        ? raw
        : `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${base}</title></head><body style="font-family:Arial,sans-serif;padding:16px;">${raw}</body></html>`;
      const name = /\.html?$/i.test(transfer.title || '') ? transfer.title : `${base}.html`;
      await openBlobInBrowser(new Blob([docStr], { type: 'text/html;charset=utf-8' }), name, raw);
      return true;
    }
    const textStr = String(transfer.payload || '');
    const name = /\.txt$/i.test(transfer.title || '') ? transfer.title : `${base}.txt`;
    await openBlobInBrowser(new Blob([textStr], { type: 'text/plain;charset=utf-8' }), name);
    return true;
  }, [openBlobInBrowser, os]);

  useEffect(() => {
    if (props.transferId) {
      SmartTransfer.getTransfer(props.transferId).then((t) => {
        if (t) receiveTransfer(t);
      });
    } else if (props.fsNodeId) {
      const n = fs.get(props.fsNodeId);
      if (n) openBlobInBrowser(fs.toBlob(n), n.name);
    } else if (props.localBlob && props.localName) {
      openBlobInBrowser(props.localBlob, props.localName);
    }
  }, [win.nonce]); // eslint-disable-line

  useEffect(() => { try { localStorage.setItem(BM_KEY, JSON.stringify(bm)); } catch { /* ignore */ } }, [bm]);

  useEffect(() => {
    if (active) SmartTransfer.touchApp('browser', win.id);
  }, [active, win.id]);

  const activeLocal = url.startsWith('local:') ? localDocs[url] : null;
  const title = url === 'about:home'
    ? 'Google'
    : activeLocal
      ? activeLocal.name
      : props.title && url.startsWith('blob:')
        ? props.title
        : host(url) || url;
  useEffect(() => { os.setTitle(win.id, `${title} - WinBox Internet Explorer`); }, [title, win.id, os]);

  const nav = useCallback((input) => {
    const u = normalize(input);
    if (/^https?:\/\//i.test(u) && isPdfUrl(u)) {
      setAddr(u);
      openRemotePdf(u);
      return;
    }
    const needLoad = u !== 'about:home' && !u.startsWith('local:') && !isAuthExternal(u);
    setAddr(u === 'about:home' ? HOME_DISPLAY_URL : u.startsWith('local:') ? (localDocs[u]?.name ? `local://${localDocs[u].name}` : u) : u);
    setLoading(needLoad);
    setHint(true);
    setH((s) => (s.list[s.i] === u ? s : { list: [...s.list.slice(0, s.i + 1), u], i: s.i + 1 }));
    if (u === url) setKey((k) => k + 1);
  }, [localDocs, openRemotePdf, url]);

  // Intercept navigation requests posted by /api/browse proxy script
  useEffect(() => {
    const onMsg = (e) => {
      if (e.data?.type === 'win95-browser-nav' && typeof e.data.url === 'string') {
        nav(e.data.url);
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [nav]);

  const goTo = (i) => {
    const u = h.list[i];
    if (!u) return;
    setH({ ...h, i });
    setAddr(u === 'about:home' ? HOME_DISPLAY_URL : u.startsWith('local:') ? `local://${localDocs[u]?.name || ''}` : u);
    setLoading(u !== 'about:home' && !u.startsWith('local:') && !isAuthExternal(u));
  };

  const openFromDevice = async (kindFilter = 'all') => {
    const opts = { multiple: false };
    if (kindFilter === 'txt') {
      opts.accept = '.txt,.md,.log,.csv,.json,.xml,.ini,.cfg';
      opts.types = [{ description: 'Text Documents', accept: { 'text/plain': ['.txt', '.md', '.log', '.csv', '.json', '.xml'] } }];
    } else if (kindFilter === 'html') {
      opts.accept = '.html,.htm,.xhtml,.zip';
      opts.types = [{ description: 'HTML & Web Packages', accept: { 'text/html': ['.html', '.htm', '.xhtml'], 'application/zip': ['.zip'] } }];
    } else if (kindFilter === 'image') {
      opts.accept = '.png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif';
      opts.types = [{ description: 'Images (PNG, JPG, JPEG, WEBP, GIF)', accept: { 'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/webp': ['.webp'], 'image/gif': ['.gif'] } }];
    } else if (kindFilter === 'pdf') {
      opts.accept = '.pdf,application/pdf';
      opts.types = [{ description: 'PDF Documents', accept: { 'application/pdf': ['.pdf'] } }];
    }
    const picked = await pickLocalFiles(opts);
    if (picked?.file) await openBlobInBrowser(picked.file, picked.name);
  };

  const openFromC = async () => {
    const n = await os.fileDialog({
      mode: 'open',
      title: 'Open File in Browser (Drive C:)',
    });
    if (n) await openBlobInBrowser(fs.toBlob(n), n.name);
  };

  const onDropFile = async (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    e.preventDefault();
    await openBlobInBrowser(f, f.name);
  };

  // --- SmartTransfer Content Extractors ---
  const getLocalFrameDoc = () => {
    try { return frameRef.current?.contentDocument || null; } catch { return null; }
  };

  const fetchRemoteHtml = async (targetUrl) => {
    const res = await fetch('/api/browse?url=' + encodeURIComponent(targetUrl));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  };

  const extractBrowserContent = async (mode) => {
    const cur = liveRef.current;
    const al = cur.activeLocal;
    const curUrl = cur.url;

    if (al) {
      if (al.kind === 'text') {
        const sel = window.getSelection();
        const selTxt = (sel && preRef.current && sel.rangeCount > 0 && preRef.current.contains(sel.anchorNode))
          ? sel.toString() : '';
        return { text: selTxt || al.text || '', html: '', title: al.name };
      }
      if (al.kind === 'html') {
        const doc = getLocalFrameDoc();
        let selTxt = '';
        let selHtml = '';
        if (doc) {
          const sel = doc.getSelection?.();
          if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
            selTxt = sel.toString();
            const wrap = doc.createElement('div');
            wrap.appendChild(sel.getRangeAt(0).cloneContents());
            selHtml = wrap.innerHTML;
          }
        }
        const rawSource = al.rawHtml || (doc?.documentElement ? '<!DOCTYPE html>\n' + doc.documentElement.outerHTML : '');
        const fullText = doc?.body?.innerText || SmartTransfer.extractTextFromHtml(rawSource);
        return {
          text: selTxt || fullText || '',
          html: mode === 'htmlSource' ? rawSource : (selHtml || rawSource),
          selectedOnly: !!selTxt,
          title: al.name,
        };
      }
      return { text: '', html: '', title: al.name };
    }

    if (/^https?:\/\//i.test(curUrl)) {
      const doc = getLocalFrameDoc();
      if (doc) {
        const sel = doc.getSelection?.();
        if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
          const wrap = doc.createElement('div');
          wrap.appendChild(sel.getRangeAt(0).cloneContents());
          return { text: sel.toString(), html: wrap.innerHTML, selectedOnly: true, title: host(curUrl) };
        }
        const raw = doc.documentElement ? '<!DOCTYPE html>\n' + doc.documentElement.outerHTML : '';
        return { text: doc.body?.innerText || SmartTransfer.extractTextFromHtml(raw), html: raw, title: doc.title || host(curUrl) };
      }
      const raw = await fetchRemoteHtml(curUrl);
      const parsed = new DOMParser().parseFromString(raw, 'text/html');
      return {
        text: SmartTransfer.extractTextFromHtml(raw),
        html: raw,
        title: parsed.title?.trim() || host(curUrl) || 'Web Page',
      };
    }
    return { text: '', html: '', title: '' };
  };

  const pickBrowserImageBlob = async () => {
    const cur = liveRef.current;
    const al = cur.activeLocal;
    const curUrl = cur.url;

    if (al?.kind === 'image') {
      const blob = await SmartTransfer.normalizeImageBlob(al.blob);
      return blob ? { blob, title: al.name } : null;
    }

    let candidates = [];
    const doc = getLocalFrameDoc();
    if (al?.kind === 'html' && doc) {
      const imgs = [...doc.querySelectorAll('img')];
      if (lastClickedImgRef.current && doc.contains(lastClickedImgRef.current)) {
        const im = lastClickedImgRef.current;
        const b = await SmartTransfer.imageSrcToBlob(im.currentSrc || im.src);
        if (b) return { blob: b, title: im.alt || 'Selected Image' };
      }
      candidates = imgs.map((im, i) => ({
        src: im.currentSrc || im.src,
        previewSrc: im.currentSrc || im.src,
        label: im.alt || im.getAttribute('src')?.split('/').pop() || `Image ${i + 1}`,
        dims: im.naturalWidth ? `${im.naturalWidth}×${im.naturalHeight}` : '',
      })).filter((x) => x.src);
    } else if (/^https?:\/\//i.test(curUrl)) {
      const raw = await fetchRemoteHtml(curUrl);
      const parsed = new DOMParser().parseFromString(raw, 'text/html');
      candidates = [...parsed.querySelectorAll('img')].map((im, i) => {
        const rawSrc = im.getAttribute('src') || '';
        let resolved = rawSrc;
        try { resolved = new URL(rawSrc, curUrl).toString(); } catch { /* ignore */ }
        return {
          src: resolved,
          previewSrc: /^https?:\/\//i.test(resolved) ? '/api/browse?url=' + encodeURIComponent(resolved) : resolved,
          label: im.getAttribute('alt') || rawSrc.split('/').pop()?.split('?')[0] || `Image ${i + 1}`,
          dims: '',
        };
      }).filter((x) => x.src);
    }

    if (!candidates.length) {
      os.msg({ icon: 'info', title: 'Smart Send', text: 'No transferable images were found on the current page.' });
      return null;
    }

    const chosen = candidates.length === 1
      ? candidates[0]
      : await pickImageDialog(os, candidates.slice(0, 24), 'Select Image from WinBox Explorer');
    if (!chosen) return null;
    const blob = await SmartTransfer.imageSrcToBlob(chosen.src);
    if (!blob) {
      os.msg({ icon: 'error', title: 'Smart Send', text: 'Could not read the selected image data.' });
      return null;
    }
    return { blob, title: chosen.label };
  };

  liveRef.current = {
    url,
    activeLocal,
    receiveTransfer,
    extractBrowserContent,
    pickBrowserImageBlob,
  };

  useEffect(() => {
    return SmartTransfer.registerApp('browser', win.id, {
      getCapability: () => {
        const al = liveRef.current.activeLocal;
        const u = liveRef.current.url;
        const isWeb = /^https?:\/\//i.test(u);
        return {
          hasText: isWeb || al?.kind === 'text' || al?.kind === 'html',
          hasHtml: isWeb || al?.kind === 'html',
          hasImage: isWeb || al?.kind === 'image' || al?.kind === 'html',
          hasContent: isWeb || (!!al && al.kind !== 'binary' && al.kind !== 'pdf' && al.kind !== 'audio' && al.kind !== 'video'),
        };
      },
      pullFor: async (targetApp, kind) => {
        if (kind === 'image' || targetApp === 'paint') {
          const im = await liveRef.current.pickBrowserImageBlob();
          return im ? { contentType: im.blob.type || 'image/png', payload: im.blob, title: im.title } : null;
        }
        const data = await liveRef.current.extractBrowserContent(targetApp === 'wordpad' ? 'wordpad' : 'text');
        if (targetApp === 'wordpad' && data.html) {
          return { contentType: 'text/html', payload: data.html, title: data.title };
        }
        return data.text ? { contentType: 'text/plain', payload: data.text, title: data.title } : null;
      },
      receiveTransfer: async (transfer) => liveRef.current.receiveTransfer(transfer),
    });
  }, [win.id]); // eslint-disable-line

  const addBM = () => {
    if (url === 'about:home' || url.startsWith('blob:') || url.startsWith('local:')) return;
    if (!bm.some((b) => b.url === url)) setBm([...bm, { title: host(url) || url, url }]);
    os.msg({ icon: 'info', title: 'Add to Favorites', text: `${host(url)} was added to your Favorites.` });
  };
  const organize = () => os.dialog((done) => <BMOrganizer done={done} bm={loadBM()} onSave={setBm} />);

  const canExternal = url !== 'about:home' && !url.startsWith('local:') && /^https?:\/\//i.test(url);
  const authExternalOnly = canExternal && isAuthExternal(url);
  const defaultProxy = secLevel === 'compatible' && isFrameBlocked(url);
  const usingProxy = canExternal && !authExternalOnly && (proxyOverrides[url] !== undefined ? proxyOverrides[url] : defaultProxy);

  const toggleProxy = () => {
    if (!canExternal || authExternalOnly) return;
    setProxyOverrides((prev) => ({ ...prev, [url]: !usingProxy }));
    setLoading(true);
    setKey((k) => k + 1);
  };

  const runSearch = (mode = 'search') => {
    if (mode === 'lucky') {
      const luckyUrl = 'https://grmagazin.blogspot.com/2026/05/50-amazing-free-applications.html';
      nav(luckyUrl);
      window.dispatchEvent(new CustomEvent('win95-assistant-lucky', {
        detail: {
          url: luckyUrl,
          message: 'you are very lucky bro you find 100 Amazing free apps !!!',
          pose: 'shades',
          durationMs: 7000,
        },
      }));
      return;
    }
    const raw = q.trim();
    if (!raw) {
      searchInputRef.current?.focus();
      return;
    }
    if (/^(https?:\/\/|about:|local:)/i.test(raw) || (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/i.test(raw) && !/\s/.test(raw))) {
      nav(raw);
      return;
    }
    nav('https://www.google.com/search?q=' + encodeURIComponent(raw));
  };

  const sendToNotepadTxt = async () => {
    try {
      const data = await extractBrowserContent('text');
      if (!data.text.trim()) {
        os.msg({ icon: 'info', title: 'Smart Send', text: 'No readable text available on the current page.' });
        return;
      }
      await SmartTransfer.send({
        sourceApp: 'browser',
        targetApp: 'notepad',
        contentType: 'text/plain',
        payload: data.text,
        title: data.title || title,
      });
    } catch (e) {
      os.msg({ icon: 'error', title: 'Smart Send', text: e.message });
    }
  };

  const sendToNotepadHtml = async () => {
    try {
      const data = await extractBrowserContent('htmlSource');
      if (!data.html.trim()) {
        os.msg({ icon: 'info', title: 'Smart Send', text: 'No HTML source available on the current page.' });
        return;
      }
      await SmartTransfer.send({
        sourceApp: 'browser',
        targetApp: 'notepad',
        contentType: 'text/html',
        payload: data.html,
        title: (data.title || title).replace(/\.\w+$/, '') + '.html',
        meta: { syntaxHighlight: true, asSource: true },
      });
    } catch (e) {
      os.msg({ icon: 'error', title: 'Smart Send', text: e.message });
    }
  };

  const sendToWordPad = async () => {
    try {
      const data = await extractBrowserContent('wordpad');
      if (!data.html && !data.text.trim()) {
        os.msg({ icon: 'info', title: 'Smart Send', text: 'No transferable content on the current page.' });
        return;
      }
      await SmartTransfer.send({
        sourceApp: 'browser',
        targetApp: 'wordpad',
        contentType: data.html ? 'text/html' : 'text/plain',
        payload: data.html || data.text,
        title: data.title || title,
      });
    } catch (e) {
      os.msg({ icon: 'error', title: 'Smart Send', text: e.message });
    }
  };

  const sendToPaint = async () => {
    try {
      const im = await pickBrowserImageBlob();
      if (!im) return;
      await SmartTransfer.send({
        sourceApp: 'browser',
        targetApp: 'paint',
        contentType: im.blob.type || 'image/png',
        payload: im.blob,
        title: im.title || 'Web Image',
      });
    } catch (e) {
      os.msg({ icon: 'error', title: 'Smart Send', text: e.message });
    }
  };

  const pullFrom = async (sourceApp, kind = 'any') => {
    try {
      const t = await SmartTransfer.pull({ sourceApp, targetApp: 'browser', kind });
      if (!t) {
        os.msg({ icon: 'info', title: 'WinBox Explorer', text: `No content available from ${SmartTransfer.APP_NAMES[sourceApp]}.` });
        return;
      }
      await receiveTransfer(t);
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Explorer', text: e.message });
    }
  };

  const hasSendText = () => /^https?:\/\//i.test(url) || activeLocal?.kind === 'text' || activeLocal?.kind === 'html';
  const hasSendHtml = () => /^https?:\/\//i.test(url) || activeLocal?.kind === 'html';
  const hasSendImg = () => {
    if (activeLocal?.kind === 'image') return true;
    if (/^https?:\/\//i.test(url)) return true;
    if (activeLocal?.kind === 'html') {
      const doc = getLocalFrameDoc();
      return doc ? doc.querySelectorAll('img').length > 0 : true;
    }
    return false;
  };

  const menus = [
    {
      label: '&File',
      items: [
        { label: '&New Window', onClick: () => os.open('browser') },
        { label: 'Open &Local File / PDF from PC...', shortcut: 'Ctrl+O', onClick: () => openFromDevice('all') },
        { label: 'Open File from Drive &C:...', onClick: openFromC },
        { sep: true },
        { label: '&Close', onClick: () => os.close(win.id) },
      ],
    },
    {
      label: '&View',
      items: [
        { label: '&Refresh', shortcut: 'F5', onClick: () => { setLoading(url !== 'about:home' && !url.startsWith('local:') && !authExternalOnly); setKey((k) => k + 1); } },
        { label: 'Load via Compatibility &Proxy', disabled: !canExternal || authExternalOnly, checked: usingProxy, onClick: toggleProxy },
        { sep: true },
        {
          label: '&Security Level',
          sub: SECURITY_MODES.map((m) => ({
            label: m.label,
            radio: true,
            checked: secLevel === m.id,
            onClick: () => setSecLevel(m.id),
          })),
        },
      ],
    },
    {
      label: '&Go',
      items: [
        { label: '&Back', disabled: h.i === 0, onClick: () => goTo(h.i - 1) },
        { label: '&Forward', disabled: h.i >= h.list.length - 1, onClick: () => goTo(h.i + 1) },
        { label: '&Home Page', onClick: () => nav('about:home') },
      ],
    },
    {
      label: 'F&avorites',
      items: [
        { label: '&Add to Favorites', onClick: addBM },
        { label: '&Organize Favorites...', disabled: !bm.length, onClick: organize },
        { sep: true },
        ...[...DEFAULT_LINKS, ...bm].map((b) => ({
          label: b.title,
          icon: 'browser',
          onClick: () => nav(b.url),
        })),
      ],
    },
    {
      label: '&Send',
      items: () => [
        { label: 'Send to &WinBox Notes as TXT', disabled: !hasSendText(), onClick: sendToNotepadTxt },
        { label: 'Send to WinBox Notes as &HTML Source', disabled: !hasSendHtml(), onClick: sendToNotepadHtml },
        { label: 'Send to &WinBox Pad', disabled: !hasSendText(), onClick: sendToWordPad },
        { label: 'Send to &WinBox Paint (selected image)', disabled: !hasSendImg(), onClick: sendToPaint },
        { sep: true },
        { label: 'Get from &WinBox Pad', disabled: !SmartTransfer.canPull('wordpad'), onClick: () => pullFrom('wordpad', 'any') },
        { label: 'Get from &WinBox Notes', disabled: !SmartTransfer.canPull('notepad'), onClick: () => pullFrom('notepad', 'any') },
        { label: 'Get from &WinBox Paint', disabled: !SmartTransfer.canPull('paint', 'image'), onClick: () => pullFrom('paint', 'image') },
        { sep: true },
        { label: 'Open &TXT Document...', onClick: () => openFromDevice('txt') },
        { label: 'Open &HTML Document...', onClick: () => openFromDevice('html') },
        { label: 'Open &Image (PNG/JPG/WEBP/GIF)...', onClick: () => openFromDevice('image') },
        { label: 'Open &PDF Document...', onClick: () => openFromDevice('pdf') },
        { sep: true },
        { label: 'Transfer &History & Cache...', onClick: () => openTransferHistoryDialog(os) },
      ],
    },
    {
      label: '&Help',
      items: [
        { label: '&Help Topics', onClick: () => os.open('help') },
        { label: '&About WinBox Explorer', onClick: () => os.msg({ icon: 'info', title: 'About WinBox Explorer', text: 'WinBox Explorer\nWinBox Explorer Retro Nostalgia\n\nIncludes Smart Office Transfer, built-in PDF.js viewer, local HTML/ZIP/RTF/Image/TXT support, Compatibility Proxy, and adjustable Security Level.' }) },
      ],
    },
  ];

  // Frame sandbox rules per security level
  const localHtmlSandbox =
    secLevel === 'compatible'
      ? undefined
      : secLevel === 'standard'
        ? 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads'
        : 'allow-scripts allow-forms allow-popups';

  const directWebSandbox =
    secLevel === 'strict'
      ? 'allow-scripts allow-forms allow-popups allow-modals'
      : undefined;

  let page;
  if (activeLocal) {
    if (activeLocal.kind === 'pdf') {
      page = (
        <Suspense fallback={<div className="br-pdf-msg">Loading PDF viewer...</div>}>
          <PdfViewer
            name={activeLocal.name}
            blobUrl={activeLocal.blobUrl}
            getBytes={() => activeLocal.blob.arrayBuffer()}
          />
        </Suspense>
      );
    } else if (activeLocal.kind === 'html') {
      page = (
        <iframe
          ref={frameRef}
          key={key + url + secLevel}
          className="br-frame"
          src={activeLocal.blobUrl}
          title={activeLocal.name}
          onLoad={() => {
            try {
              const doc = frameRef.current?.contentDocument;
              if (doc) {
                doc.addEventListener('pointerdown', (ev) => {
                  const im = ev.target?.closest?.('img');
                  if (im) lastClickedImgRef.current = im;
                }, true);
              }
            } catch { /* cross-origin in strict sandbox */ }
          }}
          {...(localHtmlSandbox ? { sandbox: localHtmlSandbox } : {})}
        />
      );
    } else if (activeLocal.kind === 'image') {
      page = (
        <div className="br-media-view">
          <img src={activeLocal.blobUrl} alt={activeLocal.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
        </div>
      );
    } else if (activeLocal.kind === 'audio' || activeLocal.kind === 'video') {
      page = (
        <div className="br-media-view">
          {activeLocal.kind === 'video'
            ? <video controls src={activeLocal.blobUrl} style={{ maxWidth: '100%', maxHeight: '100%' }} />
            : <audio controls src={activeLocal.blobUrl} />}
        </div>
      );
    } else if (activeLocal.kind === 'binary') {
      page = (
        <div className="br-blocked">
          <Icon name="file" size={48} />
          <h3>{activeLocal.name}</h3>
          <p>Binary file ({fmtSize(activeLocal.size)} — {activeLocal.mime})</p>
          <div className="btn-row">
            <a className="btn default" href={activeLocal.blobUrl} download={activeLocal.name} style={{ textDecoration: 'none', color: 'inherit' }}>Download File</a>
            <a className="btn" href={activeLocal.blobUrl} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none', color: 'inherit' }}>Open in Browser Tab ↗</a>
          </div>
        </div>
      );
    } else {
      page = <pre ref={preRef} className="br-pre">{activeLocal.text}</pre>;
    }
  } else if (url === 'about:home') {
    page = (
      <div className="br-home br-home-google">
        <div className="br-g-nav">
          <div className="br-g-nav-left">
            <span className="br-g-active" onClick={() => searchInputRef.current?.focus()}>Search</span>
            {START_LEFT_LINKS.map((b) => (
              b.external ? (
                <a
                  key={b.title}
                  href={b.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`Open ${b.title} in a new browser tab`}
                >
                  {b.title}
                </a>
              ) : (
                <a
                  key={b.title}
                  href={b.url}
                  onClick={(e) => { e.preventDefault(); nav(b.url); }}
                >
                  {b.title}
                </a>
              )
            ))}
          </div>
          <div className="br-g-nav-right">
            {START_RIGHT_LINKS.map((b, i) => (
              <span key={b.title}>
                {i > 0 && <span className="br-g-sep">|</span>}
                <a href={b.url} onClick={(e) => { e.preventDefault(); nav(b.url); }}>{b.title}</a>
              </span>
            ))}
          </div>
        </div>

        <div className="br-g-center">
          <div className="br-g-logo-wrap">
            <ClassicGoogleLogo />
          </div>
          <form className="br-g-form" onSubmit={(e) => { e.preventDefault(); runSearch('search'); }}>
            <input
              ref={searchInputRef}
              className="field br-search br-g-search"
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder=""
              aria-label="Google Search"
            />
            <div className="br-g-btns">
              <button className="btn default" type="submit">Google Search</button>
              <button className="btn" type="button" onClick={() => runSearch('lucky')}>I&apos;m Feeling Lucky</button>
            </div>
          </form>
        </div>

        <div className="br-g-footer">
          <div className="br-g-footer-links">
            <a href="https://grmagazin.blogspot.com/" onClick={(e) => { e.preventDefault(); nav('https://grmagazin.blogspot.com/'); }}>GRMagazin News</a>
            <a href="https://grmagazin.blogspot.com/2026/05/50-amazing-free-applications.html" onClick={(e) => { e.preventDefault(); nav('https://grmagazin.blogspot.com/2026/05/50-amazing-free-applications.html'); }}>50 Free Apps</a>
            <a href="#local-file" onClick={(e) => { e.preventDefault(); openFromDevice('all'); }}>Open Local File / PDF</a>
          </div>
          <div className="br-g-copy">
            WinBox Internet Explorer · Security: {SECURITY_MODES.find((m) => m.id === secLevel)?.short}
          </div>
        </div>
      </div>
    );
  } else if (authExternalOnly) {
    page = (
      <div className="br-blocked">
        <Icon name="browser" size={44} />
        <h3>{host(url)} requires your browser session</h3>
        <p style={{ maxWidth: 440, margin: 0 }}>
          Google Mail and Google Drive require your signed-in account cookies and cannot run inside an embedded frame.
        </p>
        <code>{url}</code>
        <div className="btn-row">
          <a className="btn default" href={url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none', color: 'inherit' }}>
            Open {host(url)} in New Tab ↗
          </a>
          <button className="btn" onClick={() => nav('about:home')}>Back to Start Page</button>
        </div>
      </div>
    );
  } else if (usingProxy) {
    const proxySrc = '/api/browse?url=' + encodeURIComponent(url);
    page = (
      <iframe
        ref={frameRef}
        key={`proxy:${key}:${url}`}
        className="br-frame"
        src={proxySrc}
        title="web page (compatibility proxy)"
        onLoad={() => setLoading(false)}
        sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
        allow="fullscreen"
      />
    );
  } else {
    page = (
      <iframe
        ref={frameRef}
        key={`direct:${key}:${url}:${secLevel}`}
        className="br-frame"
        src={url}
        title="web page"
        onLoad={() => setLoading(false)}
        {...(directWebSandbox ? { sandbox: directWebSandbox } : {})}
        allow="fullscreen"
      />
    );
  }

  const stopLoad = () => {
    setLoading(false);
    try { frameRef.current?.contentWindow?.stop?.(); } catch { /* cross-origin */ }
  };

  const refreshPage = () => {
    setLoading(url !== 'about:home' && !url.startsWith('local:') && !authExternalOnly);
    setKey((k) => k + 1);
  };

  const focusSearch = () => {
    if (url !== 'about:home') {
      nav('about:home');
      setTimeout(() => searchInputRef.current?.focus(), 60);
    } else {
      searchInputRef.current?.focus();
    }
  };

  const printPage = () => {
    try {
      const cw = frameRef.current?.contentWindow;
      if (cw) {
        cw.focus();
        cw.print();
        return;
      }
    } catch { /* cross-origin iframe */ }
    window.print();
  };

  const openFavoritesMenu = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    os.showMenu(r.left, r.bottom + 1, [
      { label: '&Add to Favorites...', disabled: !!activeLocal || url === 'about:home', onClick: addBM },
      { label: '&Organize Favorites...', disabled: !bm.length, onClick: organize },
      { sep: true },
      ...[...DEFAULT_LINKS, ...bm].map((b) => ({
        label: b.title,
        icon: 'browser',
        onClick: () => nav(b.url),
      })),
    ]);
  };

  const openHistoryMenu = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const visited = h.list.map((u2, i2) => ({
      label: u2 === 'about:home' ? 'Google (Start Page)' : u2.startsWith('local:') ? (localDocs[u2]?.name || 'Local File') : (host(u2) || u2),
      checked: i2 === h.i,
      radio: true,
      onClick: () => goTo(i2),
    }));
    os.showMenu(r.left, r.bottom + 1, [
      ...visited,
      { sep: true },
      { label: 'GRMagazin History Search', icon: 'browser', onClick: () => nav('https://grmagazin.blogspot.com/search') },
    ]);
  };

  const openLinksMenu = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    os.showMenu(Math.max(4, r.right - 170), r.bottom + 1, [
      ...START_LEFT_LINKS.map((b) => ({ label: b.title, icon: 'browser', onClick: () => nav(b.url) })),
      { sep: true },
      ...START_RIGHT_LINKS.map((b) => ({ label: b.title, icon: 'browser', onClick: () => nav(b.url) })),
      ...(bm.length ? [{ sep: true }, ...bm.map((b) => ({ label: b.title, icon: 'browser', onClick: () => nav(b.url) }))] : []),
    ]);
  };

  const openAddrDropdown = () => {
    const r = addrBoxRef.current?.getBoundingClientRect();
    if (!r) return;
    const recent = [...new Set(h.list.filter((x) => !x.startsWith('local:')))];
    const items = [
      { label: HOME_DISPLAY_URL, icon: 'browser', onClick: () => nav('about:home') },
      ...recent.filter((u2) => u2 !== 'about:home').map((u2) => ({ label: u2, icon: 'browser', onClick: () => nav(u2) })),
      { sep: true },
      ...DEFAULT_LINKS.map((b) => ({ label: `${b.title} — ${b.url}`, icon: 'browser', onClick: () => nav(b.url) })),
    ];
    os.showMenu(r.left, r.bottom + 1, items);
  };

  return (
    <div
      className="app br"
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDropFile}
      onKeyDown={(e) => {
        if (e.ctrlKey && e.key.toLowerCase() === 'o') {
          e.preventDefault();
          openFromDevice('all');
        } else if ((e.ctrlKey && e.key.toLowerCase() === 'l') || (e.altKey && e.key.toLowerCase() === 'd')) {
          e.preventDefault();
          addrInputRef.current?.focus();
          addrInputRef.current?.select();
        } else if (e.key === 'F5') {
          e.preventDefault();
          refreshPage();
        } else if (e.altKey && e.key === 'ArrowLeft' && h.i > 0) {
          e.preventDefault();
          goTo(h.i - 1);
        } else if (e.altKey && e.key === 'ArrowRight' && h.i < h.list.length - 1) {
          e.preventDefault();
          goTo(h.i + 1);
        }
      }}
    >
      <div className="ie-band ie-menu-band">
        <span className="ie-grip" aria-hidden="true" />
        <div className="ie-menu-wrap">
          <MenuBar menus={menus} />
        </div>
        <button
          type="button"
          className={'ie-throbber' + (loading ? ' loading' : '')}
          title="WinBox Internet Explorer — Home"
          onClick={() => nav('about:home')}
        >
          <IeThrobberFlag />
        </button>
      </div>

      <div className="ie-band ie-tb">
        <span className="ie-grip" aria-hidden="true" />
        <button type="button" className="ie-btn" disabled={h.i === 0} onClick={() => goTo(h.i - 1)} title="Back">
          {IeIco.back}
          <span>Back</span>
          <span className="ie-caret">▾</span>
        </button>
        <button type="button" className="ie-btn ie-btn-icon" disabled={h.i >= h.list.length - 1} onClick={() => goTo(h.i + 1)} title="Forward">
          {IeIco.fwd}
          <span className="ie-caret">▾</span>
        </button>
        <button type="button" className="ie-btn ie-btn-icon" disabled={!loading} onClick={stopLoad} title="Stop">
          {IeIco.stop}
        </button>
        <button type="button" className="ie-btn ie-btn-icon" onClick={refreshPage} title="Refresh (F5)">
          {IeIco.refresh}
        </button>
        <button type="button" className="ie-btn ie-btn-icon" onClick={() => nav('about:home')} title="Home">
          {IeIco.home}
        </button>

        <span className="ie-sep" />

        <button type="button" className="ie-btn" onClick={focusSearch} title="Search">
          {IeIco.search}
          <span>Search</span>
        </button>
        <button type="button" className="ie-btn" onClick={openFavoritesMenu} title="Favorites">
          {IeIco.fav}
          <span>Favorites</span>
        </button>
        <button type="button" className="ie-btn" onClick={openHistoryMenu} title="History">
          {IeIco.history}
          <span>History</span>
        </button>

        <span className="ie-sep" />

        <button type="button" className="ie-btn ie-btn-icon" onClick={() => openFromDevice('all')} title="Open Local File / PDF (Ctrl+O)">
          {IeIco.file}
        </button>
        <button type="button" className="ie-btn ie-btn-icon" onClick={printPage} title="Print">
          {IeIco.print}
        </button>

        {canExternal && (
          <>
            <span className="ie-sep" />
            {!authExternalOnly && (
              <button
                type="button"
                className={'ie-btn' + (usingProxy ? ' pressed' : '')}
                onClick={toggleProxy}
                title={usingProxy ? 'Compatibility Proxy ON (click for Direct)' : 'Switch to Compatibility Proxy if page refuses framing'}
              >
                <span>{usingProxy ? '🔓 Proxy' : '🔓 Unblock'}</span>
              </button>
            )}
            <a className="ie-btn" href={url} target="_blank" rel="noopener noreferrer" title="Open in external browser tab">
              <span>↗ External</span>
            </a>
          </>
        )}
      </div>

      <form className="ie-band ie-addr-band" onSubmit={(e) => { e.preventDefault(); nav(addr); }}>
        <span className="ie-grip" aria-hidden="true" />
        <label className="ie-addr-lbl">Address</label>
        <div ref={addrBoxRef} className="field ie-addr-box">
          <IePageIcon size={14} />
          <input
            ref={addrInputRef}
            className="ie-addr-input"
            value={addr}
            onChange={(e) => setAddr(e.target.value)}
            onFocus={(e) => e.target.select()}
            placeholder="Type a URL, search term, or drop a local file / PDF"
            spellCheck={false}
          />
          <button
            type="button"
            className="btn ie-combo-arrow"
            onClick={openAddrDropdown}
            title="Show Address History & Links"
            aria-label="Address dropdown"
          >
            ▾
          </button>
        </div>
        <button className="ie-btn ie-go-btn" type="submit" title="Go">
          {IeIco.go}
          <span>Go</span>
        </button>
        <span className="ie-sep" />
        <button type="button" className="ie-btn ie-links-btn" onClick={openLinksMenu} title="Quick Links">
          <span>Links</span>
          <span className="ie-chev">»</span>
        </button>
      </form>

      {hint && canExternal && !authExternalOnly && !usingProxy && (
        <div className="br-hint">
          Site refused connection or looks blank?{' '}
          <a href="#proxy" onClick={(e) => { e.preventDefault(); toggleProxy(); }}>Load via Compatibility Proxy</a>
          {' · '}
          <a href={url} target="_blank" rel="noopener noreferrer">Open externally</a>
          <button onClick={() => setHint(false)} aria-label="Dismiss">✕</button>
        </div>
      )}
      <div className="field br-view">{page}</div>
      <StatusBar>
        <span className="ie-status-left">
          <IePageIcon size={12} />
          <span>{activeLocal ? `Local File: ${activeLocal.name} (${fmtSize(activeLocal.size)})` : loading ? `Opening ${url}...` : usingProxy ? `Loaded via Compatibility Proxy — ${url}` : 'Done'}</span>
        </span>
        <span style={{ cursor: 'pointer' }} title="Click to cycle Security Level" onClick={() => setSecLevel((s) => (s === 'compatible' ? 'standard' : s === 'standard' ? 'strict' : 'compatible'))}>
          {activeLocal ? activeLocal.kind.toUpperCase() : `Internet · ${SECURITY_MODES.find((m) => m.id === secLevel)?.short}`}
        </span>
      </StatusBar>
    </div>
  );
}

function BMOrganizer({ done, bm, onSave }) {
  const [list, setList] = useState(bm);
  const [sel, setSel] = useState(-1);
  return (
    <Dialog title="Organize Favorites" onClose={() => done(null)} width={380}>
      <div className="field fd-list">
        {list.map((b, i) => <div key={i} className={'fd-item ' + (sel === i ? 'sel' : '')} onClick={() => setSel(i)}>{b.title} — {b.url}</div>)}
        {!list.length && <div style={{ padding: 6 }}>No favorites.</div>}
      </div>
      <div className="btn-row">
        <button className="btn" disabled={sel < 0} onClick={() => { setList(list.filter((_, i) => i !== sel)); setSel(-1); }}>Delete</button>
        <button className="btn default" onClick={() => { onSave(list); done(true); }}>OK</button>
        <button className="btn" onClick={() => done(null)}>Cancel</button>
      </div>
    </Dialog>
  );
}
