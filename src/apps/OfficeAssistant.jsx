import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../os/icons.jsx';
import * as fs from '../os/fs.js';
import { useOS, useOSState, TASKBAR_H } from '../os/OS.jsx';
import { clearHistory as clearTransferHistory } from '../os/smartTransfer.js';
import { getWordAssistantTarget, subscribeWordAssistant } from '../os/wordAssistantBridge.js';

const LOCAL_KEY_STORAGE = 'winbox_gemini_api_key';
const GET_KEY_URL = 'https://aistudio.google.com/api-keys';
const GRMAGAZIN_TERMS_URL = 'https://grmagazin.blogspot.com/p/privacy-policy-terms-of-use.html';

function readStoredApiKey() {
  try {
    return (localStorage.getItem(LOCAL_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

const TIPS = [
  {
    title: 'Zero-Copy PC Folders',
    body: 'Mount any local folder from your PC in Virtual Drive Manager without copying files into browser storage. Great for big ISOs, videos, and ROM sets!',
  },
  {
    title: 'Open & Save Real PC Files',
    body: 'Press Ctrl+Shift+O to open files straight from your computer, or Ctrl+Shift+S to download directly to your PC in WinBox Notes, Pad, and Paint.',
  },
  {
    title: 'SmartTransfer Between Apps',
    body: 'Use the Send menu in WinBox Word, Notes, Paint, and Explorer to pass selected text, highlighted HTML, or full-res images cleanly between windows.',
  },
  {
    title: 'Instant HTML Live Preview',
    body: 'Editing an .html file in WinBox Notes? Syntax highlighting turns on automatically, and Send > Preview in WinBox Explorer opens it in one click.',
  },
  {
    title: 'Browser Spell Check in Word',
    body: 'In WinBox Word, click the Spell Browser button on the toolbar to pause the custom context menu (CONDEX NOT ACTIVE) and get native browser squiggles.',
  },
  {
    title: 'Paint Floating Fonts & Zoom',
    body: 'In WinBox Paint, click the Text (A) tool to open the movable Fonts toolbar for font family, custom size, and B / I / U. Use Ctrl+Wheel to zoom up to 8x.',
  },
  {
    title: 'Scientific Mode in Calculator',
    body: 'Switch Calculator to View > Scientific for Hex/Dec/Oct/Bin bases, Deg/Rad/Grad trigonometry, bitwise ops, and a floating Statistics Box (Sta).',
  },
  {
    title: 'Desktop & Window Tricks',
    body: 'Double-click any window title bar to maximize or restore. Right-click the taskbar to Cascade or Tile windows, or open System Resource Monitor.',
  },
  {
    title: 'Backup Your Virtual C: Drive',
    body: 'Visit Control Panel > System > Storage anytime to export your entire virtual C: drive, wallpapers, playlists, and settings into one portable .ZIP.',
  },
  {
    title: 'Unblock Stubborn Web Pages',
    body: 'If a website or remote PDF refuses to load inside WinBox Explorer, click the Unblock / Proxy button on the toolbar to route it safely.',
  },
];

const WINBOX_GUIDES = [
  {
    id: 'word95',
    name: 'WinBox Word',
    icon: 'word95',
    tagline: 'Rich word processor with RTF, HTML+Images ZIP & Spell Browser.',
    bullets: [
      'Click the Spell Browser icon on the toolbar to pause custom right-click menus (green CONDEX NOT ACTIVE notice) and use native browser spellcheck.',
      'Export full documents with pictures as standalone .html, .rtf, or portable .zip packages via File > Save As.',
      'Highlight text and use Send > WinBox Notes or WinBox Explorer to transfer content cleanly.',
    ],
  },
  {
    id: 'notepad',
    name: 'WinBox Notes',
    icon: 'notepad',
    tagline: 'Fast large-document editor with smart HTML syntax highlighting.',
    bullets: [
      'Opening .html/.htm/.xml files auto-enables Format > HTML Highlight (supports big files smoothly).',
      'Use Send > Preview in WinBox Explorer to render your HTML code live in a browser window.',
      'Ctrl+Shift+O opens local PC files; Ctrl+Shift+S saves straight back to your computer.',
    ],
  },
  {
    id: 'wordpad',
    name: 'WinBox Pad',
    icon: 'wordpad',
    tagline: 'Classic rich text pad for formatted notes, colors, and images.',
    bullets: [
      'Apply custom text colors, highlight colors, bullet lists, and inline pictures.',
      'Supports opening and saving .rtf, .html, .txt, and HTML+images .zip archives.',
      'Use Format > Font or the toolbar controls for quick typography changes.',
    ],
  },
  {
    id: 'paint',
    name: 'WinBox Paint',
    icon: 'paint',
    tagline: '16 pixel tools, floating Fonts toolbar, scanline fill & 8x zoom.',
    bullets: [
      'Click the A (Text) tool and drag on the canvas — a movable Fonts bar lets you set font, size, Bold, Italic, and Underline.',
      'Right-click with the Eraser to replace only the foreground color with the background color (Color Eraser).',
      'Press Ctrl+G for pixel grid, Ctrl+Wheel to zoom up to 8x, and Save As for BMP/PNG/GIF/JPG/WebP.',
    ],
  },
  {
    id: 'browser',
    name: 'WinBox Explorer',
    icon: 'browser',
    tagline: 'Web browser + offline viewer for PDF, HTML, media & ZIP sites.',
    bullets: [
      'Click Open File/PDF (or drag & drop) to view local PDFs, HTML pages, images, or HTML+Images .zip bundles.',
      'Toggle Unblock / Proxy on the toolbar to load sites or PDFs that block iframe embedding.',
      'Use the Send menu to push filtered page text, images, or PDFs into Word, Notes, or Paint.',
    ],
  },
  {
    id: 'winzip',
    name: 'WinBox ZIP',
    icon: 'winzip',
    tagline: 'Fast GZIP/TAR/ZIP archiver with live preview & Wizard mode.',
    bullets: [
      'Create, inspect, and extract .gz, .gzip, .tgz, .tar, .zz, and .zip archives directly in C:\\ or to your PC.',
      'Click any file inside an archive to preview images, text, or hex bytes without extracting first.',
      'Switch between Classic Explorer view and step-by-step Wizard mode anytime.',
    ],
  },
  {
    id: 'calc',
    name: 'Calculator',
    icon: 'calc',
    tagline: 'Standard & Scientific Windows 95 calculator with Statistics Box.',
    bullets: [
      'Open View > Scientific for Hex, Dec, Oct, Bin bases and Dword / Word / Byte integer widths.',
      'Supports Deg / Rad / Grad angles, Inv / Hyp modifiers, parentheses, n!, x^y, and bitwise AND/OR/XOR/NOT.',
      'Click Sta to open the floating Statistics Box and log values with Dat, Ave, Sum, and s.',
    ],
  },
  {
    id: 'acrobat',
    name: 'WinBox Reader',
    icon: 'acrobat',
    tagline: 'Built-in offline PDF viewer starting with WinBox 5.0 Welcome.pdf.',
    bullets: [
      'Browse thumbnails, jump to any page, zoom cleanly, and search text across PDF documents.',
      'Open any PDF from C:\\ or drag-and-drop a PDF file straight onto the Reader window.',
      'Export pages or send extracted text to WinBox Notes or WinBox Word.',
    ],
  },
  {
    id: 'sndrec',
    name: 'Sound Recorder',
    icon: 'sound',
    tagline: 'Green oscilloscope microphone recorder & WAV effects studio.',
    bullets: [
      'Record voice notes from your microphone or click Chime to generate a retro test tone.',
      'Apply Reverse, Echo, 2x Speed, or 0.5x Speed effects directly to your audio buffer.',
      'Save finished .wav recordings straight to C:\\Windows\\Media or download to your PC.',
    ],
  },
  {
    id: 'magnify',
    name: 'Magnifier',
    icon: 'magnifier',
    tagline: 'Live desktop & Paint pixel loupe with hex color picker.',
    bullets: [
      'Tracks your pointer across Desktop, Paint, and open windows at 2x to 12x crisp pixel zoom.',
      'Inspect exact RGB/Hex color values under the crosshair and click the color badge to copy.',
      'Great for pixel-art alignment in WinBox Paint or checking UI spacing.',
    ],
  },
  {
    id: 'dosgames',
    name: 'DOSBox & Drives',
    icon: 'dosgames',
    tagline: 'Retro computer cores, Virtual Drive Manager & system tools.',
    bullets: [
      'Mount a zero-copy PC folder in Virtual Drive Manager so large disk images load instantly without filling C:\\.',
      'Use Multi-Disk Swapper (+ Queue Disks...) inside DOSBox & Retro Computers for multi-floppy software.',
      'Check Recycle Bin > Cache & Temp Files to free browser cache space anytime.',
    ],
  },
];

const OFFLINE_JOKES = [
  {
    id: 'offline:1',
    category: 'Programming Joke',
    source: 'Offline',
    setup: 'Why do programmers prefer dark mode?',
    delivery: 'Because light attracts bugs.',
    text: 'Why do programmers prefer dark mode?\nBecause light attracts bugs.',
  },
  {
    id: 'offline:2',
    category: 'Tech Joke',
    source: 'Offline',
    setup: 'Why was the computer cold?',
    delivery: 'It left its Windows 95 open.',
    text: 'Why was the computer cold?\nIt left its Windows 95 open.',
  },
  {
    id: 'offline:3',
    category: 'Misc Joke',
    source: 'Offline',
    setup: '',
    delivery: '',
    text: 'A perfectionist walked into a bar... apparently, the bar was not set high enough.',
  },
  {
    id: 'offline:4',
    category: 'Programming Joke',
    source: 'Offline',
    setup: 'How many programmers does it take to change a light bulb?',
    delivery: "None. That's a hardware problem.",
    text: "How many programmers does it take to change a light bulb?\nNone. That's a hardware problem.",
  },
  {
    id: 'offline:5',
    category: 'Office Joke',
    source: 'Offline',
    setup: 'What did the floppy disk say to the ZIP archive?',
    delivery: "Stop compressing me, I'm already under enough pressure!",
    text: "What did the floppy disk say to the ZIP archive?\nStop compressing me, I'm already under enough pressure!",
  },
  {
    id: 'offline:6',
    category: 'Dad Joke',
    source: 'Offline',
    setup: 'Why did the spreadsheet go to therapy?',
    delivery: 'It had too many cells and no closure.',
    text: 'Why did the spreadsheet go to therapy?\nIt had too many cells and no closure.',
  },
];

function ClippyMascot({ wiggling, onClick, onPointerDown, onContextMenu }) {
  return (
    <div
      className={'oa-clippy-wrap' + (wiggling ? ' oa-wiggle' : '')}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title="WinBox Office Assistant (Click to wiggle/advance, right-click for menu, drag to move)"
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick?.(e); } }}
    >
      <svg className="oa-clippy-svg" viewBox="0 0 100 120" width="80" height="96" aria-hidden="true">
        {/* Shadow */}
        <ellipse cx="50" cy="112" rx="30" ry="6" fill="rgba(0,0,0,0.25)" />
        {/* Paperclip wire loops */}
        <path
          d="M 32 100 V 42 C 32 20, 68 20, 68 42 V 88 C 68 102, 45 102, 45 88 V 46 C 45 36, 58 36, 58 46 V 80"
          fill="none"
          stroke="#999999"
          strokeWidth="11"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 32 100 V 42 C 32 20, 68 20, 68 42 V 88 C 68 102, 45 102, 45 88 V 46 C 45 36, 58 36, 58 46 V 80"
          fill="none"
          stroke="#e0e0e0"
          strokeWidth="8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 32 100 V 42 C 32 20, 68 20, 68 42 V 88 C 68 102, 45 102, 45 88 V 46 C 45 36, 58 36, 58 46 V 80"
          fill="none"
          stroke="#ffffff"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.8"
        />
        {/* Left Eye */}
        <ellipse cx="42" cy="38" rx="8" ry="11" fill="#FFFFFF" stroke="#000000" strokeWidth="2" />
        <ellipse cx="44" cy="38" rx="4" ry="6" fill="#000000" className="oa-clippy-eye" />
        <circle cx="45" cy="35" r="1.5" fill="#FFFFFF" />
        {/* Right Eye */}
        <ellipse cx="60" cy="38" rx="8" ry="11" fill="#FFFFFF" stroke="#000000" strokeWidth="2" />
        <ellipse cx="58" cy="38" rx="4" ry="6" fill="#000000" className="oa-clippy-eye" />
        <circle cx="59" cy="35" r="1.5" fill="#FFFFFF" />
        {/* Left Eyebrow */}
        <path d="M 34 23 Q 43 17 48 23" fill="none" stroke="#222" strokeWidth="2.5" strokeLinecap="round" />
        {/* Right Eyebrow */}
        <path d="M 54 21 Q 61 14 69 22" fill="none" stroke="#222" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    </div>
  );
}

export default function OfficeAssistant({ open, onClose }) {
  const os = useOS();
  const st = useOSState();
  const [balloonOpen, setBalloonOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 680 : true));
  const [tab, setTab] = useState('jokes'); // 'tips' | 'winbox' | 'jokes'
  const [tipIdx, setTipIdx] = useState(0);
  const [guideIdx, setGuideIdx] = useState(0);
  const [autoFollowActive, setAutoFollowActive] = useState(true);

  // Live Jokes state with full history stack
  const [jokeHistory, setJokeHistory] = useState([]);
  const [jokeIdx, setJokeIdx] = useState(-1);
  const [jokeLoading, setJokeLoading] = useState(false);

  // WinBox Word / Pad Gemini AI Pipeline state
  const [wordSyncTick, setWordSyncTick] = useState(0);
  const [aiStyle, setAiStyle] = useState('clear');
  const [aiCustomPrompt, setAiCustomPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiActionLabel, setAiActionLabel] = useState('');
  const [aiError, setAiError] = useState('');
  const [aiOutput, setAiOutput] = useState(null); // { action, scope, targetWinId, result, notes, appliedMsg? }
  const aiReqIdRef = useRef(0);

  // Local-First Gemini API Key stored in browser localStorage only
  const [savedApiKey, setSavedApiKey] = useState(() => readStoredApiKey());
  const [keyDraft, setKeyDraft] = useState(() => readStoredApiKey());
  const [showKeyPanel, setShowKeyPanel] = useState(() => !readStoredApiKey());
  const [showKeyText, setShowKeyText] = useState(false);
  const [cacheMsg, setCacheMsg] = useState('');

  // Clippy wiggle & drag positioning
  const [wiggling, setWiggling] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef(null);
  const didDragRef = useRef(false);
  const fetchedInitRef = useRef(false);
  const jokeReqIdRef = useRef(0);
  const wiggleTimerRef = useRef(null);
  const cacheTimerRef = useRef(null);

  const triggerWiggle = useCallback(() => {
    if (wiggleTimerRef.current) clearTimeout(wiggleTimerRef.current);
    setWiggling(true);
    wiggleTimerRef.current = setTimeout(() => {
      setWiggling(false);
      wiggleTimerRef.current = null;
    }, 650);
  }, []);

  useEffect(() => () => {
    if (wiggleTimerRef.current) clearTimeout(wiggleTimerRef.current);
    if (cacheTimerRef.current) clearTimeout(cacheTimerRef.current);
  }, []);

  // Auto-open balloon when reopened from Quick Launch / Start Menu
  const prevOpenRef = useRef(open);
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setBalloonOpen(true);
    }
    prevOpenRef.current = open;
  }, [open]);

  // Active window awareness for WinBox Smart Help & Word AI (strictly WinBox Word / Pad)
  const activeWin = useMemo(() => st.wins.find((w) => w.id === st.active) || null, [st.wins, st.active]);
  const isWordWinActive = Boolean(activeWin && (activeWin.appId === 'word95' || activeWin.appId === 'wordpad'));
  const openWordWins = useMemo(
    () => st.wins.filter((w) => w.appId === 'word95' || w.appId === 'wordpad'),
    [st.wins],
  );
  const activeGuideMatch = useMemo(() => {
    if (!activeWin) return -1;
    return WINBOX_GUIDES.findIndex((g) => g.id === activeWin.appId);
  }, [activeWin]);

  useEffect(() => {
    if (autoFollowActive && activeGuideMatch >= 0) {
      setGuideIdx(activeGuideMatch);
    }
  }, [autoFollowActive, activeGuideMatch]);

  useEffect(() => {
    return subscribeWordAssistant(() => setWordSyncTick((n) => n + 1));
  }, []);

  const wordCtx = useMemo(() => {
    void wordSyncTick;
    if (!isWordWinActive || !activeWin) return null;
    const target = getWordAssistantTarget(activeWin.id);
    return target?.getContext?.() || null;
  }, [isWordWinActive, activeWin, wordSyncTick]);

  // Fetch a fresh safe-mode live joke via server proxy, falling back cleanly if offline
  const fetchFreshJoke = useCallback(async () => {
    const reqId = ++jokeReqIdRef.current;
    setJokeLoading(true);
    try {
      const recentIds = jokeHistory.slice(-25).map((j) => j.id).filter(Boolean).join(',');
      const url = recentIds ? `/api/joke?avoid=${encodeURIComponent(recentIds)}` : '/api/joke';
      const resp = await fetch(url, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (reqId !== jokeReqIdRef.current) return;
      if (!data || typeof data.text !== 'string' || !data.text.trim()) throw new Error('Malformed joke');
      const entry = {
        id: String(data.id || `live:${Date.now()}`),
        category: String(data.category || 'Joke'),
        source: String(data.source || 'Live API'),
        setup: typeof data.setup === 'string' ? data.setup : '',
        delivery: typeof data.delivery === 'string' ? data.delivery : '',
        text: data.text,
      };
      setJokeHistory((prev) => {
        const next = [...prev, entry];
        setJokeIdx(next.length - 1);
        return next;
      });
    } catch {
      if (reqId !== jokeReqIdRef.current) return;
      setJokeHistory((prev) => {
        const seen = new Set(prev.map((j) => j.id));
        const pool = OFFLINE_JOKES.filter((j) => !seen.has(j.id));
        const pick = (pool.length ? pool : OFFLINE_JOKES)[Math.floor(Math.random() * (pool.length || OFFLINE_JOKES.length))];
        const entry = { ...pick, id: `${pick.id}-${prev.length + 1}` };
        const next = [...prev, entry];
        setJokeIdx(next.length - 1);
        return next;
      });
    } finally {
      if (reqId === jokeReqIdRef.current) {
        setJokeLoading(false);
        triggerWiggle();
      }
    }
  }, [jokeHistory, triggerWiggle]);

  // Fetch initial joke once when Jokes tab is viewed
  useEffect(() => {
    if (open && balloonOpen && tab === 'jokes' && !fetchedInitRef.current && jokeHistory.length === 0) {
      fetchedInitRef.current = true;
      fetchFreshJoke();
    }
  }, [open, balloonOpen, tab, jokeHistory.length, fetchFreshJoke]);

  // Drag handler for moving Clippy + balloon around the desktop
  const startDrag = useCallback((e) => {
    if (e.button !== 0) return;
    if (e.target.closest('button, select, input, a')) return;
    e.preventDefault();
    didDragRef.current = false;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  }, [offset]);

  useEffect(() => {
    const onMove = (e) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) didDragRef.current = true;
      const maxLeft = -(Math.max(0, (st.vp?.w || window.innerWidth) - 360));
      const maxUp = -(Math.max(0, (st.vp?.h || window.innerHeight) - TASKBAR_H - 280));
      setOffset({
        x: Math.max(maxLeft, Math.min(10, d.origX + dx)),
        y: Math.max(maxUp, Math.min(8, d.origY + dy)),
      });
    };
    const onUp = () => { dragRef.current = null; };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [st.vp]);

  const currentJoke = jokeIdx >= 0 ? jokeHistory[jokeIdx] : null;
  const currentTip = TIPS[tipIdx];
  const currentGuide = WINBOX_GUIDES[guideIdx] || WINBOX_GUIDES[0];
  const isGuideActive = activeWin && activeWin.appId === currentGuide.id;

  const runWordAi = useCallback(async (action, label) => {
    if (!isWordWinActive || !activeWin) {
      setAiError('Focus WinBox Word or WinBox Pad first.');
      return;
    }
    const target = getWordAssistantTarget(activeWin.id);
    const liveCtx = target?.getContext?.();
    if (!liveCtx) {
      setAiError('WinBox Word / Pad editor is not ready yet.');
      return;
    }
    if (action === 'custom' && !aiCustomPrompt.trim()) {
      setAiError('Type a custom instruction first.');
      return;
    }
    if (action !== 'autocomplete' && !liveCtx.text.trim()) {
      setAiError('Write or select some text in WinBox Word / Pad first.');
      return;
    }

    const reqId = ++aiReqIdRef.current;
    setAiLoading(true);
    setAiActionLabel(label);
    setAiError('');
    triggerWiggle();

    try {
      const headers = { 'Content-Type': 'application/json' };
      if (savedApiKey) headers['x-gemini-api-key'] = savedApiKey;
      const resp = await fetch('/api/gemini/word', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action,
          text: liveCtx.text,
          scope: liveCtx.scope,
          contextBefore: liveCtx.contextBefore,
          style: aiStyle,
          customPrompt: action === 'custom' ? aiCustomPrompt.trim() : undefined,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (reqId !== aiReqIdRef.current) return;
      if (!resp.ok) {
        setAiError(data?.error || `Request failed (HTTP ${resp.status}).`);
        return;
      }
      setAiOutput({
        action,
        label,
        scope: liveCtx.scope,
        targetWinId: liveCtx.winId,
        result: String(data.result || ''),
        notes: String(data.notes || ''),
        appliedMsg: '',
      });
      triggerWiggle();
    } catch (err) {
      if (reqId !== aiReqIdRef.current) return;
      setAiError(err instanceof Error ? err.message : 'Network error calling Word AI.');
    } finally {
      if (reqId === aiReqIdRef.current) {
        setAiLoading(false);
        setAiActionLabel('');
      }
    }
  }, [isWordWinActive, activeWin, aiCustomPrompt, aiStyle, savedApiKey, triggerWiggle]);

  const handleSaveLocalKey = (e) => {
    e?.preventDefault?.();
    const cleaned = keyDraft.trim();
    if (!cleaned) {
      setAiError('Paste your Gemini API key from aistudio.google.com/api-keys first.');
      return;
    }
    try {
      localStorage.setItem(LOCAL_KEY_STORAGE, cleaned);
    } catch { /* ignore storage quota errors */ }
    setSavedApiKey(cleaned);
    setKeyDraft(cleaned);
    setShowKeyText(false);
    setShowKeyPanel(false);
    setAiError('');
    triggerWiggle();
  };

  const handleDeleteLocalKey = () => {
    try {
      localStorage.removeItem(LOCAL_KEY_STORAGE);
    } catch { /* ignore */ }
    setSavedApiKey('');
    setKeyDraft('');
    setShowKeyText(false);
    setShowKeyPanel(true);
    setAiError('');
    triggerWiggle();
  };

  const handleCleanCache = () => {
    let removedTemp = 0;
    try {
      const tempNodes = fs.children('temp');
      tempNodes.forEach((n) => {
        fs.remove(n.id);
        removedTemp += 1;
      });
    } catch { /* ignore */ }
    try {
      clearTransferHistory();
    } catch { /* ignore */ }
    fetchedInitRef.current = false;
    setJokeHistory([]);
    setJokeIdx(-1);
    setAiOutput(null);
    setAiError('');
    setCacheMsg(`Cleaned ${removedTemp} temp file(s) & AI/transfer cache (saved API key kept)`);
    if (cacheTimerRef.current) clearTimeout(cacheTimerRef.current);
    cacheTimerRef.current = setTimeout(() => {
      setCacheMsg('');
      cacheTimerRef.current = null;
    }, 4500);
    triggerWiggle();
  };

  const applyWordAi = useCallback((mode) => {
    if (!aiOutput?.result) return;
    const winId = isWordWinActive && activeWin ? activeWin.id : aiOutput.targetWinId;
    const target = getWordAssistantTarget(winId);
    if (!target) {
      setAiError('Target WinBox Word / Pad window is no longer open.');
      return;
    }
    const ok = target.applyAiText(mode, aiOutput.result, aiOutput.scope);
    if (!ok) {
      setAiError('Selection changed — please re-run or choose Insert / Append.');
      return;
    }
    triggerWiggle();
    const verb = mode === 'insert' ? 'Inserted at cursor' : mode === 'append' ? 'Appended to doc' : `Applied to ${aiOutput.scope}`;
    setAiOutput((prev) => (prev ? { ...prev, appliedMsg: `${verb} (Ctrl+Z to undo)` } : prev));
  }, [aiOutput, isWordWinActive, activeWin, triggerWiggle]);

  if (!open) return null;

  const headerCounter =
    tab === 'jokes'
      ? `#${Math.max(1, jokeIdx + 1)} · ∞`
      : tab === 'tips'
        ? `${tipIdx + 1}/${TIPS.length}`
        : tab === 'wordai'
          ? (isWordWinActive ? (wordCtx?.scope === 'selection' ? 'Sel' : 'Doc') : 'Word')
          : `${guideIdx + 1}/${WINBOX_GUIDES.length}`;

  const handleJokeNext = () => {
    if (jokeLoading) return;
    if (jokeIdx < jokeHistory.length - 1) {
      setJokeIdx((i) => i + 1);
      triggerWiggle();
    } else {
      fetchFreshJoke();
    }
  };

  const handleJokePrev = () => {
    if (jokeIdx > 0) {
      setJokeIdx((i) => i - 1);
      triggerWiggle();
    }
  };

  const handleClippyClick = () => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
    triggerWiggle();
    if (!balloonOpen) {
      setBalloonOpen(true);
      return;
    }
    if (tab === 'jokes') handleJokeNext();
    else if (tab === 'tips') setTipIdx((i) => (i + 1) % TIPS.length);
    else if (tab === 'winbox') {
      setAutoFollowActive(false);
      setGuideIdx((i) => (i + 1) % WINBOX_GUIDES.length);
    }
  };

  const handleClippyContextMenu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    os.showMenu(e.clientX, e.clientY, [
      { label: balloonOpen ? 'Hide Balloon' : 'Show Assistant Balloon', onClick: () => setBalloonOpen((v) => !v) },
      { label: '✨ Word AI Pipeline', onClick: () => { setBalloonOpen(true); setTab('wordai'); } },
      { label: '😄 Tell a Live Joke', onClick: () => { setBalloonOpen(true); setTab('jokes'); fetchFreshJoke(); } },
      { label: '💡 Tips & Tricks', onClick: () => { setBalloonOpen(true); setTab('tips'); } },
      { label: '📘 WinBox App Help', onClick: () => { setBalloonOpen(true); setTab('winbox'); } },
      { sep: true },
      { label: 'Reset Position', onClick: () => setOffset({ x: 0, y: 0 }) },
      { label: 'Hide Office Assistant', onClick: onClose },
    ]);
  };

  return (
    <div
      className="oa-host"
      style={{
        bottom: TASKBAR_H + 6 - offset.y,
        right: 16 - offset.x,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {balloonOpen && (
        <div className="oa-balloon" role="dialog" aria-label="WinBox Office Assistant">
          {/* Header */}
          <div className="oa-head" onPointerDown={startDrag} title="Drag to move Office Assistant">
            <div className="oa-head-left">
              <Icon name="assistant" size={16} />
              <span className="oa-title">WinBox Office Assistant</span>
            </div>
            <div className="oa-head-right">
              <span className="oa-counter">{headerCounter}</span>
              <button
                type="button"
                className="oa-close"
                aria-label="Minimize assistant balloon"
                title="Collapse balloon (click paperclip to reopen)"
                onClick={() => setBalloonOpen(false)}
              >
                ×
              </button>
            </div>
          </div>

          <div className="oa-hairline" />

          {/* Mode Tabs */}
          <div className="oa-tabs oa-tabs-4" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'tips'}
              className={'btn oa-tab ' + (tab === 'tips' ? 'active' : '')}
              onClick={() => setTab('tips')}
            >
              <span>💡</span> <b>Tips</b>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'winbox'}
              className={'btn oa-tab oa-tab-winbox ' + (tab === 'winbox' ? 'active' : '')}
              onClick={() => setTab('winbox')}
            >
              <b>WinBox</b>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'wordai'}
              className={'btn oa-tab oa-tab-ai ' + (tab === 'wordai' ? 'active' : '') + (isWordWinActive ? ' ready' : '')}
              onClick={() => setTab('wordai')}
              title="Gemini Word AI Pipeline (Works in WinBox Word / WinBox Pad)"
            >
              <span>✨</span> <b>Word AI</b>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'jokes'}
              className={'btn oa-tab ' + (tab === 'jokes' ? 'active' : '')}
              onClick={() => setTab('jokes')}
            >
              <span>😄</span> <b>Jokes</b>
            </button>
          </div>

          {/* Tab Content */}
          <div className="oa-body">
            {tab === 'jokes' && (
              <>
                <div className="oa-meta-row">
                  <b className="oa-cat">{currentJoke ? currentJoke.category : 'Live Joke'}</b>
                  <span className="oa-badge">
                    {jokeLoading ? 'Loading…' : currentJoke ? currentJoke.source : 'Safe Mode'}
                  </span>
                </div>
                <div className="oa-text oa-joke-text">
                  {jokeLoading && !currentJoke && <span className="oa-muted">Connecting to live joke service…</span>}
                  {!jokeLoading && currentJoke && (
                    currentJoke.setup ? (
                      <>
                        <div className="oa-setup">{currentJoke.setup}</div>
                        <div className="oa-delivery">{currentJoke.delivery}</div>
                      </>
                    ) : (
                      <div>{currentJoke.text}</div>
                    )
                  )}
                  {jokeLoading && currentJoke && (
                    <span className="oa-muted">Fetching a fresh safe-mode joke…</span>
                  )}
                </div>
              </>
            )}

            {tab === 'tips' && (
              <>
                <div className="oa-meta-row">
                  <b className="oa-cat">{currentTip.title}</b>
                  <span className="oa-badge">WinBox Tip</span>
                </div>
                <div className="oa-text">{currentTip.body}</div>
              </>
            )}

            {tab === 'winbox' && (
              <>
                <div className="oa-wb-picker">
                  <div className="oa-wb-select-wrap">
                    <Icon name={currentGuide.icon} size={16} />
                    <select
                      className="field oa-select"
                      aria-label="Select WinBox application help"
                      value={guideIdx}
                      onChange={(e) => {
                        setAutoFollowActive(false);
                        setGuideIdx(Number(e.target.value));
                      }}
                    >
                      {WINBOX_GUIDES.map((g, idx) => (
                        <option key={g.id} value={idx}>
                          {g.name}{activeWin?.appId === g.id ? ' (Active)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  {activeGuideMatch >= 0 && !isGuideActive && (
                    <button
                      type="button"
                      className="btn oa-sync-btn"
                      title="Jump to currently active window help"
                      onClick={() => {
                        setAutoFollowActive(true);
                        setGuideIdx(activeGuideMatch);
                      }}
                    >
                      Sync
                    </button>
                  )}
                  {isGuideActive && <span className="oa-badge oa-badge-live">Active</span>}
                </div>
                <div className="oa-wb-tagline">{currentGuide.tagline}</div>
                <ul className="oa-wb-list">
                  {currentGuide.bullets.map((b, idx) => (
                    <li key={idx}>{b}</li>
                  ))}
                </ul>
              </>
            )}

            {tab === 'wordai' && (
              <div className="oa-ai-wrap">
                <div className="oa-key-bar">
                  <span className={'oa-key-status ' + (savedApiKey ? 'saved' : 'missing')}>
                    🔑 <b>Local-First</b> ({savedApiKey ? 'Key Saved' : 'No Key Saved'})
                  </span>
                  <div className="oa-key-bar-actions">
                    <a
                      className="oa-get-key"
                      href={GET_KEY_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Get a free Gemini API key in Google AI Studio"
                    >
                      Get key ↗
                    </a>
                    <button
                      type="button"
                      className="oa-key-toggle"
                      onClick={() => setShowKeyPanel((v) => !v)}
                    >
                      {showKeyPanel ? 'Close' : (savedApiKey ? 'Edit' : 'Add key')}
                    </button>
                  </div>
                </div>

                {showKeyPanel && (
                  <form className="oa-key-panel" onSubmit={handleSaveLocalKey}>
                    <div className="oa-key-label-row">
                      <label htmlFor="oa-local-gemini-key"><b>Your Local Gemini API Key:</b></label>
                      <a
                        className="oa-get-key"
                        href={GET_KEY_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Get key ↗
                      </a>
                    </div>
                    <div className="oa-key-input-row">
                      <input
                        id="oa-local-gemini-key"
                        type={showKeyText ? 'text' : 'password'}
                        className="field oa-key-input"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="AIzaSy... (saved locally on this device only)"
                        value={keyDraft}
                        onChange={(e) => setKeyDraft(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn oa-key-eye"
                        title={showKeyText ? 'Hide key' : 'Show key'}
                        onClick={() => setShowKeyText((v) => !v)}
                      >
                        {showKeyText ? '🙈' : '👁'}
                      </button>
                      <button type="submit" className="btn oa-key-save" disabled={!keyDraft.trim()}>
                        Save
                      </button>
                      {savedApiKey && (
                        <button
                          type="button"
                          className="btn oa-key-del"
                          title="Delete saved local key from this browser"
                          onClick={handleDeleteLocalKey}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                    <div className="oa-key-hint">
                      Stored only in your browser (localStorage). Delete anytime on shared devices.
                    </div>
                  </form>
                )}

                {!isWordWinActive ? (
                  <div className="oa-ai-locked">
                    <div className="oa-ai-lock-title">WinBox Word / Pad Only</div>
                    <p className="oa-text" style={{ margin: '3px 0 8px' }}>
                      Focus or open <b>WinBox Word</b> or <b>WinBox Pad</b> to paraphrase, spell check, auto-complete, and transform your selected text (or whole document).
                    </p>
                    <div className="oa-ai-lock-btns">
                      {openWordWins.length > 0 ? (
                        openWordWins.map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            className="btn oa-primary-btn"
                            onClick={() => os.focus(w.id)}
                          >
                            <Icon name={w.icon} size={14} /> <b>Focus {w.title}</b>
                          </button>
                        ))
                      ) : (
                        <>
                          <button type="button" className="btn oa-primary-btn" onClick={() => os.open('word95')}>
                            <Icon name="word95" size={14} /> <b>Open WinBox Word</b>
                          </button>
                          <button type="button" className="btn oa-primary-btn" onClick={() => os.open('wordpad')}>
                            <Icon name="wordpad" size={14} /> <b>Open WinBox Pad</b>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="oa-ai-scope-bar">
                      <span className={'oa-badge ' + (wordCtx?.scope === 'selection' ? 'oa-badge-live' : '')}>
                        {wordCtx?.scope === 'selection'
                          ? `🎯 Selection (${wordCtx.wordCount}w)`
                          : `📄 All Doc (${wordCtx?.docWordCount ?? 0}w)`}
                      </span>
                      <div className="oa-ai-tone-wrap">
                        <span className="oa-muted" style={{ fontSize: 10 }}>Tone:</span>
                        <select
                          className="field oa-ai-tone"
                          aria-label="Rewrite tone"
                          value={aiStyle}
                          onChange={(e) => setAiStyle(e.target.value)}
                          disabled={aiLoading}
                        >
                          <option value="clear">Clear</option>
                          <option value="formal">Formal</option>
                          <option value="concise">Concise</option>
                          <option value="friendly">Friendly</option>
                          <option value="vivid">Vivid</option>
                        </select>
                      </div>
                    </div>

                    {wordCtx?.text?.trim() ? (
                      <div className="oa-ai-snippet" title={wordCtx.text}>
                        “{wordCtx.text.trim().slice(0, 95)}{wordCtx.text.trim().length > 95 ? '…' : ''}”
                      </div>
                    ) : (
                      <div className="oa-ai-snippet oa-muted">
                        Document is empty — type text or click Auto-Complete to start writing.
                      </div>
                    )}

                    <div className="oa-ai-grid">
                      <button type="button" className="btn oa-ai-btn" disabled={aiLoading} onClick={() => runWordAi('paraphrase', 'Paraphrase')}>
                        🔄 Paraphrase
                      </button>
                      <button type="button" className="btn oa-ai-btn" disabled={aiLoading} onClick={() => runWordAi('spellcheck', 'Spell Check')}>
                        ✓ Spell &amp; Fix
                      </button>
                      <button type="button" className="btn oa-ai-btn" disabled={aiLoading} onClick={() => runWordAi('autocomplete', 'Auto-Complete')}>
                        ⚡ Auto-Complete
                      </button>
                      <button type="button" className="btn oa-ai-btn" disabled={aiLoading} onClick={() => runWordAi('summarize', 'Summarize')}>
                        📝 Summarize
                      </button>
                      <button type="button" className="btn oa-ai-btn" disabled={aiLoading} onClick={() => runWordAi('expand', 'Expand')}>
                        ➕ Expand
                      </button>
                      <button type="button" className="btn oa-ai-btn" disabled={aiLoading} onClick={() => runWordAi('bullets', 'Bulletize')}>
                        • Bulletize
                      </button>
                    </div>

                    <form
                      className="oa-ai-custom"
                      onSubmit={(e) => {
                        e.preventDefault();
                        runWordAi('custom', 'Custom');
                      }}
                    >
                      <input
                        type="text"
                        className="field oa-ai-input"
                        placeholder="Custom AI task (e.g. Translate to Greek, Email...)"
                        value={aiCustomPrompt}
                        onChange={(e) => setAiCustomPrompt(e.target.value)}
                        disabled={aiLoading}
                      />
                      <button type="submit" className="btn oa-ai-go" disabled={aiLoading || !aiCustomPrompt.trim()}>
                        Go
                      </button>
                    </form>

                    {aiLoading && (
                      <div className="oa-ai-status">✨ Gemini is running {aiActionLabel} on {wordCtx?.scope === 'selection' ? 'selection' : 'document'}…</div>
                    )}
                    {aiError && <div className="oa-ai-err">{aiError}</div>}

                    {aiOutput && !aiLoading && (
                      <div className="oa-ai-result-card">
                        <div className="oa-ai-result-head">
                          <b>{aiOutput.label} ({aiOutput.scope === 'selection' ? 'Selection' : 'All Doc'})</b>
                          {aiOutput.appliedMsg ? (
                            <span className="oa-ai-applied">{aiOutput.appliedMsg}</span>
                          ) : (
                            <span className="oa-muted">{aiOutput.notes}</span>
                          )}
                        </div>
                        <div className="field oa-ai-result-box">{aiOutput.result}</div>
                        <div className="oa-ai-apply-row">
                          {aiOutput.action === 'autocomplete' ? (
                            <button type="button" className="btn oa-ai-apply" onClick={() => applyWordAi('insert')}>
                              <b>⚡ Insert at Cursor</b>
                            </button>
                          ) : (
                            <button type="button" className="btn oa-ai-apply" onClick={() => applyWordAi('replace')}>
                              <b>✓ Replace {aiOutput.scope === 'selection' ? 'Selection' : 'Doc'}</b>
                            </button>
                          )}
                          <button type="button" className="btn oa-ai-subbtn" onClick={() => applyWordAi(aiOutput.action === 'autocomplete' ? 'replace' : 'insert')}>
                            {aiOutput.action === 'autocomplete' ? 'Replace' : 'Insert'}
                          </button>
                          <button type="button" className="btn oa-ai-subbtn" onClick={() => applyWordAi('append')}>
                            Append
                          </button>
                          <button
                            type="button"
                            className="btn oa-ai-subbtn"
                            title="Copy output to clipboard"
                            onClick={() => {
                              navigator.clipboard?.writeText?.(aiOutput.result);
                              setAiOutput((prev) => (prev ? { ...prev, appliedMsg: 'Copied!' } : prev));
                            }}
                          >
                            Copy
                          </button>
                          <button
                            type="button"
                            className="btn oa-ai-subbtn"
                            title="Clear output"
                            onClick={() => setAiOutput(null)}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div className="oa-sec-warn">
                  Security note: Because browser localStorage keys can be read by browser scripts/extensions or anyone using the same browser profile, use Delete when finished on shared devices.
                </div>
              </div>
            )}
          </div>

          <div className="oa-gold-sep" />

          {/* Footer Action Row */}
          <div className="oa-foot">
            {tab === 'jokes' && (
              <>
                <button
                  type="button"
                  className="btn oa-primary-btn"
                  onClick={fetchFreshJoke}
                  disabled={jokeLoading}
                >
                  <span>🎲</span> <b>{jokeLoading ? 'Fetching…' : 'Tell Another Joke!'}</b>
                </button>
                <div className="oa-nav">
                  <button
                    type="button"
                    className="btn oa-nav-btn"
                    title="Previous joke in history"
                    onClick={handleJokePrev}
                    disabled={jokeIdx <= 0}
                  >
                    &lt;&lt;
                  </button>
                  <button
                    type="button"
                    className="btn oa-nav-btn"
                    title={jokeIdx < jokeHistory.length - 1 ? 'Next joke in history' : 'Fetch fresh live joke'}
                    onClick={handleJokeNext}
                    disabled={jokeLoading}
                  >
                    &gt;&gt;
                  </button>
                </div>
              </>
            )}

            {tab === 'tips' && (
              <>
                <button
                  type="button"
                  className="btn oa-primary-btn"
                  onClick={() => setTipIdx((i) => (i + 1) % TIPS.length)}
                >
                  <span>💡</span> <b>Next Tip!</b>
                </button>
                <div className="oa-nav">
                  <button
                    type="button"
                    className="btn oa-nav-btn"
                    title="Previous tip"
                    onClick={() => setTipIdx((i) => (i - 1 + TIPS.length) % TIPS.length)}
                  >
                    &lt;&lt;
                  </button>
                  <button
                    type="button"
                    className="btn oa-nav-btn"
                    title="Next tip"
                    onClick={() => setTipIdx((i) => (i + 1) % TIPS.length)}
                  >
                    &gt;&gt;
                  </button>
                </div>
              </>
            )}

            {tab === 'winbox' && (
              <>
                <div className="oa-wb-actions">
                  <button
                    type="button"
                    className="btn oa-primary-btn"
                    onClick={() => os.open(currentGuide.id)}
                  >
                    <b>Open {currentGuide.name.replace(/^WinBox\s+/, '')}</b>
                  </button>
                  {(currentGuide.id === 'word95' || currentGuide.id === 'wordpad') && (
                    <button
                      type="button"
                      className="btn oa-help-btn"
                      title="Open Gemini Word AI Pipeline"
                      onClick={() => setTab('wordai')}
                    >
                      ✨ Word AI
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn oa-help-btn"
                    title="Open Windows Help"
                    onClick={() => os.open('help')}
                  >
                    📖
                  </button>
                </div>
                <div className="oa-nav">
                  <button
                    type="button"
                    className="btn oa-nav-btn"
                    title="Previous WinBox app"
                    onClick={() => {
                      setAutoFollowActive(false);
                      setGuideIdx((i) => (i - 1 + WINBOX_GUIDES.length) % WINBOX_GUIDES.length);
                    }}
                  >
                    &lt;&lt;
                  </button>
                  <button
                    type="button"
                    className="btn oa-nav-btn"
                    title="Next WinBox app"
                    onClick={() => {
                      setAutoFollowActive(false);
                      setGuideIdx((i) => (i + 1) % WINBOX_GUIDES.length);
                    }}
                  >
                    &gt;&gt;
                  </button>
                </div>
              </>
            )}

            {tab === 'wordai' && (
              <>
                <span className="oa-muted" style={{ fontSize: 10 }}>
                  {isWordWinActive ? `${wordCtx?.appLabel || 'WinBox Word'} · Gemini AI` : 'Requires WinBox Word / Pad'}
                </span>
                <div className="oa-nav">
                  <button type="button" className="btn oa-nav-btn" onClick={() => setTab('winbox')} title="Back to WinBox App Help">
                    Help
                  </button>
                </div>
              </>
            )}
          </div>

          <div className="oa-bottom-bar">
            <button
              type="button"
              className="oa-bottom-btn"
              title="Clean C:\\Windows\\Temp, SmartTransfer history, and assistant AI/joke cache"
              onClick={handleCleanCache}
            >
              🧹 Clean Cache
            </button>
            <div className="oa-bottom-links">
              <button
                type="button"
                className="oa-terms-btn"
                title="Open GRMagazin WinBox Terms of Use & Privacy Policy in Windows Help"
                onClick={() => os.open('help', { topic: 'terms' })}
              >
                📜 Terms &amp; Privacy Policy
              </button>
              <a
                className="oa-terms-ext"
                href={GRMAGAZIN_TERMS_URL}
                target="_blank"
                rel="noopener noreferrer"
                title="Read GRMagazin Terms online"
              >
                GRMagazin ↗
              </a>
            </div>
          </div>
          {cacheMsg && <div className="oa-cache-msg">✓ {cacheMsg}</div>}

          <div className="oa-pointer-outer" aria-hidden="true" />
          <div className="oa-pointer-inner" aria-hidden="true" />
        </div>
      )}

      {!balloonOpen ? (
        <button
          type="button"
          className="btn oa-pin-btn"
          onClick={() => {
            setBalloonOpen(true);
            triggerWiggle();
          }}
          onContextMenu={handleClippyContextMenu}
          title="Open WinBox Office Assistant"
        >
          <Icon name="assistant" size={16} />
          <b>Clippy 97</b>
        </button>
      ) : (
        <div className="oa-mascot-row">
          <ClippyMascot
            wiggling={wiggling}
            onPointerDown={startDrag}
            onClick={handleClippyClick}
            onContextMenu={handleClippyContextMenu}
          />
        </div>
      )}
    </div>
  );
}
