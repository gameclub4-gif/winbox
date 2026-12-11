import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

const CLIPPY_POSES = [
  { id: 'auto', label: '✨ Auto (Smart)' },
  { id: 'idle', label: '📎 Classic Pin' },
  { id: 'glasses', label: '🤓 Glasses' },
  { id: 'atom', label: '⚛️ AI Atom' },
  { id: 'bulb', label: '💡 Idea Bulb' },
  { id: 'check', label: '✓ Checkmark' },
  { id: 'alert', label: '❗ Alert !' },
  { id: 'bike', label: '🚲 Bicycle' },
  { id: 'music', label: '🎧 DJ Tunes' },
  { id: 'spyglass', label: '🔭 Spyglass' },
  { id: 'pencil', label: '✏️ Sketcher' },
  { id: 'coffee', label: '☕ Coffee' },
  { id: 'wizard', label: '🪄 Wizard' },
  { id: 'shades', label: '😎 Cool Shades' },
  { id: 'spin', label: '🌀 Whirlwind' },
];

const APP_POSE_MAP = {
  magnify: 'spyglass',
  browser: 'atom',
  paint: 'spin',
  notepad: 'check',
  media: 'music',
  sndrec: 'music',
  explorer: 'bike',
  winzip: 'bike',
  inspector: 'bike',
  drives: 'bike',
  recycle: 'bike',
  solitaire: 'coffee',
  minesweeper: 'coffee',
  freecell: 'coffee',
  hearts: 'coffee',
  tetris: 'coffee',
  snake: 'coffee',
  dosgames: 'coffee',
  word95: 'glasses',
  wordpad: 'glasses',
  acrobat: 'glasses',
  help: 'glasses',
  calc: 'bulb',
  sysmon: 'atom',
  control: 'glasses',
  dos: 'shades',
};

const TAB_POSE_MAP = {
  tips: 'bulb',
  winbox: 'pencil',
  wordai: 'shades',
  jokes: 'wizard',
};

function ClippyEyes({
  lx = 44,
  ly = 39,
  rx = 64,
  ry = 40,
  r = 9.8,
  happy = false,
  wide = false,
  squintRight = false,
}) {
  if (happy) {
    return (
      <g>
        <path d={`M ${lx - 6} ${ly + 1} Q ${lx} ${ly - 7} ${lx + 6} ${ly + 1}`} fill="none" stroke="#111" strokeWidth="2.8" strokeLinecap="round" />
        <path d={`M ${rx - 6} ${ry + 1} Q ${rx} ${ry - 7} ${rx + 6} ${ry + 1}`} fill="none" stroke="#111" strokeWidth="2.8" strokeLinecap="round" />
        <path d={`M ${lx - 8} ${ly - 8} Q ${lx} ${ly - 13} ${lx + 7} ${ly - 8}`} fill="none" stroke="#181c24" strokeWidth="2.4" strokeLinecap="round" />
        <path d={`M ${rx - 7} ${ry - 8} Q ${rx} ${ry - 13} ${rx + 8} ${ry - 8}`} fill="none" stroke="#181c24" strokeWidth="2.4" strokeLinecap="round" />
      </g>
    );
  }
  const pr = wide ? r * 0.42 : r * 0.5;
  return (
    <g>
      {/* Left 3D spherical eye */}
      <circle cx={lx} cy={ly} r={r} fill="url(#oa-eye-grad)" stroke="#1b202b" strokeWidth="1.8" />
      <circle cx={lx + 1.5} cy={ly + 0.5} r={pr} fill="#0e1118" className="oa-clippy-eye" />
      <circle cx={lx + 2.8} cy={ly - 1.8} r={pr * 0.34} fill="#ffffff" />
      <circle cx={lx - 0.5} cy={ly + 2.2} r={pr * 0.16} fill="#ffffff" opacity="0.6" />
      {/* Right 3D spherical eye */}
      {squintRight ? (
        <path d={`M ${rx - 6} ${ry + 1} Q ${rx} ${ry - 5} ${rx + 6} ${ry + 1}`} fill="none" stroke="#1b202b" strokeWidth="2.6" strokeLinecap="round" />
      ) : (
        <>
          <circle cx={rx} cy={ry} r={r * 0.94} fill="url(#oa-eye-grad)" stroke="#1b202b" strokeWidth="1.8" />
          <circle cx={rx - 1.2} cy={ry + 0.5} r={pr * 0.94} fill="#0e1118" className="oa-clippy-eye" />
          <circle cx={rx + 0.3} cy={ry - 1.8} r={pr * 0.34} fill="#ffffff" />
          <circle cx={rx - 2.6} cy={ry + 2.2} r={pr * 0.16} fill="#ffffff" opacity="0.6" />
        </>
      )}
      {/* Asymmetric expressive eyebrows */}
      <path
        className="oa-brow-l"
        d={wide ? `M ${lx - 10} ${ly - r - 6} Q ${lx} ${ly - r - 12} ${lx + 7} ${ly - r - 6}` : `M ${lx - 10} ${ly - r - 3} Q ${lx - 1} ${ly - r - 9} ${lx + 7} ${ly - r - 3}`}
        fill="none"
        stroke="#181c24"
        strokeWidth="2.7"
        strokeLinecap="round"
      />
      <path
        className="oa-brow-r"
        d={wide ? `M ${rx - 7} ${ry - r - 7} Q ${rx + 2} ${ry - r - 13} ${rx + 10} ${ry - r - 5}` : `M ${rx - 7} ${ry - r - 5} Q ${rx + 2} ${ry - r - 10} ${rx + 10} ${ry - r - 2}`}
        fill="none"
        stroke="#181c24"
        strokeWidth="2.7"
        strokeLinecap="round"
      />
    </g>
  );
}

function ClippyWire({ d, width = 9.5 }) {
  return (
    <g>
      <path d={d} fill="none" stroke="#2d3340" strokeWidth={width + 2.4} strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke="url(#oa-wire-grad)" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke="url(#oa-wire-hi)" strokeWidth={width * 0.34} strokeLinecap="round" strokeLinejoin="round" opacity="0.88" />
    </g>
  );
}

function ClippyMascot({ pose = 'idle', wiggling, onClick, onPointerDown, onContextMenu }) {
  const stdWireD = 'M 36 95 V 40 C 36 16, 72 16, 72 40 V 86 C 72 101, 47 101, 47 86 V 45 C 47 34, 62 34, 62 45 V 78';

  return (
    <div
      className={'oa-clippy-wrap oa-pose-' + pose + (wiggling ? ' oa-wiggle' : '')}
      data-pose={pose}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title="WinBox Office Assistant (Click to act/morph, right-click for menu & poses, drag to move)"
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick?.(e); } }}
    >
      <svg
        key={pose}
        className="oa-clippy-svg oa-morph-pop"
        viewBox="0 0 110 120"
        width="84"
        height="94"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="oa-wire-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#f3f6fc" />
            <stop offset="48%" stopColor="#aeb6c8" />
            <stop offset="100%" stopColor="#656d80" />
          </linearGradient>
          <linearGradient id="oa-wire-hi" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#d4dceb" />
          </linearGradient>
          <radialGradient id="oa-eye-grad" cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="72%" stopColor="#eef2f8" />
            <stop offset="100%" stopColor="#b8c0d4" />
          </radialGradient>
          <linearGradient id="oa-paper-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fffef4" />
            <stop offset="100%" stopColor="#eee8b2" />
          </linearGradient>
          <radialGradient id="oa-bulb-grad" cx="45%" cy="38%" r="65%">
            <stop offset="0%" stopColor="#fffef0" />
            <stop offset="55%" stopColor="#fde047" />
            <stop offset="100%" stopColor="#f59e0b" />
          </radialGradient>
        </defs>

        {/* Ground Shadow */}
        <ellipse cx="55" cy="111" rx="28" ry="5.5" fill="rgba(0,0,0,0.22)" />

        {pose === 'check' && (
          <g className="oa-pose-check-g">
            <path d="M 24 88 Q 55 78 86 90 L 76 108 Q 50 100 22 106 Z" fill="url(#oa-paper-grad)" stroke="#c4ba78" strokeWidth="1" />
            <ClippyWire d="M 24 64 L 46 89 L 87 28" width={10} />
            <ClippyEyes lx={37} ly={72} rx={58} ry={70} r={8.6} happy />
            <path d="M 86 14 L 88 20 L 94 22 L 88 24 L 86 30 L 84 24 L 78 22 L 84 20 Z" fill="#facc15" stroke="#b45309" strokeWidth="0.8" />
          </g>
        )}

        {pose === 'alert' && (
          <g className="oa-pose-alert-g">
            <ClippyWire d="M 55 18 C 66 18, 66 56, 55 71 C 44 56, 44 18, 55 18" width={8.5} />
            <circle cx="55" cy="92" r="7.5" fill="url(#oa-wire-grad)" stroke="#2d3340" strokeWidth="1.6" />
            <circle cx="53" cy="90" r="2.2" fill="#ffffff" opacity="0.8" />
            <ClippyEyes lx={44} ly={42} rx={66} ry={42} r={9.2} wide />
          </g>
        )}

        {pose === 'atom' && (
          <g className="oa-pose-atom-g">
            <g className="oa-atom-orbit">
              <ellipse cx="55" cy="58" rx="34" ry="13" fill="none" stroke="#656d80" strokeWidth="5.2" transform="rotate(-28 55 58)" />
              <ellipse cx="55" cy="58" rx="34" ry="13" fill="none" stroke="url(#oa-wire-grad)" strokeWidth="3.2" transform="rotate(-28 55 58)" />
              <ellipse cx="55" cy="58" rx="34" ry="13" fill="none" stroke="#656d80" strokeWidth="5.2" transform="rotate(28 55 58)" />
              <ellipse cx="55" cy="58" rx="34" ry="13" fill="none" stroke="url(#oa-wire-grad)" strokeWidth="3.2" transform="rotate(28 55 58)" />
              <ellipse cx="55" cy="58" rx="34" ry="13" fill="none" stroke="#656d80" strokeWidth="5.2" transform="rotate(90 55 58)" />
              <ellipse cx="55" cy="58" rx="34" ry="13" fill="none" stroke="url(#oa-wire-grad)" strokeWidth="3.2" transform="rotate(90 55 58)" />
              <circle cx="26" cy="44" r="4.2" fill="#38bdf8" stroke="#0369a1" strokeWidth="1.2" />
              <circle cx="83" cy="72" r="4.2" fill="#facc15" stroke="#a16207" strokeWidth="1.2" />
            </g>
            <ClippyEyes lx={46} ly={56} rx={64} ry={56} r={8.6} />
          </g>
        )}

        {pose === 'spin' && (
          <g className="oa-pose-spin-g">
            <g className="oa-spin-body">
              <ellipse cx="55" cy="95" rx="10" ry="3.5" fill="none" stroke="#4c5263" strokeWidth="4.5" />
              <ellipse cx="55" cy="83" rx="16" ry="5" fill="none" stroke="url(#oa-wire-grad)" strokeWidth="5" />
              <ellipse cx="55" cy="69" rx="23" ry="6.5" fill="none" stroke="#4c5263" strokeWidth="6.5" />
              <ellipse cx="55" cy="69" rx="23" ry="6.5" fill="none" stroke="url(#oa-wire-grad)" strokeWidth="4.5" />
              <ellipse cx="55" cy="52" rx="29" ry="7.5" fill="none" stroke="#4c5263" strokeWidth="7" />
              <ellipse cx="55" cy="52" rx="29" ry="7.5" fill="none" stroke="url(#oa-wire-grad)" strokeWidth="5" />
            </g>
            <ClippyEyes lx={44} ly={38} rx={66} ry={39} r={9.2} wide />
          </g>
        )}

        {pose === 'bike' && (
          <g className="oa-idle-bob">
            {/* Bike frame */}
            <path d="M 33 78 L 53 78 L 69 54 L 44 54 Z M 53 78 L 42 48 M 69 54 L 77 78 M 65 44 L 74 44 L 69 54" fill="none" stroke="#2d3340" strokeWidth="5.2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M 33 78 L 53 78 L 69 54 L 44 54 Z M 53 78 L 42 48 M 69 54 L 77 78 M 65 44 L 74 44 L 69 54" fill="none" stroke="url(#oa-wire-grad)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
            {/* Saddle */}
            <path d="M 36 47 Q 43 44 49 48" fill="none" stroke="#1e293b" strokeWidth="4" strokeLinecap="round" />
            {/* Rotating spokes behind eye wheels */}
            <g className="oa-wheel-spin" style={{ transformOrigin: '33px 78px' }}>
              <circle cx="33" cy="78" r="14.5" fill="none" stroke="#334155" strokeWidth="3.2" />
              <path d="M 20 78 L 46 78 M 33 65 L 33 91" stroke="#94a3b8" strokeWidth="1.2" />
            </g>
            <g className="oa-wheel-spin" style={{ transformOrigin: '77px 78px' }}>
              <circle cx="77" cy="78" r="14.5" fill="none" stroke="#334155" strokeWidth="3.2" />
              <path d="M 64 78 L 90 78 M 77 65 L 77 91" stroke="#94a3b8" strokeWidth="1.2" />
            </g>
            <ClippyEyes lx={33} ly={78} rx={77} ry={78} r={10.2} />
          </g>
        )}

        {pose === 'bulb' && (
          <g className="oa-idle-bob">
            {/* Radiant idea rays */}
            <g className="oa-bulb-rays" stroke="#f59e0b" strokeWidth="2.4" strokeLinecap="round">
              <line x1="55" y1="6" x2="55" y2="14" />
              <line x1="25" y1="18" x2="31" y2="24" />
              <line x1="85" y1="18" x2="79" y2="24" />
              <line x1="15" y1="45" x2="23" y2="47" />
              <line x1="95" y1="45" x2="87" y2="47" />
            </g>
            {/* Bulb glass */}
            <path d="M 36 69 C 24 55, 29 21, 55 21 C 81 21, 86 55, 74 69 C 69 75, 67 80, 67 85 H 43 C 43 80, 41 75, 36 69 Z" fill="url(#oa-bulb-grad)" stroke="#b45309" strokeWidth="2" opacity="0.92" />
            {/* Screw base */}
            <rect x="44" y="85" width="22" height="12" rx="3" fill="url(#oa-wire-grad)" stroke="#334155" strokeWidth="1.5" />
            <line x1="45" y1="89" x2="65" y2="89" stroke="#475569" strokeWidth="1.4" />
            <line x1="45" y1="93" x2="65" y2="93" stroke="#475569" strokeWidth="1.4" />
            <path d="M 49 97 L 61 97 L 58 103 L 52 103 Z" fill="#334155" />
            {/* Wire filament inside */}
            <path d="M 48 84 V 64 C 48 56, 62 56, 62 64 V 84" fill="none" stroke="#b45309" strokeWidth="2.4" strokeLinecap="round" />
            <ClippyEyes lx={45} ly={47} rx={65} ry={47} r={8.6} />
          </g>
        )}

        {pose === 'coffee' && (
          <g className="oa-idle-bob">
            {/* Rising steam */}
            <g className="oa-steam-float" fill="none" stroke="#94a3b8" strokeWidth="2.2" strokeLinecap="round">
              <path d="M 41 44 Q 36 35 42 26" />
              <path d="M 55 41 Q 60 31 54 22" />
              <path d="M 69 44 Q 65 35 70 27" />
            </g>
            {/* Top of paperclip peeking behind mug */}
            <ClippyWire d="M 38 70 V 42 C 38 20, 70 20, 70 42 V 70" width={9} />
            {/* Mug handle & body */}
            <path d="M 74 62 C 88 62, 88 86, 74 86" fill="none" stroke="#334155" strokeWidth="6" strokeLinecap="round" />
            <path d="M 74 62 C 88 62, 88 86, 74 86" fill="none" stroke="#e2e8f0" strokeWidth="3.2" strokeLinecap="round" />
            <rect x="29" y="54" width="46" height="44" rx="6" fill="url(#oa-wire-grad)" stroke="#1e293b" strokeWidth="2" />
            <ellipse cx="52" cy="54" rx="23" ry="4.5" fill="#78350f" stroke="#1e293b" strokeWidth="1.5" />
            <text x="52" y="81" fontSize="11" fontWeight="bold" textAnchor="middle" fill="#1e3a8a" fontFamily="sans-serif">Win95</text>
            <ClippyEyes lx={44} ly={41} rx={62} ry={41} r={8.8} />
          </g>
        )}

        {(pose === 'idle' || pose === 'glasses' || pose === 'music' || pose === 'spyglass' || pose === 'pencil' || pose === 'wizard' || pose === 'shades') && (
          <g className={pose === 'music' ? 'oa-music-bob' : 'oa-idle-bob'}>
            {pose === 'pencil' && (
              <path d="M 22 92 Q 56 80 88 94 L 78 109 Q 50 100 20 107 Z" fill="url(#oa-paper-grad)" stroke="#c4ba78" strokeWidth="1" />
            )}

            <ClippyWire d={stdWireD} width={9.5} />

            {pose === 'music' && (
              <g>
                <path d="M 30 42 C 30 14, 80 14, 80 42" fill="none" stroke="#222834" strokeWidth="4.5" strokeLinecap="round" />
                <rect x="25" y="33" width="9" height="19" rx="4" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.4" />
                <rect x="75" y="33" width="9" height="19" rx="4" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.4" />
                <text x="15" y="25" fontSize="13" fill="#4f46e5" fontWeight="bold">♪</text>
                <text x="86" y="22" fontSize="12" fill="#008080" fontWeight="bold">♫</text>
              </g>
            )}

            {pose === 'wizard' && (
              <g>
                <polygon points="54,2 32,27 78,27" fill="#1e3a8a" stroke="#0f172a" strokeWidth="1.6" />
                <ellipse cx="55" cy="27" rx="28" ry="5.5" fill="#1d4ed8" stroke="#0f172a" strokeWidth="1.5" />
                <path d="M 52 10 L 53.5 14 L 57.5 15 L 53.5 16 L 52 20 L 50.5 16 L 46.5 15 L 50.5 14 Z" fill="#facc15" />
                <circle cx="62" cy="20" r="1.5" fill="#facc15" />
                <circle cx="44" cy="21" r="1.3" fill="#fde047" />
                {/* Magic wand */}
                <line x1="74" y1="68" x2="96" y2="42" stroke="#451a03" strokeWidth="3.2" strokeLinecap="round" />
                <path d="M 96 34 L 98 40 L 104 42 L 98 44 L 96 50 L 94 44 L 88 42 L 94 40 Z" fill="#facc15" stroke="#b45309" strokeWidth="0.9" />
              </g>
            )}

            <ClippyEyes
              lx={44}
              ly={39}
              rx={64}
              ry={40}
              r={9.8}
              squintRight={pose === 'spyglass'}
            />

            {pose === 'glasses' && (
              <g>
                <rect x="33" y="30" width="21" height="17" rx="3" fill="rgba(191,219,254,0.22)" stroke="#1e293b" strokeWidth="2.2" />
                <rect x="55" y="31" width="20" height="17" rx="3" fill="rgba(191,219,254,0.22)" stroke="#1e293b" strokeWidth="2.2" />
                <path d="M 54 38 L 55 38" stroke="#1e293b" strokeWidth="2.4" />
                <path d="M 36 33 L 41 33 M 58 34 L 63 34" stroke="#ffffff" strokeWidth="1.3" strokeLinecap="round" opacity="0.85" />
              </g>
            )}

            {pose === 'shades' && (
              <g>
                <rect x="32" y="31" width="22" height="15" rx="4" fill="#0f172a" stroke="#000" strokeWidth="1.6" />
                <rect x="55" y="32" width="21" height="15" rx="4" fill="#0f172a" stroke="#000" strokeWidth="1.6" />
                <line x1="53" y1="36" x2="56" y2="36" stroke="#000" strokeWidth="2.5" />
                <line x1="36" y1="35" x2="43" y2="42" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" opacity="0.7" />
                <line x1="59" y1="36" x2="66" y2="43" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" opacity="0.7" />
              </g>
            )}

            {pose === 'spyglass' && (
              <g>
                <polygon points="56,37 98,30 98,46 56,43" fill="url(#oa-paper-grad)" stroke="#8b7e42" strokeWidth="1.4" />
                <line x1="70" y1="35" x2="70" y2="44" stroke="#b5a662" strokeWidth="1.2" />
                <line x1="84" y1="32.5" x2="84" y2="45" stroke="#b5a662" strokeWidth="1.2" />
                <ellipse cx="98" cy="38" rx="2.5" ry="8" fill="#bae6fd" stroke="#8b7e42" strokeWidth="1.2" />
              </g>
            )}

            {pose === 'pencil' && (
              <g transform="rotate(-28 72 68)">
                <rect x="65" y="36" width="11" height="44" fill="#facc15" stroke="#854d0e" strokeWidth="1.3" />
                <rect x="65" y="30" width="11" height="6" fill="#fda4af" stroke="#881337" strokeWidth="1.2" />
                <rect x="65" y="35" width="11" height="4" fill="#cbd5e1" stroke="#475569" strokeWidth="1" />
                <polygon points="65,80 76,80 70.5,93" fill="#fed7aa" stroke="#854d0e" strokeWidth="1.2" />
                <polygon points="68.5,88 72.5,88 70.5,93" fill="#1e293b" />
              </g>
            )}
          </g>
        )}
      </svg>
    </div>
  );
}

const OfficeAssistant = memo(function OfficeAssistant({ open, onClose }) {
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

  // Clippy transforms, wiggle & drag positioning
  const [poseOverride, setPoseOverride] = useState('auto');
  const [poseMode, setPoseMode] = useState('none'); // 'none' | 'tab' | 'app'
  const [showPosePicker, setShowPosePicker] = useState(false);
  const [transientPose, setTransientPose] = useState('');
  const [luckyNotice, setLuckyNotice] = useState(null);
  const [wiggling, setWiggling] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef(null);
  const didDragRef = useRef(false);
  const fetchedInitRef = useRef(false);
  const jokeReqIdRef = useRef(0);
  const wiggleTimerRef = useRef(null);
  const cacheTimerRef = useRef(null);
  const poseTimerRef = useRef(null);
  const luckyTimerRef = useRef(null);
  const prevOpenWinIdsRef = useRef([]);
  const prevActiveWinIdRef = useRef(st.active || null);

  const triggerWiggle = useCallback(() => {
    if (wiggleTimerRef.current) clearTimeout(wiggleTimerRef.current);
    setWiggling(true);
    wiggleTimerRef.current = setTimeout(() => {
      setWiggling(false);
      wiggleTimerRef.current = null;
    }, 650);
  }, []);

  const flashPose = useCallback((poseName, ms = 2200) => {
    if (poseTimerRef.current) clearTimeout(poseTimerRef.current);
    setTransientPose(poseName);
    poseTimerRef.current = setTimeout(() => {
      setTransientPose('');
      poseTimerRef.current = null;
    }, ms);
  }, []);

  const dismissLucky = useCallback(() => {
    if (luckyTimerRef.current) {
      clearTimeout(luckyTimerRef.current);
      luckyTimerRef.current = null;
    }
    if (poseTimerRef.current) {
      clearTimeout(poseTimerRef.current);
      poseTimerRef.current = null;
    }
    setLuckyNotice(null);
    setTransientPose('');
  }, []);

  const selectTab = useCallback((nextTab) => {
    setTab(nextTab);
    setPoseMode('tab');
    triggerWiggle();
  }, [triggerWiggle]);

  useEffect(() => () => {
    if (wiggleTimerRef.current) clearTimeout(wiggleTimerRef.current);
    if (cacheTimerRef.current) clearTimeout(cacheTimerRef.current);
    if (poseTimerRef.current) clearTimeout(poseTimerRef.current);
    if (luckyTimerRef.current) clearTimeout(luckyTimerRef.current);
  }, []);

  // Auto-open balloon when reopened from Quick Launch / Start Menu
  const prevOpenRef = useRef(open);
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setBalloonOpen(true);
    }
    prevOpenRef.current = open;
  }, [open]);

  // React to "I'm Feeling Lucky" clicks in WinBox Explorer
  useEffect(() => {
    const onLucky = (e) => {
      const detail = e?.detail || {};
      const message = typeof detail.message === 'string' && detail.message.trim()
        ? detail.message
        : 'you are very lucky bro you find 100 Amazing free apps !!!';
      const pose = typeof detail.pose === 'string' && detail.pose.trim() ? detail.pose : 'shades';
      const durationMs = Number(detail.durationMs) > 0 ? Number(detail.durationMs) : 7000;
      setBalloonOpen(true);
      setShowPosePicker(false);
      setLuckyNotice({ message });
      if (luckyTimerRef.current) clearTimeout(luckyTimerRef.current);
      luckyTimerRef.current = setTimeout(() => {
        setLuckyNotice(null);
        luckyTimerRef.current = null;
      }, durationMs);
      flashPose(pose, durationMs);
      triggerWiggle();
    };
    window.addEventListener('win95-assistant-lucky', onLucky);
    return () => window.removeEventListener('win95-assistant-lucky', onLucky);
  }, [flashPose, triggerWiggle]);

  // Active window awareness for WinBox Smart Help & Word AI (strictly WinBox Word / Pad)
  const activeWin = useMemo(() => st.wins.find((w) => w.id === st.active) || null, [st.wins, st.active]);
  const openNonMinWin = useMemo(() => {
    if (activeWin && !activeWin.min) return activeWin;
    for (let k = st.wins.length - 1; k >= 0; k--) {
      if (!st.wins[k].min) return st.wins[k];
    }
    return null;
  }, [activeWin, st.wins]);

  useEffect(() => {
    const curIds = st.wins.filter((w) => !w.min).map((w) => w.id);
    const prevIds = prevOpenWinIdsRef.current;
    const openedNew = curIds.some((id) => !prevIds.includes(id));
    const activeChanged = (st.active || null) !== prevActiveWinIdRef.current && Boolean(openNonMinWin);

    if (curIds.length === 0) {
      setPoseMode('none');
    } else if (openedNew || activeChanged) {
      setPoseMode('app');
    }

    prevOpenWinIdsRef.current = curIds;
    prevActiveWinIdRef.current = st.active || null;
  }, [st.wins, st.active, openNonMinWin]);

  const flyoutFlipRight = useMemo(() => {
    const vw = st.vp?.w || (typeof window !== 'undefined' ? window.innerWidth : 1024);
    const balloonLeft = vw - (16 - offset.x) - 372;
    return balloonLeft < 215;
  }, [st.vp, offset.x]);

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
      flashPose('check', 2000);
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
  }, [isWordWinActive, activeWin, aiCustomPrompt, aiStyle, savedApiKey, flashPose, triggerWiggle]);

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
    flashPose('check', 2200);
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
    flashPose('check', 2200);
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
    flashPose('check', 2200);
    triggerWiggle();
    const verb = mode === 'insert' ? 'Inserted at cursor' : mode === 'append' ? 'Appended to doc' : `Applied to ${aiOutput.scope}`;
    setAiOutput((prev) => (prev ? { ...prev, appliedMsg: `${verb} (Ctrl+Z to undo)` } : prev));
  }, [aiOutput, isWordWinActive, activeWin, flashPose, triggerWiggle]);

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

  const effectivePose = (() => {
    if (luckyNotice && transientPose) return transientPose;
    if (poseOverride !== 'auto') return poseOverride;
    if (aiLoading) return 'atom';
    if (jokeLoading) return 'spin';
    if (aiError) return 'alert';
    if (transientPose) return transientPose;
    if (poseMode === 'tab') return TAB_POSE_MAP[tab] || 'idle';
    if (poseMode === 'app' && openNonMinWin) {
      return APP_POSE_MAP[openNonMinWin.appId] || 'glasses';
    }
    return 'idle';
  })();

  const handleClippyClick = (e) => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
    triggerWiggle();
    if (!balloonOpen) {
      setBalloonOpen(true);
      return;
    }
    if (e?.shiftKey || tab === 'wordai') {
      const cycle = ['glasses', 'bulb', 'atom', 'check', 'bike', 'wizard', 'shades', 'coffee', 'pencil', 'spyglass', 'music', 'spin', 'idle'];
      const curIdx = cycle.indexOf(effectivePose);
      flashPose(cycle[(curIdx + 1) % cycle.length], 2400);
      return;
    }
    if (tab === 'jokes') {
      setPoseMode('tab');
      handleJokeNext();
    } else if (tab === 'tips') {
      setPoseMode('tab');
      setTipIdx((i) => (i + 1) % TIPS.length);
    } else if (tab === 'winbox') {
      setPoseMode('tab');
      setAutoFollowActive(false);
      setGuideIdx((i) => (i + 1) % WINBOX_GUIDES.length);
    }
  };

  const handleClippyContextMenu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    os.showMenu(e.clientX, e.clientY, [
      { label: balloonOpen ? 'Hide Balloon' : 'Show Assistant Balloon', onClick: () => setBalloonOpen((v) => !v) },
      { label: '✨ Word AI Pipeline', onClick: () => { setBalloonOpen(true); selectTab('wordai'); } },
      { label: '😄 Tell a Live Joke', onClick: () => { setBalloonOpen(true); selectTab('jokes'); fetchFreshJoke(); } },
      { label: '💡 Tips & Tricks', onClick: () => { setBalloonOpen(true); selectTab('tips'); } },
      { label: '📘 WinBox App Help', onClick: () => { setBalloonOpen(true); selectTab('winbox'); } },
      { sep: true },
      {
        label: '🎭 Pin Transform Pose',
        subAlign: 'left',
        sub: CLIPPY_POSES.map((p) => ({
          label: p.label,
          checked: poseOverride === p.id,
          radio: true,
          onClick: () => {
            setPoseOverride(p.id);
            triggerWiggle();
          },
        })),
      },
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
          {showPosePicker && (
            <div
              className={'oa-pose-flyout' + (flyoutFlipRight ? ' flip-right' : '')}
              role="menu"
              aria-label="Pin Transform Options"
            >
              <div className="oa-pose-fly-head">
                <span>🎭 Pin Transforms</span>
                <button
                  type="button"
                  className="oa-close"
                  aria-label="Close transform picker"
                  onClick={() => setShowPosePicker(false)}
                >
                  ×
                </button>
              </div>
              <div className="oa-pose-grid">
                {CLIPPY_POSES.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={'btn oa-pose-opt ' + (poseOverride === p.id ? 'active' : '') + (p.id === 'auto' ? ' full' : '')}
                    onClick={() => {
                      setPoseOverride(p.id);
                      triggerWiggle();
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Header */}
          <div className="oa-head" onPointerDown={startDrag} title="Drag to move Office Assistant">
            <div className="oa-head-left">
              <Icon name="assistant" size={16} />
              <span className="oa-title">WinBox Office Assistant</span>
            </div>
            <div className="oa-head-right">
              <button
                type="button"
                className={'oa-pose-btn' + (showPosePicker || poseOverride !== 'auto' ? ' active' : '')}
                title="Pin Transform Poses (opens on left side)"
                onClick={() => setShowPosePicker((v) => !v)}
              >
                🎭
              </button>
              <span className="oa-counter">{headerCounter}</span>
              <button
                type="button"
                className="oa-close"
                aria-label="Minimize assistant balloon"
                title="Collapse balloon (click paperclip to reopen)"
                onClick={() => {
                  setShowPosePicker(false);
                  setBalloonOpen(false);
                  if (!openNonMinWin) setPoseMode('none');
                }}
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
              onClick={() => selectTab('tips')}
            >
              <span>💡</span> <b>Tips</b>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'winbox'}
              className={'btn oa-tab oa-tab-winbox ' + (tab === 'winbox' ? 'active' : '')}
              onClick={() => selectTab('winbox')}
            >
              <b>WinBox</b>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'wordai'}
              className={'btn oa-tab oa-tab-ai ' + (tab === 'wordai' ? 'active' : '') + (isWordWinActive ? ' ready' : '')}
              onClick={() => selectTab('wordai')}
              title="Gemini Word AI Pipeline (Works in WinBox Word / WinBox Pad)"
            >
              <span>✨</span> <b>Word AI</b>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'jokes'}
              className={'btn oa-tab ' + (tab === 'jokes' ? 'active' : '')}
              onClick={() => selectTab('jokes')}
            >
              <span>😄</span> <b>Jokes</b>
            </button>
          </div>

          {/* Tab Content */}
          <div className="oa-body">
            {luckyNotice && (
              <div className="oa-lucky-banner" role="status" aria-live="polite">
                <span className="oa-lucky-ico" aria-hidden="true">😎</span>
                <span className="oa-lucky-text">{luckyNotice.message}</span>
                <button
                  type="button"
                  className="oa-close oa-lucky-close"
                  aria-label="Dismiss lucky message"
                  onClick={dismissLucky}
                >
                  ×
                </button>
              </div>
            )}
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
            pose={effectivePose}
            wiggling={wiggling}
            onPointerDown={startDrag}
            onClick={handleClippyClick}
            onContextMenu={handleClippyContextMenu}
          />
        </div>
      )}
    </div>
  );
});

export default OfficeAssistant;
