import { useState, useRef, useEffect, useCallback, lazy, Suspense } from 'react';
import { useOS } from '../os/OS.jsx';
import { MenuBar, StatusBar, Dialog } from '../os/widgets.jsx';
import * as fs from '../os/fs.js';
import { pickLocalFiles, saveLocalFile } from '../os/localFiles.js';
import { rtfToHtml, htmlToRtf, sanitizeHtmlForEditor, wrapStandaloneHtml } from '../utils/rtf.js';
import * as SmartTransfer from '../os/smartTransfer.js';
import { pickImageDialog, receiveConflictDialog, openTransferHistoryDialog } from '../os/smartTransferUI.jsx';
import { useVoiceDictation, VOICE_LANGUAGES, formatDictatedChunk } from '../utils/voiceDictation.js';
import { registerWordAssistantTarget, notifyWordAssistantChange } from '../os/wordAssistantBridge.js';

const SpellCheckDialog = lazy(() => import('../utils/spellCheckDialog.jsx'));
const SpellBrowserDialog = lazy(() => import('../utils/spellBrowserDialog.jsx'));

let _wpSpellModsPromise = null;
function loadWordPadSpellMods() {
  if (!_wpSpellModsPromise) {
    _wpSpellModsPromise = Promise.all([
      import('../utils/spellCheck.js'),
      import('../utils/spellDictionaries.js'),
    ]).then(([spellMod, dictMod]) => ({ spellMod, dictMod }));
  }
  return _wpSpellModsPromise;
}

const _spellHighlightRegistry = new Map();
function syncGlobalSpellHighlights() {
  if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return;
  const errRanges = [];
  const localRanges = [];
  const activeRanges = [];
  for (const entry of _spellHighlightRegistry.values()) {
    if (entry.err?.length) errRanges.push(...entry.err);
    if (entry.local?.length) localRanges.push(...entry.local);
    if (entry.active) activeRanges.push(entry.active);
  }
  if (errRanges.length) CSS.highlights.set('wp-spell-err', new Highlight(...errRanges));
  else CSS.highlights.delete('wp-spell-err');
  if (localRanges.length) CSS.highlights.set('wp-spell-local', new Highlight(...localRanges));
  else CSS.highlights.delete('wp-spell-local');
  if (activeRanges.length) CSS.highlights.set('wp-spell-active', new Highlight(...activeRanges));
  else CSS.highlights.delete('wp-spell-active');
}

const FONTS = ['Arial', 'Times New Roman', 'Courier New', 'Georgia', 'Tahoma', 'Verdana'];
const SIZES = [
  ['1', '8'], ['2', '10'], ['3', '12'], ['4', '14'], ['5', '18'], ['6', '24'], ['7', '36'],
];
const DOC_TYPES = [
  {
    description: 'Word, OpenDocument & WordPad Files (DOCX, DOC, ODT, RTF, HTML, ZIP)',
    accept: {
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
      'application/msword': ['.doc'],
      'application/vnd.oasis.opendocument.text': ['.odt', '.fodt'],
      'application/rtf': ['.rtf'],
      'text/html': ['.html', '.htm'],
      'application/zip': ['.zip'],
      'text/plain': ['.txt', '.md'],
    },
  },
];

function blobToDataUrl(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result || ''));
    r.onerror = () => rej(r.error || new Error('Failed to read file'));
    r.readAsDataURL(blob);
  });
}

function WpIcon({ name, color = '#000000', bgColor = '#ffff00' }) {
  switch (name) {
    case 'new':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M3 1h7l3 3v11H3z" fill="#fff" />
          <path d="M2 1h8v1H3v12h9V4h1v11H2z" fill="#000" />
          <path d="M10 1h1v3h3v1h-4z" fill="#808080" />
          <rect x="10" y="2" width="1" height="2" fill="#dfdfdf" />
          <rect x="11" y="3" width="1" height="1" fill="#dfdfdf" />
        </svg>
      );
    case 'open-c':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M1 3h5l1 1h6v2H4L2 12H1z" fill="#c0c000" />
          <path d="M1 2h5l1 1h6v1H7L6 3H2v8H1z" fill="#000" />
          <path d="M4 6h11l-2 7H2z" fill="#ff0" />
          <path d="M4 5h11v1H4zm-1 1h1v1H3zm-1 2h1v4H2zm11 4h1v1H3v-1h10zm1-5h1v5h-1z" fill="#000" />
          <rect x="9" y="10" width="7" height="6" fill="#c0c0c0" />
          <path d="M9 10h7v1H9zm0 5h7v1H9zm0-5h1v6H9zm6 0h1v6h-1z" fill="#000" />
          <path d="M11 11h3v1h-2v2h2v1h-3z" fill="#000080" />
          <rect x="14" y="12" width="1" height="1" fill="#008000" />
        </svg>
      );
    case 'open-pc':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M1 3h5l1 1h6v2H4L2 12H1z" fill="#c0c000" />
          <path d="M1 2h5l1 1h6v1H7L6 3H2v8H1z" fill="#000" />
          <path d="M4 6h11l-2 7H2z" fill="#ff0" />
          <path d="M4 5h11v1H4zm-1 1h1v1H3zm-1 2h1v4H2zm11 4h1v1H3v-1h10zm1-5h1v5h-1z" fill="#000" />
          <rect x="8" y="9" width="8" height="6" fill="#c0c0c0" />
          <path d="M8 9h8v6H8z" fill="none" stroke="#000" />
          <rect x="9" y="10" width="6" height="4" fill="#008080" />
          <rect x="11" y="15" width="2" height="1" fill="#000" />
          <rect x="9" y="15" width="6" height="1" fill="#808080" />
        </svg>
      );
    case 'save':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M1 1h12l2 2v12H1z" fill="#000080" />
          <path d="M1 1h12v1H2v12h12V3h1v12H1z" fill="#000" />
          <rect x="4" y="1" width="7" height="5" fill="#c0c0c0" />
          <rect x="8" y="2" width="2" height="3" fill="#000080" />
          <rect x="3" y="8" width="10" height="6" fill="#fff" />
          <rect x="4" y="10" width="8" height="1" fill="#808080" />
          <rect x="4" y="12" width="6" height="1" fill="#808080" />
        </svg>
      );
    case 'save-pc':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M1 1h11l2 2v11H1z" fill="#000080" />
          <path d="M1 1h11v1H2v11h11V3h1v11H1z" fill="#000" />
          <rect x="4" y="1" width="6" height="5" fill="#c0c0c0" />
          <rect x="7" y="2" width="2" height="3" fill="#000080" />
          <rect x="3" y="8" width="7" height="5" fill="#fff" />
          <rect x="8" y="9" width="8" height="6" fill="#c0c0c0" />
          <rect x="9" y="10" width="6" height="4" fill="#008080" />
          <rect x="8" y="9" width="8" height="1" fill="#000" />
          <rect x="8" y="14" width="8" height="1" fill="#000" />
          <rect x="8" y="9" width="1" height="6" fill="#000" />
          <rect x="15" y="9" width="1" height="6" fill="#000" />
          <rect x="10" y="15" width="4" height="1" fill="#000" />
        </svg>
      );
    case 'image':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="1" y="2" width="14" height="12" fill="#c0c0c0" />
          <path d="M1 2h14v1H2v10h12V2h1v12H1z" fill="#000" />
          <rect x="2" y="3" width="12" height="7" fill="#00ffff" />
          <rect x="4" y="4" width="2" height="2" fill="#ff0" />
          <path d="M2 10l3-4 3 3 2-2 4 3v3H2z" fill="#008000" />
          <path d="M5 6l2 2-1 1-2-1z" fill="#fff" />
        </svg>
      );
    case 'rtf':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M2 1h8l3 3v11H2z" fill="#fff" />
          <path d="M2 1h8v1H3v12h9V4h1v11H2z" fill="#000" />
          <path d="M10 1h1v3h2v1h-3z" fill="#808080" />
          <rect x="4" y="3" width="4" height="1" fill="#000080" />
          <rect x="4" y="5" width="7" height="1" fill="#808080" />
          <rect x="4" y="7" width="7" height="1" fill="#808080" />
          <rect x="3" y="9" width="10" height="5" fill="#000080" />
          <path d="M4 10h2v1H5v2H4zm4 0h3v1h-1v2H9v-2H8zm4 0h1v3h-1z" fill="#fff" />
        </svg>
      );
    case 'html':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M2 1h8l3 3v11H2z" fill="#fff" />
          <path d="M2 1h8v1H3v12h9V4h1v11H2z" fill="#000" />
          <path d="M10 1h1v3h2v1h-3z" fill="#808080" />
          <rect x="5" y="3" width="4" height="4" fill="#008080" />
          <rect x="6" y="4" width="2" height="2" fill="#00ff00" />
          <rect x="3" y="9" width="10" height="5" fill="#008080" />
          <path d="M4 10h1v1h1v-1h1v3H6v-1H5v1H4zm4 0h3v1h-1v2H9v-2H8zm4 0h1v3h-1z" fill="#fff" />
        </svg>
      );
    case 'zip':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M2 3h5l1 1h6v10H2z" fill="#ff0" />
          <path d="M2 2h5l1 1h6v11H2zm1 2v9h10V4H7L6 3H3z" fill="#000" />
          <rect x="7" y="4" width="2" height="9" fill="#808080" />
          <rect x="7" y="5" width="1" height="1" fill="#fff" />
          <rect x="8" y="6" width="1" height="1" fill="#000" />
          <rect x="7" y="7" width="1" height="1" fill="#fff" />
          <rect x="8" y="8" width="1" height="1" fill="#000" />
          <rect x="6" y="10" width="4" height="3" fill="#c0c0c0" />
          <rect x="7" y="11" width="2" height="1" fill="#000080" />
        </svg>
      );
    case 'undo':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M6 3L2 7l4 4V8h4c1.7 0 3 1.3 3 3v2h2v-2c0-2.8-2.2-5-5-5H6V3z" fill="#000080" />
        </svg>
      );
    case 'find':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="3" y="2" width="3" height="2" fill="#808080" />
          <rect x="10" y="2" width="3" height="2" fill="#808080" />
          <rect x="2" y="4" width="5" height="6" fill="#000" />
          <rect x="9" y="4" width="5" height="6" fill="#000" />
          <rect x="7" y="5" width="2" height="2" fill="#808080" />
          <rect x="1" y="9" width="6" height="5" fill="#000" />
          <rect x="9" y="9" width="6" height="5" fill="#000" />
          <rect x="2" y="10" width="4" height="3" fill="#008080" />
          <rect x="10" y="10" width="4" height="3" fill="#008080" />
          <rect x="2" y="10" width="1" height="2" fill="#fff" />
          <rect x="10" y="10" width="1" height="2" fill="#fff" />
        </svg>
      );
    case 'date':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="1" y="2" width="10" height="11" fill="#fff" />
          <rect x="1" y="2" width="10" height="3" fill="#000080" />
          <path d="M1 2h10v11H1zm1 3v7h8V5z" fill="none" stroke="#000" />
          <rect x="3" y="1" width="1" height="2" fill="#808080" />
          <rect x="8" y="1" width="1" height="2" fill="#808080" />
          <rect x="3" y="7" width="1" height="3" fill="#c00000" />
          <path d="M5 7h3v1H7v1h1v1H5V9h2V8H5z" fill="#000" />
          <rect x="8" y="8" width="7" height="7" fill="#ff0" />
          <path d="M8 8h7v7H8zm1 1v5h5V9z" fill="#000" />
          <rect x="11" y="10" width="1" height="3" fill="#000" />
          <rect x="11" y="12" width="2" height="1" fill="#000" />
        </svg>
      );
    case 'mic':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="6" y="1" width="4" height="7" fill="#c0c0c0" />
          <path d="M6 1h4v7H6zm1 1v5h2V2z" fill="#000" />
          <rect x="7" y="3" width="2" height="1" fill="#808080" />
          <rect x="7" y="5" width="2" height="1" fill="#808080" />
          <path d="M4 6h1v3h6V6h1v4H8v3h3v1H5v-1h3v-3H4z" fill="#000080" />
        </svg>
      );
    case 'mic-pause':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="3" y="3" width="3" height="10" fill="#000080" />
          <rect x="8" y="3" width="3" height="10" fill="#000080" />
          <rect x="12" y="2" width="3" height="3" fill="#f00" />
        </svg>
      );
    case 'bold':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M3 2h6c1.7 0 3 .9 3 2.5 0 1-.5 1.8-1.4 2.2 1.2.4 1.9 1.3 1.9 2.6C12.5 11.2 11 12 9 12H3V2zm2 2v2.4h3.2c.8 0 1.3-.4 1.3-1.2S9 4 8.2 4H5zm0 4.2V10h3.7c.9 0 1.4-.4 1.4-1.2s-.5-1.2-1.4-1.2H5v.6z" fill="#000" transform="translate(0 1)" />
        </svg>
      );
    case 'italic':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M7 3h5v1.5h-1.7L8.2 11.5H10V13H5v-1.5h1.7L8.8 4.5H7z" fill="#000" />
        </svg>
      );
    case 'underline':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M4 2h2v6.2c0 1.2.7 1.9 2 1.9s2-.7 2-1.9V2h2v6.3c0 2.3-1.5 3.6-4 3.6s-4-1.3-4-3.6V2z" fill="#000" />
          <rect x="3" y="13" width="10" height="1.5" fill="#000" />
        </svg>
      );
    case 'color':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M6.5 2h2L12 11h-2l-.7-2H5.7L5 11H3L6.5 2zm1 2.5L6.2 7.5h2.6L7.5 4.5z" fill="#000" />
          <rect x="2" y="12" width="12" height="3" fill={color || '#000'} />
          <path d="M2 12h12v3H2z" fill="none" stroke="#808080" strokeWidth="0.6" />
        </svg>
      );
    case 'highlight':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="12" width="12" height="3" fill={bgColor || '#ff0'} />
          <rect x="2" y="12" width="12" height="3" fill="none" stroke="#808080" strokeWidth="0.7" />
          <path d="M4 4h2v3h3V4h2v7H9v-1H7v1H4z" fill="#000" opacity="0" />
          <path d="M10 1l3 3-6 6-3 1 1-3 5-7z" fill="#c0c0c0" stroke="#000" strokeWidth="1" />
          <path d="M4 9l2 2-2.5.5z" fill={bgColor || '#ff0'} />
        </svg>
      );
    case 'clear-highlight':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M8 3h6v4l-5 5H4l-2-2 6-7z" fill="#ff8080" stroke="#000" strokeWidth="1" />
          <path d="M3 10l4 3H2z" fill="#fff" stroke="#000" strokeWidth="1" />
          <rect x="2" y="14" width="12" height="1" fill="#808080" />
        </svg>
      );
    case 'align-left':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="3" width="12" height="1" fill="#000" />
          <rect x="2" y="5" width="8" height="1" fill="#000" />
          <rect x="2" y="7" width="12" height="1" fill="#000" />
          <rect x="2" y="9" width="9" height="1" fill="#000" />
          <rect x="2" y="11" width="12" height="1" fill="#000" />
          <rect x="2" y="13" width="7" height="1" fill="#000" />
        </svg>
      );
    case 'align-center':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="3" width="12" height="1" fill="#000" />
          <rect x="4" y="5" width="8" height="1" fill="#000" />
          <rect x="2" y="7" width="12" height="1" fill="#000" />
          <rect x="3" y="9" width="10" height="1" fill="#000" />
          <rect x="2" y="11" width="12" height="1" fill="#000" />
          <rect x="4" y="13" width="8" height="1" fill="#000" />
        </svg>
      );
    case 'align-right':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="3" width="12" height="1" fill="#000" />
          <rect x="6" y="5" width="8" height="1" fill="#000" />
          <rect x="2" y="7" width="12" height="1" fill="#000" />
          <rect x="5" y="9" width="9" height="1" fill="#000" />
          <rect x="2" y="11" width="12" height="1" fill="#000" />
          <rect x="7" y="13" width="7" height="1" fill="#000" />
        </svg>
      );
    case 'bullets':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="3" width="2" height="2" fill="#000" />
          <rect x="6" y="3" width="8" height="2" fill="#000" />
          <rect x="2" y="7" width="2" height="2" fill="#000" />
          <rect x="6" y="7" width="8" height="2" fill="#000" />
          <rect x="2" y="11" width="2" height="2" fill="#000" />
          <rect x="6" y="11" width="8" height="2" fill="#000" />
        </svg>
      );
    case 'print':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="4" y="1" width="8" height="5" fill="#fff" stroke="#000" strokeWidth="1" />
          <rect x="1" y="6" width="14" height="6" fill="#c0c0c0" stroke="#000" strokeWidth="1" />
          <rect x="3" y="8" width="10" height="1" fill="#808080" />
          <rect x="11" y="9" width="2" height="1" fill="#008000" />
          <rect x="4" y="10" width="8" height="5" fill="#fff" stroke="#000" strokeWidth="1" />
          <rect x="5" y="12" width="6" height="1" fill="#808080" />
        </svg>
      );
    case 'cut':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M4 2l4 6m4-6L8 8" stroke="#000080" strokeWidth="1.5" />
          <circle cx="4.5" cy="11.5" r="2.2" fill="none" stroke="#000" strokeWidth="1.2" />
          <circle cx="11.5" cy="11.5" r="2.2" fill="none" stroke="#000" strokeWidth="1.2" />
        </svg>
      );
    case 'copy':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="1" width="8" height="10" fill="#fff" stroke="#000" strokeWidth="1" />
          <rect x="4" y="3" width="4" height="1" fill="#000080" />
          <rect x="4" y="5" width="4" height="1" fill="#808080" />
          <rect x="6" y="5" width="8" height="10" fill="#fff" stroke="#000" strokeWidth="1" />
          <rect x="8" y="7" width="4" height="1" fill="#000080" />
          <rect x="8" y="9" width="4" height="1" fill="#808080" />
          <rect x="8" y="11" width="4" height="1" fill="#808080" />
        </svg>
      );
    case 'paste':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="2" width="10" height="12" fill="#808000" stroke="#000" strokeWidth="1" />
          <rect x="5" y="1" width="4" height="2" fill="#c0c0c0" stroke="#000" strokeWidth="0.8" />
          <rect x="6" y="5" width="8" height="10" fill="#fff" stroke="#000" strokeWidth="1" />
          <rect x="8" y="7" width="4" height="1" fill="#000080" />
          <rect x="8" y="9" width="4" height="1" fill="#808080" />
          <rect x="8" y="11" width="4" height="1" fill="#808080" />
        </svg>
      );
    case 'redo':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M10 3l4 4-4 4V8H6c-1.7 0-3 1.3-3 3v2H1v-2c0-2.8 2.2-5 5-5h4V3z" fill="#000080" />
        </svg>
      );
    case 'table':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="2" width="12" height="12" fill="#fff" stroke="#000" strokeWidth="1" />
          <rect x="2" y="2" width="12" height="3" fill="#000080" />
          <rect x="6" y="5" width="1" height="9" fill="#808080" />
          <rect x="10" y="5" width="1" height="9" fill="#808080" />
          <rect x="2" y="8" width="12" height="1" fill="#808080" />
          <rect x="2" y="11" width="12" height="1" fill="#808080" />
        </svg>
      );
    case 'pilcrow':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M7 2C4.8 2 3 3.5 3 5.5S4.8 9 7 9v5h2V4h2v10h2V2H7z" fill="#000080" />
        </svg>
      );
    case 'word95':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M2 1h9l3 3v11H2z" fill="#fff" stroke="#000" strokeWidth="1" />
          <rect x="11" y="2" width="2" height="2" fill="#c0c0c0" />
          <path d="M4 5h1.8l1.2 5 1.1-4h1.3l1.1 4 1.2-5H13l-1.9 8H9.7l-1-3.8L7.6 13H6.2z" fill="#0000c0" />
        </svg>
      );
    case 'align-justify':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="3" width="12" height="1" fill="#000" />
          <rect x="2" y="5" width="12" height="1" fill="#000" />
          <rect x="2" y="7" width="12" height="1" fill="#000" />
          <rect x="2" y="9" width="12" height="1" fill="#000" />
          <rect x="2" y="11" width="12" height="1" fill="#000" />
          <rect x="2" y="13" width="12" height="1" fill="#000" />
        </svg>
      );
    case 'numbers':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="2" width="2" height="3" fill="#000080" />
          <rect x="6" y="3" width="8" height="2" fill="#000" />
          <path d="M2 6h2v2H2v1h2" fill="none" stroke="#000080" strokeWidth="1" />
          <rect x="6" y="7" width="8" height="2" fill="#000" />
          <rect x="2" y="11" width="2" height="3" fill="#000080" />
          <rect x="6" y="11" width="8" height="2" fill="#000" />
        </svg>
      );
    case 'outdent':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="3" width="12" height="1" fill="#000" />
          <rect x="7" y="6" width="7" height="1" fill="#000" />
          <rect x="7" y="9" width="7" height="1" fill="#000" />
          <rect x="2" y="12" width="12" height="1" fill="#000" />
          <path d="M5 5L2 7.5 5 10V8.5h2v-2H5z" fill="#000080" />
        </svg>
      );
    case 'indent':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="3" width="12" height="1" fill="#000" />
          <rect x="7" y="6" width="7" height="1" fill="#000" />
          <rect x="7" y="9" width="7" height="1" fill="#000" />
          <rect x="2" y="12" width="12" height="1" fill="#000" />
          <path d="M3 5l3 2.5L3 10V8.5H1v-2h2z" fill="#000080" />
        </svg>
      );
    case 'border':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="2" width="12" height="12" fill="#fff" stroke="#000" strokeWidth="1.5" />
          <rect x="7" y="3" width="2" height="10" fill="#c0c0c0" />
          <rect x="3" y="7" width="10" height="2" fill="#c0c0c0" />
        </svg>
      );
    case 'format-painter':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M9 1h3v4l-2 2H7l1-3z" fill="#808000" stroke="#000" strokeWidth="0.9" />
          <path d="M6 6h5l-2 4H3l2-3z" fill="#ff0" stroke="#000" strokeWidth="0.9" />
          <path d="M3 10h4l-2 4H1z" fill="#c0c000" stroke="#000" strokeWidth="0.8" />
        </svg>
      );
    case 'clear-format':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M2 12L5.5 3h2L11 12H9.2l-.7-2H4.5l-.7 2H2zm3.1-3.5h2.8L6.5 4.8 5.1 8.5z" fill="#000" />
          <path d="M9.5 8.5L13 5l2 2-3.5 3.5H9.5z" fill="#ff8080" stroke="#000" strokeWidth="0.9" />
          <path d="M8.5 11.5h6v1.5h-6z" fill="#000080" />
        </svg>
      );
    case 'symbol':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M5 12H2v1.5h5v-2C5.2 10.7 4 9.1 4 7c0-2.5 1.8-4.3 4-4.3s4 1.8 4 4.3c0 2.1-1.2 3.7-3 4.5v2h5V12h-3c1.6-1.1 2.7-2.9 2.7-5 0-3.2-2.5-5.6-5.7-5.6S2.3 3.8 2.3 7c0 2.1 1.1 3.9 2.7 5z" fill="#000080" />
        </svg>
      );
    case 'spell':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M1.5 7L3 2h1.3L5.8 7H4.7l-.3-1.2H2.9L2.6 7H1.5zm1.6-2h1.1l-.55-2-.55 2z" fill="#000" />
          <path d="M6.4 2h2.1c.9 0 1.4.4 1.4 1.1 0 .5-.3.9-.7 1.1.6.2.9.6.9 1.2C10.1 6.4 9.5 7 8.4 7H6.4V2zm1.1 1.9h.8c.4 0 .6-.2.6-.5s-.2-.5-.6-.5h-.8v1zm0 2.2h.9c.5 0 .7-.2.7-.6s-.2-.6-.7-.6h-.9v1.2z" fill="#000" />
          <path d="M14.2 3.2c-.4-.3-.8-.4-1.2-.4-.8 0-1.3.7-1.3 1.7s.5 1.7 1.3 1.7c.4 0 .8-.1 1.2-.4v1c-.4.2-.8.3-1.3.3-1.4 0-2.3-1-2.3-2.6S11.5 2 12.9 2c.5 0 .9.1 1.3.3v.9z" fill="#000" />
          <path d="M3 10.8l2.5 2.4L12.8 8l1.2 1.1-8.5 6.1L1.8 11.9z" fill="#0000c0" />
        </svg>
      );
    case 'spell-browser':
      return (
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <circle cx="7.5" cy="7.5" r="5.5" fill="#00a8a8" stroke="#000080" strokeWidth="1" />
          <ellipse cx="7.5" cy="7.5" rx="2.6" ry="5.5" fill="none" stroke="#004080" strokeWidth="0.9" />
          <path d="M2.5 5.8h10M2.5 9.2h10" stroke="#004080" strokeWidth="0.9" />
          <path d="M5.5 3.3h2.2v1.6H5.5zm3 4.5h2.2v1.9H8.5z" fill="#00a000" />
          <circle cx="12.2" cy="12.2" r="3.3" fill="#059669" stroke="#fff" strokeWidth="0.8" />
          <path d="M10.7 12.3l1 1 2.1-2.1" fill="none" stroke="#fff" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    default:
      return null;
  }
}

const SPECIAL_SYMBOLS = [
  '©', '®', '™', '§', '¶', '°', '±', '×', '÷', '≠', '≤', '≥',
  '€', '£', '¥', '¢', '•', '–', '—', '…', '←', '→', '↑', '↓',
  '✓', '★', '½', '¼', '¾', 'α', 'β', 'γ', 'δ', 'π', 'Ω', 'Σ',
];

function collectTextSegments(root) {
  const segs = [];
  let full = '';
  if (!root) return { segs, full };
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let prevBlock = null;
  let n;
  while ((n = w.nextNode())) {
    const val = n.nodeValue || '';
    if (!val) continue;
    const blk = n.parentElement?.closest?.('p,div,li,h1,h2,h3,h4,blockquote,td,th,pre') || root;
    if (prevBlock && blk !== prevBlock) {
      full += '\n';
    }
    prevBlock = blk;
    const start = full.length;
    full += val;
    segs.push({ node: n, start, end: full.length });
  }
  return { segs, full };
}

function linearPosToDom(segs, offset, isEnd = false) {
  if (!segs.length) return null;
  if (offset <= 0) return { node: segs[0].node, offset: 0 };
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (isEnd ? offset <= s.end : offset < s.end) {
      return { node: s.node, offset: offset - s.start };
    }
  }
  const last = segs[segs.length - 1];
  return { node: last.node, offset: last.node.nodeValue.length };
}

function linearOffsetFromDom(segs, container, domOffset) {
  if (!segs.length || !container) return 0;
  for (const s of segs) {
    if (s.node === container) return s.start + domOffset;
  }
  try {
    const pt = document.createRange();
    pt.setStart(container, domOffset);
    pt.collapse(true);
    const nr = document.createRange();
    for (const s of segs) {
      nr.selectNodeContents(s.node);
      if (pt.compareBoundaryPoints(Range.START_TO_START, nr) <= 0) return s.start;
      if (pt.compareBoundaryPoints(Range.START_TO_END, nr) < 0) return s.start;
    }
    return segs[segs.length - 1].end;
  } catch {
    return 0;
  }
}

function FindReplaceDialog({ initialFind, onFindNext, onReplace, onReplaceAll, onClose }) {
  const [findVal, setFindVal] = useState(initialFind || '');
  const [replaceVal, setReplaceVal] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [status, setStatus] = useState('');
  const inRef = useRef(null);

  useEffect(() => {
    inRef.current?.focus();
    inRef.current?.select();
  }, []);

  const doFind = () => {
    if (!findVal) return;
    const res = onFindNext(findVal, matchCase);
    setStatus(res.found ? 'Match highlighted in document.' : `"${findVal}" was not found.`);
  };

  const doRep = () => {
    if (!findVal) return;
    const res = onReplace(findVal, replaceVal, matchCase);
    if (res.replaced) {
      setStatus(res.hasNext ? 'Replaced 1 occurrence (next selected).' : 'Replaced last occurrence.');
    } else if (res.found) {
      setStatus('Match selected. Click Replace again to replace.');
    } else {
      setStatus(`"${findVal}" was not found.`);
    }
  };

  const doRepAll = () => {
    if (!findVal) return;
    const n = onReplaceAll(findVal, replaceVal, matchCase);
    setStatus(n > 0 ? `Replaced ${n} occurrence${n === 1 ? '' : 's'}.` : `"${findVal}" was not found.`);
  };

  return (
    <Dialog title="Find and Replace" onClose={onClose} width={376}>
      <div
        className="wp-find-form"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
          else if (e.key === 'Enter') { e.preventDefault(); doFind(); }
        }}
      >
        <div className="wp-find-row">
          <label htmlFor="wp-find-q">Find what:</label>
          <input id="wp-find-q" ref={inRef} className="field" value={findVal} onChange={(e) => setFindVal(e.target.value)} />
        </div>
        <div className="wp-find-row">
          <label htmlFor="wp-find-r">Replace with:</label>
          <input id="wp-find-r" className="field" value={replaceVal} onChange={(e) => setReplaceVal(e.target.value)} />
        </div>
        <div className="wp-find-opts">
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} />
            <span>Match case</span>
          </label>
          <span className="wp-find-status">{status}</span>
        </div>
        <div className="btn-row" style={{ justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="btn default" disabled={!findVal} onClick={doFind}>Find Next</button>
          <button type="button" className="btn" disabled={!findVal} onClick={doRep}>Replace</button>
          <button type="button" className="btn" disabled={!findVal} onClick={doRepAll}>Replace All</button>
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </Dialog>
  );
}

export default function WordPad({ win, props, active }) {
  const os = useOS();
  const ed = useRef();
  const scrollBoxRef = useRef(null);
  const scrollInnerRef = useRef(null);
  const rulerBarRef = useRef(null);
  const rulerTrackRef = useRef(null);
  const symbolPopRef = useRef(null);
  const savedRange = useRef(null);
  const selectedImgRef = useRef(null);
  const activeTableRef = useRef(null);
  const activeCellRef = useRef(null);
  const blobUrls = useRef([]);
  const [fileId, setFileId] = useState(props.fileId || null);
  const [localFile, setLocalFile] = useState(null); // { name, handle }
  const [format, setFormat] = useState('rtf'); // 'rtf' | 'html' | 'zip'
  const [dirty, setDirty] = useState(false);
  const [showToolbar, setShowToolbar] = useState(true);
  const [showFormatBar, setShowFormatBar] = useState(true);
  const [showRuler, setShowRuler] = useState(true);
  const [skinMode, setSkinMode] = useState(props.skinMode === 'word95' ? 'word95' : 'wordpad'); // 'wordpad' | 'word95'
  const [word95View, setWord95View] = useState('page'); // 'page' | 'normal'
  const [showMarks, setShowMarks] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [blockStyle, setBlockStyle] = useState('p');
  const [painterFmt, setPainterFmt] = useState(null);
  const [showSymbolPop, setShowSymbolPop] = useState(false);
  const [imgBox, setImgBox] = useState(null);
  const [tblBox, setTblBox] = useState(null);
  const [imgDragDim, setImgDragDim] = useState(null);
  const [cursorPos, setCursorPos] = useState({ ln: 1, col: 1 });
  const [fmtState, setFmtState] = useState({ b: false, i: false, u: false, align: 'left', ul: false, ol: false, border: false });
  const [rulerLeft, setRulerLeft] = useState(0);
  const [rulerRight, setRulerRight] = useState(0);
  const [rulerGeom, setRulerGeom] = useState({ left: 22, width: 580, logicalWidth: 580, zoom: 1, pLeft: 0, pRight: 0 });
  const [rulerDrag, setRulerDrag] = useState(null);
  const [font, setFont] = useState('Arial');
  const [fontSize, setFontSize] = useState('3');
  const [color, setColor] = useState('#000000');
  const [bgColor, setBgColor] = useState('#ffff00');
  const [wordCount, setWordCount] = useState(0);
  const [liveSpellOn, setLiveSpellOn] = useState(() => {
    try { return localStorage.getItem('win95.wordpad.autoSpell.v1') !== '0'; } catch { return true; }
  });
  const [spellDlgSession, setSpellDlgSession] = useState(null);
  const [showBrowserSpellPop, setShowBrowserSpellPop] = useState(false);
  const [browserSpellOn, setBrowserSpellOn] = useState(false);
  const [browserSpellLang, setBrowserSpellLang] = useState(() => {
    try { return localStorage.getItem('win95.wordpad.browserSpellLang.v1') || 'auto'; } catch { return 'auto'; }
  });
  const browserSpellUserOffRef = useRef(false);
  const spellMatchesRef = useRef([]);
  const spellModsRef = useRef(null);
  const spellTimersRef = useRef({ local: 0, api: 0, abort: null });
  const st = useRef({});
  st.current = { fileId, localFile, format, dirty, skinMode };
  const lastHtmlRef = useRef('<p><br></p>');
  const draftReadyRef = useRef(false);
  const persistTimerRef = useRef(0);
  const lastFind = useRef('');

  const getLastDocKey = useCallback((mode = st.current.skinMode) => (
    mode === 'word95' ? 'win95.word95.lastDoc.v1' : 'win95.wordpad.lastDoc.v1'
  ), []);

  const flushLastDoc = useCallback((overrideHtml = null) => {
    if (!draftReadyRef.current) return;
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = 0;
    }
    const cur = st.current;
    const key = getLastDocKey(cur.skinMode);
    const html = typeof overrideHtml === 'string'
      ? overrideHtml
      : (ed.current ? ed.current.innerHTML : lastHtmlRef.current) || '<p><br></p>';
    lastHtmlRef.current = html;
    const plainEmpty = !html.replace(/<[^>]+>/g, '').replace(/\u00a0/g, '').trim() && !/<img|<table/i.test(html);
    if (plainEmpty && !cur.fileId && !cur.localFile) {
      try { localStorage.removeItem(key); } catch { /* ignore */ }
      return;
    }
    const payload = {
      html: html.length <= 2200000 ? html : null,
      format: cur.format || 'rtf',
      fileId: cur.fileId || null,
      localName: cur.localFile?.name || null,
      dirty: Boolean(cur.dirty),
      updatedAt: Date.now(),
    };
    if (!payload.html && !payload.fileId) return;
    try {
      localStorage.setItem(key, JSON.stringify(payload));
    } catch {
      if (payload.fileId) {
        try {
          localStorage.setItem(key, JSON.stringify({ ...payload, html: null }));
        } catch { /* ignore quota errors */ }
      }
    }
  }, [getLastDocKey]);

  const schedulePersistLastDoc = useCallback(() => {
    if (!draftReadyRef.current) return;
    if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
    persistTimerRef.current = setTimeout(() => {
      persistTimerRef.current = 0;
      flushLastDoc();
    }, 400);
  }, [flushLastDoc]);

  const focusDocCleanly = useCallback(() => {
    const el = ed.current;
    if (!el) return;
    requestAnimationFrame(() => {
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus();
      }
    });
  }, []);

  const paintActiveSpellHighlight = useCallback((range) => {
    const prev = _spellHighlightRegistry.get(win.id) || { err: [], local: [], active: null };
    if (!range && !prev.err?.length && !prev.local?.length) {
      _spellHighlightRegistry.delete(win.id);
    } else {
      _spellHighlightRegistry.set(win.id, { ...prev, active: range || null });
    }
    syncGlobalSpellHighlights();
  }, [win.id]);

  const toggleAutoSpell = useCallback(() => {
    setLiveSpellOn((prev) => {
      const next = !prev;
      try { localStorage.setItem('win95.wordpad.autoSpell.v1', next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  }, []);

  const paintSpellHighlights = useCallback((matches) => {
    const list = Array.isArray(matches) ? matches : [];
    spellMatchesRef.current = list;
    const prev = _spellHighlightRegistry.get(win.id);
    const activeRange = prev?.active || null;
    const el = ed.current;
    if (!el || !list.length || typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') {
      if (activeRange) _spellHighlightRegistry.set(win.id, { err: [], local: [], active: activeRange });
      else _spellHighlightRegistry.delete(win.id);
      syncGlobalSpellHighlights();
      return;
    }
    const { segs, full } = collectTextSegments(el);
    if (!segs.length) {
      if (activeRange) _spellHighlightRegistry.set(win.id, { err: [], local: [], active: activeRange });
      else _spellHighlightRegistry.delete(win.id);
      syncGlobalSpellHighlights();
      return;
    }
    const err = [];
    const local = [];
    for (const m of list) {
      if (!m || m.length <= 0 || m.offset < 0 || m.offset + m.length > full.length) continue;
      if (m.word && full.slice(m.offset, m.offset + m.length) !== m.word) continue;
      const p1 = linearPosToDom(segs, m.offset, false);
      const p2 = linearPosToDom(segs, m.offset + m.length, true);
      if (!p1 || !p2) continue;
      try {
        const r = document.createRange();
        r.setStart(p1.node, p1.offset);
        r.setEnd(p2.node, p2.offset);
        if (m.source === 'spell.json') local.push(r);
        else err.push(r);
      } catch { /* ignore */ }
    }
    _spellHighlightRegistry.set(win.id, { err, local, active: activeRange });
    syncGlobalSpellHighlights();
  }, [win.id]);

  const scheduleLiveSpellCheck = useCallback((localDelay = 300, apiDelay = 1500) => {
    const t = spellTimersRef.current;
    clearTimeout(t.local);
    clearTimeout(t.api);
    t.abort?.abort();
    t.abort = null;

    if (!liveSpellOn || browserSpellOn) {
      if (spellMatchesRef.current.length || _spellHighlightRegistry.get(win.id)?.err?.length || _spellHighlightRegistry.get(win.id)?.local?.length) {
        paintSpellHighlights([]);
      }
      return;
    }

    const runCheckPass = async (localOnly, signal) => {
      const el = ed.current;
      if (!el) return;
      const { full } = collectTextSegments(el);
      if (!full || !full.trim()) {
        paintSpellHighlights([]);
        return;
      }
      if (!localOnly && full.length > 16000) return;
      try {
        const mods = spellModsRef.current || await loadWordPadSpellMods();
        spellModsRef.current = mods;
        if (signal?.aborted) return;
        const res = await mods.spellMod.checkSpelling(full, {
          language: 'auto',
          signal,
          localOnly,
        });
        if (signal?.aborted) return;
        if (res.greeklish && !localOnly) return;
        paintSpellHighlights(res.matches);
      } catch {
        // Ignore background aborts or offline errors silently
      }
    };

    t.local = window.setTimeout(() => runCheckPass(true, null), localDelay);
    t.api = window.setTimeout(() => {
      const ctrl = new AbortController();
      t.abort = ctrl;
      runCheckPass(false, ctrl.signal);
    }, apiDelay);
  }, [liveSpellOn, browserSpellOn, paintSpellHighlights, win.id]);

  useEffect(() => {
    if (liveSpellOn && !browserSpellOn) {
      scheduleLiveSpellCheck(250, 1100);
    } else {
      const t = spellTimersRef.current;
      clearTimeout(t.local);
      clearTimeout(t.api);
      t.abort?.abort();
      t.abort = null;
      paintSpellHighlights([]);
    }
  }, [liveSpellOn, browserSpellOn, scheduleLiveSpellCheck, paintSpellHighlights]);

  useEffect(() => {
    const el = ed.current;
    if (!el) return;
    el.spellcheck = browserSpellOn;
    if (browserSpellLang === 'auto') el.removeAttribute('lang');
    else el.setAttribute('lang', browserSpellLang);
  }, [browserSpellOn, browserSpellLang]);

  useEffect(() => {
    const t = spellTimersRef.current;
    return () => {
      clearTimeout(t.local);
      clearTimeout(t.api);
      t.abort?.abort();
      _spellHighlightRegistry.delete(win.id);
      syncGlobalSpellHighlights();
    };
  }, [win.id]);

  const syncOverlays = useCallback(() => {
    const wrap = scrollInnerRef.current;
    const el = ed.current;
    if (!wrap || !el) {
      setImgBox(null);
      setTblBox(null);
      return;
    }
    const wr = wrap.getBoundingClientRect();
    const im = selectedImgRef.current;
    if (im && el.contains(im)) {
      const ir = im.getBoundingClientRect();
      if (ir.width > 0 && ir.height > 0) {
        const fl = (im.style?.float || '').toLowerCase();
        const ml = (im.style?.marginLeft || '').toLowerCase();
        const mr = (im.style?.marginRight || '').toLowerCase();
        let align = 'left';
        if (fl === 'left' || fl === 'right') align = fl;
        else if (ml === 'auto' && mr === 'auto') align = 'center';
        else if (ml === 'auto' && mr !== 'auto') align = 'right';
        else if (mr === 'auto' && ml !== 'auto') align = 'left';
        else {
          const blk = im.closest('p, div, li, h1, h2, h3, h4, blockquote, td, th');
          if (blk && el.contains(blk) && blk !== el) {
            const ta = (blk.style?.textAlign || getComputedStyle(blk).textAlign || '').toLowerCase();
            if (ta === 'center' || ta === 'right' || ta === 'left') align = ta;
          }
        }
        const sw = (im.style?.width || '').trim();
        const widthPct = sw === '25%' ? 25 : sw === '50%' ? 50 : (!sw && !im.getAttribute('width') ? 100 : null);
        setImgBox({
          left: Math.round(ir.left - wr.left),
          top: Math.round(ir.top - wr.top),
          width: Math.round(ir.width),
          height: Math.round(ir.height),
          align,
          widthPct,
          wrapWidth: Math.round(wr.width),
        });
      } else {
        setImgBox(null);
      }
    } else {
      selectedImgRef.current = null;
      setImgBox(null);
    }

    const tbl = activeTableRef.current;
    if (tbl && el.contains(tbl)) {
      const tr = tbl.getBoundingClientRect();
      if (tr.width > 0 && tr.height > 0) {
        setTblBox({
          left: Math.round(tr.left - wr.left),
          top: Math.round(tr.top - wr.top),
          width: Math.round(tr.width),
          height: Math.round(tr.height),
        });
      } else {
        setTblBox(null);
      }
    } else {
      activeTableRef.current = null;
      activeCellRef.current = null;
      setTblBox(null);
    }

    const bar = rulerBarRef.current;
    if (bar && el.offsetWidth > 0) {
      const br = bar.getBoundingClientRect();
      const pr = el.getBoundingClientRect();
      if (br.width > 0 && pr.width > 0) {
        const actualZoom = pr.width / el.offsetWidth;
        const cs = getComputedStyle(el);
        const borderL = parseFloat(cs.borderLeftWidth) || 0;
        const padL = parseFloat(cs.paddingLeft) || 0;
        const padR = parseFloat(cs.paddingRight) || 0;
        const logicalW = Math.max(120, Math.round(el.clientWidth - padL - padR));
        const paperLeft = pr.left - br.left;
        const paperRight = pr.right - br.left;
        const contentLeft = Math.round(paperLeft + (borderL + padL) * actualZoom);
        const contentWidth = Math.max(120, Math.round(logicalW * actualZoom));
        const pLeft = Math.max(0, Math.round(contentLeft - paperLeft));
        const pRight = Math.max(0, Math.round(paperRight - (contentLeft + contentWidth)));
        const zRound = Math.round(actualZoom * 1000) / 1000;
        setRulerGeom((prev) => (
          prev.left === contentLeft &&
          prev.width === contentWidth &&
          prev.logicalWidth === logicalW &&
          prev.zoom === zRound &&
          prev.pLeft === pLeft &&
          prev.pRight === pRight
            ? prev
            : { left: contentLeft, width: contentWidth, logicalWidth: logicalW, zoom: zRound, pLeft, pRight }
        ));
      }
    }
  }, []);

  useEffect(() => {
    const id = requestAnimationFrame(syncOverlays);
    return () => cancelAnimationFrame(id);
  }, [skinMode, word95View, zoomPct, showToolbar, showFormatBar, showRuler, syncOverlays]);

  useEffect(() => {
    const onWinResize = () => syncOverlays();
    window.addEventListener('resize', onWinResize);
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => syncOverlays());
      if (ed.current) ro.observe(ed.current);
      if (scrollBoxRef.current) ro.observe(scrollBoxRef.current);
      if (rulerBarRef.current) ro.observe(rulerBarRef.current);
    }
    return () => {
      window.removeEventListener('resize', onWinResize);
      ro?.disconnect();
    };
  }, [syncOverlays, showRuler]);

  useEffect(() => {
    if (!showSymbolPop) return;
    const onDown = (e) => {
      if (symbolPopRef.current && !symbolPopRef.current.contains(e.target)) {
        setShowSymbolPop(false);
      }
    };
    const onKey = (e) => { if (e.key === 'Escape') setShowSymbolPop(false); };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [showSymbolPop]);

  useEffect(() => () => {
    blobUrls.current.forEach((u) => SmartTransfer.revokeTempUrl(u));
    blobUrls.current = [];
  }, []);

  const regBlob = (blob) => {
    const u = SmartTransfer.createTempUrl(blob);
    blobUrls.current.push(u);
    return u;
  };

  const updateWordCount = () => {
    if (ed.current) lastHtmlRef.current = ed.current.innerHTML || '<p><br></p>';
    const txt = ed.current?.innerText?.trim() || '';
    setWordCount(txt ? txt.split(/\s+/).length : 0);
    notifyWordAssistantChange(win.id);
    schedulePersistLastDoc();
  };

  const getTargetBlocks = () => {
    const el = ed.current;
    if (!el) return [];
    const blockSel = 'p, div, li, h1, h2, h3, h4, blockquote';
    const sel = window.getSelection();
    let rng = null;
    if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      rng = sel.getRangeAt(0);
    } else if (savedRange.current && el.contains(savedRange.current.commonAncestorContainer)) {
      rng = savedRange.current;
    }

    const findBlockForNode = (node) => {
      let cur = node?.nodeType === 3 ? node.parentElement : node;
      while (cur && cur !== el) {
        if (cur.matches?.(blockSel) && cur.parentElement === el) return cur;
        if (cur.tagName === 'LI') return cur;
        cur = cur.parentElement;
      }
      return null;
    };

    if (rng) {
      if (rng.collapsed) {
        const b = findBlockForNode(rng.startContainer);
        if (b) return [b];
      } else {
        const matched = [...el.querySelectorAll(blockSel)].filter((blk) => {
          try {
            return (blk.parentElement === el || blk.tagName === 'LI') && rng.intersectsNode(blk);
          } catch {
            return false;
          }
        });
        if (matched.length) return matched;
        const b = findBlockForNode(rng.commonAncestorContainer);
        if (b) return [b];
      }
    }
    const first = el.querySelector(blockSel);
    return first ? [first] : [];
  };

  const syncFromCaret = () => {
    const blocks = getTargetBlocks();
    const blk = blocks[0];
    if (blk) {
      const ml = Math.max(0, Math.round(parseFloat(blk.style.marginLeft || '0') || 0));
      const mr = Math.max(0, Math.round(parseFloat(blk.style.marginRight || '0') || 0));
      setRulerLeft(ml);
      setRulerRight(mr);
      const t = blk.tagName.toLowerCase();
      setBlockStyle(['p', 'h1', 'h2', 'h3', 'blockquote'].includes(t) ? t : 'p');
    }
    try {
      const el = ed.current;
      const sel = window.getSelection();
      if (el && sel && sel.rangeCount > 0 && el.contains(sel.focusNode)) {
        const pre = document.createRange();
        pre.setStart(el, 0);
        pre.setEnd(sel.focusNode, sel.focusOffset);
        const raw = pre.toString();
        const lines = raw.split('\n');
        setCursorPos({ ln: Math.max(1, lines.length), col: (lines[lines.length - 1] || '').length + 1 });
      }
      const b = !!document.queryCommandState('bold');
      const i = !!document.queryCommandState('italic');
      const u = !!document.queryCommandState('underline');
      const ul = !!document.queryCommandState('insertUnorderedList');
      const ol = !!document.queryCommandState('insertOrderedList');
      let align = 'left';
      if (document.queryCommandState('justifyCenter')) align = 'center';
      else if (document.queryCommandState('justifyRight')) align = 'right';
      else if (document.queryCommandState('justifyFull')) align = 'full';
      else if (blk) {
        const ta = (blk.style.textAlign || getComputedStyle(blk).textAlign || 'left').toLowerCase();
        if (ta === 'center') align = 'center';
        else if (ta === 'right') align = 'right';
        else if (ta === 'justify') align = 'full';
      }
      const border = !!(blk && blk.style.border);
      setFmtState({ b, i, u, align, ul, ol, border });

      const qFont = (document.queryCommandValue('fontName') || '').split(',')[0].replace(/['"]/g, '').trim();
      if (qFont) {
        const matchedFont = FONTS.find((f) => f.toLowerCase() === qFont.toLowerCase());
        if (matchedFont) setFont(matchedFont);
      }
      const qSize = String(document.queryCommandValue('fontSize') || '').trim();
      if (SIZES.some(([val]) => val === qSize)) setFontSize(qSize);

      if (el && sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
        const anchorEl = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
        const cell = anchorEl?.closest?.('td, th');
        const tbl = cell ? cell.closest('table') : anchorEl?.closest?.('table');
        if (tbl && el.contains(tbl)) {
          activeTableRef.current = tbl;
          activeCellRef.current = cell || tbl.querySelector('td, th');
        } else {
          activeTableRef.current = null;
          activeCellRef.current = null;
        }
      }
      syncOverlays();
    } catch { /* ignore */ }
  };

  const captureSelection = () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !ed.current) return;
    const rng = sel.getRangeAt(0);
    if (ed.current.contains(rng.commonAncestorContainer)) {
      savedRange.current = rng.cloneRange();
      syncFromCaret();
      notifyWordAssistantChange(win.id);
    }
  };

  const restoreSelection = () => {
    ed.current?.focus();
    const rng = savedRange.current;
    if (!rng || !ed.current?.contains(rng.commonAncestorContainer)) return;
    const sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(rng);
  };

  const applyParagraphMargins = (nextLeft, nextRight, explicitBlocks = null) => {
    const blocks = explicitBlocks && explicitBlocks.length ? explicitBlocks : getTargetBlocks();
    if (blocks.length) {
      for (const blk of blocks) {
        if (nextLeft != null) blk.style.marginLeft = nextLeft > 0 ? `${nextLeft}px` : '';
        if (nextRight != null) blk.style.marginRight = nextRight > 0 ? `${nextRight}px` : '';
      }
    } else if (ed.current) {
      if (nextLeft != null) ed.current.style.paddingLeft = `${(skinMode === 'word95' && word95View === 'page' ? 36 : 20) + nextLeft}px`;
      if (nextRight != null) ed.current.style.paddingRight = `${(skinMode === 'word95' && word95View === 'page' ? 36 : 20) + nextRight}px`;
    }
    if (nextLeft != null) setRulerLeft(nextLeft);
    if (nextRight != null) setRulerRight(nextRight);
    setDirty(true);
  };

  const adjustIndent = (deltaPx) => {
    restoreSelection();
    const logicalW = rulerGeom.logicalWidth || 560;
    const maxL = Math.max(40, logicalW - rulerRight - 80);
    const nextL = Math.max(0, Math.min(maxL, rulerLeft + deltaPx));
    applyParagraphMargins(nextL, null);
  };

  const handleEditorKeyDown = (e) => {
    if (e.key !== 'Tab') return;
    const el = ed.current;
    if (!el) return;
    e.preventDefault();
    const sel = window.getSelection();
    const node = sel?.anchorNode;
    const anchorEl = node?.nodeType === 3 ? node.parentElement : node;
    const cell = anchorEl?.closest?.('td, th');
    const tbl = cell?.closest?.('table');
    if (cell && tbl && el.contains(tbl)) {
      const cells = [...tbl.querySelectorAll('td, th')];
      const idx = cells.indexOf(cell);
      const nextCell = cells[e.shiftKey ? idx - 1 : idx + 1];
      if (nextCell) {
        const r = document.createRange();
        r.selectNodeContents(nextCell);
        r.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(r);
        captureSelection();
      }
      return;
    }
    adjustIndent(e.shiftKey ? -24 : 24);
  };

  const startRulerDrag = (side, e) => {
    e.preventDefault();
    e.stopPropagation();
    const track = rulerTrackRef.current;
    if (!track) return;
    const startX = e.clientX;
    const startL = rulerLeft;
    const startR = rulerRight;
    const zoomFactor = rulerGeom.zoom || 1;
    const logicalW = rulerGeom.logicalWidth || (track.clientWidth / zoomFactor) || 560;
    const blocks = getTargetBlocks();

    const onMove = (ev) => {
      const dx = (ev.clientX - startX) / zoomFactor;
      if (side === 'l') {
        const maxL = Math.max(30, logicalW - startR - 80);
        let next = Math.round(Math.max(0, Math.min(maxL, startL + dx)));
        if (next < 6) next = 0;
        applyParagraphMargins(next, null, blocks);
        setRulerDrag({ side: 'l', px: next, x: ev.clientX, y: ev.clientY });
      } else {
        const maxR = Math.max(30, logicalW - startL - 80);
        let next = Math.round(Math.max(0, Math.min(maxR, startR - dx)));
        if (next < 6) next = 0;
        applyParagraphMargins(null, next, blocks);
        setRulerDrag({ side: 'r', px: next, x: ev.clientX, y: ev.clientY });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setRulerDrag(null);
      restoreSelection();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    setRulerDrag({ side, px: side === 'l' ? startL : startR, x: e.clientX, y: e.clientY });
  };

  const resetCurrentMargins = () => {
    applyParagraphMargins(0, 0);
    restoreSelection();
  };

  const applyDocMarginPreset = (px) => {
    const el = ed.current;
    if (!el) return;
    const blocks = [...el.querySelectorAll('p, div, li, h1, h2, h3, h4, blockquote')].filter(
      (b) => b.parentElement === el || b.tagName === 'LI',
    );
    applyParagraphMargins(px, px, blocks);
    restoreSelection();
  };

  const toggleFormatPainter = () => {
    if (painterFmt) {
      setPainterFmt(null);
      return;
    }
    restoreSelection();
    try {
      setPainterFmt({
        b: document.queryCommandState('bold'),
        i: document.queryCommandState('italic'),
        u: document.queryCommandState('underline'),
        fontName: document.queryCommandValue('fontName') || font,
        fontSize: document.queryCommandValue('fontSize') || fontSize,
        foreColor: document.queryCommandValue('foreColor') || color,
      });
    } catch {
      setPainterFmt({ b: false, i: false, u: false, fontName: font, fontSize, foreColor: color });
    }
  };

  const applyPainterFormatIfArmed = () => {
    if (!painterFmt) return;
    const fmt = painterFmt;
    setPainterFmt(null);
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    try {
      document.execCommand('styleWithCSS', false, true);
      if (document.queryCommandState('bold') !== fmt.b) document.execCommand('bold', false, null);
      if (document.queryCommandState('italic') !== fmt.i) document.execCommand('italic', false, null);
      if (document.queryCommandState('underline') !== fmt.u) document.execCommand('underline', false, null);
      if (fmt.fontName) document.execCommand('fontName', false, fmt.fontName.replace(/['"]/g, ''));
      if (fmt.fontSize) document.execCommand('fontSize', false, fmt.fontSize);
      if (fmt.foreColor) document.execCommand('foreColor', false, fmt.foreColor);
      setDirty(true);
    } catch { /* ignore */ }
  };

  const insertTable = async () => {
    const spec = await os.prompt({ title: 'Insert Table', label: 'Rows x Columns (e.g. 3x3):', value: '3x3' });
    if (!spec) return;
    const m = spec.match(/(\d+)\s*[x×, ]\s*(\d+)/i);
    const rows = Math.max(1, Math.min(12, parseInt(m?.[1] || '3', 10)));
    const cols = Math.max(1, Math.min(8, parseInt(m?.[2] || '3', 10)));
    const tr = `<tr>${'<td><br></td>'.repeat(cols)}</tr>`;
    exec('insertHTML', `<table><tbody>${tr.repeat(rows)}</tbody></table><p><br></p>`, true);
  };

  const toggleParagraphBorder = () => {
    restoreSelection();
    const blocks = getTargetBlocks();
    if (!blocks.length) return;
    const hasBorder = !!blocks[0].style.border;
    for (const blk of blocks) {
      if (hasBorder) {
        blk.style.border = '';
        blk.style.padding = '';
      } else {
        blk.style.border = '1px solid #000';
        blk.style.padding = '4px 6px';
      }
    }
    setDirty(true);
    syncFromCaret();
  };

  const printDocument = () => {
    try {
      const nm = fileId ? fs.get(fileId)?.name : localFile ? localFile.name : 'Document';
      const html = wrapStandaloneHtml(ed.current?.innerHTML || '<p><br></p>', nm || 'Document');
      const ifr = document.createElement('iframe');
      ifr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
      document.body.appendChild(ifr);
      ifr.onload = () => {
        try {
          ifr.contentWindow?.focus();
          ifr.contentWindow?.print();
        } finally {
          setTimeout(() => ifr.remove(), 1200);
        }
      };
      ifr.srcdoc = html;
    } catch (e) {
      os.msg({ icon: 'error', title: 'Print', text: e.message });
    }
  };

  const getContextBeforeCaret = () => {
    const el = ed.current;
    if (!el) return '';
    const sel = window.getSelection();
    let rng = null;
    if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).startContainer)) rng = sel.getRangeAt(0);
    else if (savedRange.current && el.contains(savedRange.current.startContainer)) rng = savedRange.current;
    if (!rng) return (el.innerText || '').slice(-120);
    try {
      const pre = document.createRange();
      pre.setStart(el, 0);
      pre.setEnd(rng.startContainer, rng.startOffset);
      return pre.toString().slice(-120);
    } catch {
      return (el.innerText || '').slice(-120);
    }
  };

  const getCharBeforeCaret = () => getContextBeforeCaret().slice(-1);

  const insertDictatedText = (rawTranscript) => {
    const el = ed.current;
    if (!el) return;
    const sel = window.getSelection();
    const hasLiveInEditor = sel && sel.rangeCount > 0 && el.contains(sel.anchorNode);
    if (!hasLiveInEditor) {
      if (savedRange.current && el.contains(savedRange.current.commonAncestorContainer)) {
        restoreSelection();
      } else {
        el.focus();
        const r = document.createRange();
        const lastBlk = el.lastElementChild;
        if (lastBlk && /^(P|DIV|H[1-6]|LI|BLOCKQUOTE)$/i.test(lastBlk.tagName)) {
          r.selectNodeContents(lastBlk);
        } else {
          r.selectNodeContents(el);
        }
        r.collapse(false);
        sel?.removeAllRanges();
        sel?.addRange(r);
      }
    }
    const chunk = formatDictatedChunk(rawTranscript, getCharBeforeCaret());
    if (!chunk) return;
    try {
      document.execCommand('insertText', false, chunk);
    } catch {
      const curSel = window.getSelection();
      if (curSel && curSel.rangeCount > 0) {
        const r = curSel.getRangeAt(0);
        r.deleteContents();
        const tn = document.createTextNode(chunk);
        r.insertNode(tn);
        r.setStartAfter(tn);
        r.collapse(true);
        curSel.removeAllRanges();
        curSel.addRange(r);
      }
    }
    setDirty(true);
    updateWordCount();
    captureSelection();
  };

  const voice = useVoiceDictation({
    onResult: insertDictatedText,
    onError: (msg) => os.msg({ icon: 'warning', title: 'WinBox Pad Voice Dictation', text: msg }),
    getContextText: getContextBeforeCaret,
  });

  const loadContent = (rawText, filename = '') => {
    paintSpellHighlights([]);
    const ext = fs.ext(filename);
    let html;
    let nextFmt = 'rtf';
    if (ext === 'html' || ext === 'htm') {
      html = sanitizeHtmlForEditor(rawText);
      nextFmt = 'html';
    } else if (ext === 'rtf' || rawText.trimStart().startsWith('{\\rtf')) {
      html = rtfToHtml(rawText);
      nextFmt = 'rtf';
    } else {
      html = rawText
        .split(/\r?\n/)
        .map((line) => `<p>${line ? line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : '<br>'}</p>`)
        .join('');
    }
    if (ed.current) {
      ed.current.innerHTML = html || '<p><br></p>';
      ed.current.style.paddingLeft = '';
      ed.current.style.paddingRight = '';
      selectedImgRef.current = null;
      activeTableRef.current = null;
      activeCellRef.current = null;
      setImgBox(null);
      setTblBox(null);
      updateWordCount();
      setRulerLeft(0);
      setRulerRight(0);
      setBlockStyle('p');
      syncFromCaret();
    }
    setFormat(nextFmt);
    setDirty(false);
  };

  const loadFromBlob = async (blob, filename) => {
    paintSpellHighlights([]);
    const ext = fs.ext(filename);
    const applyLoadedHtml = (html, nextFmt) => {
      if (ed.current) {
        ed.current.innerHTML = html || '<p><br></p>';
        ed.current.style.paddingLeft = '';
        ed.current.style.paddingRight = '';
        selectedImgRef.current = null;
        activeTableRef.current = null;
        activeCellRef.current = null;
        setImgBox(null);
        setTblBox(null);
        updateWordCount();
        setRulerLeft(0);
        setRulerRight(0);
        setBlockStyle('p');
        syncFromCaret();
      }
      setFormat(nextFmt);
      setDirty(false);
      scheduleLiveSpellCheck(250, 1100);
    };

    if (ext === 'docx') {
      const { importDocxFromBlob } = await import('../utils/wordDocx.js');
      const res = await importDocxFromBlob(blob, filename);
      applyLoadedHtml(res.html, 'docx');
      return;
    }
    if (ext === 'odt' || ext === 'fodt') {
      const { importOdtFromBlob } = await import('../utils/wordOdf.js');
      const res = await importOdtFromBlob(blob, filename);
      applyLoadedHtml(res.html, 'odt');
      return;
    }
    if (ext === 'doc') {
      const { importLegacyDocFromBlob } = await import('../utils/wordDocx.js');
      const res = await importLegacyDocFromBlob(blob, filename);
      applyLoadedHtml(res.html, res.mode === 'rtf' ? 'rtf' : res.mode === 'html' ? 'html' : 'docx');
      return;
    }
    if (ext === 'zip') {
      const { extractHtmlFromZip } = await import('../utils/htmlZip.js');
      const buf = new Uint8Array(await blob.arrayBuffer());
      const res = extractHtmlFromZip(buf, filename);
      applyLoadedHtml(res.html, 'zip');
      return;
    }
    const txt = await blob.text();
    loadContent(txt, filename);
    scheduleLiveSpellCheck(250, 1100);
  };

  useEffect(() => {
    const mode = props.skinMode === 'word95' ? 'word95' : 'wordpad';
    const key = mode === 'word95' ? 'win95.word95.lastDoc.v1' : 'win95.wordpad.lastDoc.v1';

    if (props.transferId) {
      if (ed.current) ed.current.innerHTML = '<p><br></p>';
      draftReadyRef.current = true;
      SmartTransfer.getTransfer(props.transferId).then((t) => {
        if (t) receiveTransferRef.current?.(t, props.transferAction || 'open');
      });
      return;
    }

    if (props.fileId) {
      if (ed.current) ed.current.innerHTML = '<p><br></p>';
      draftReadyRef.current = true;
      const n = fs.get(props.fileId);
      if (n) {
        loadFromBlob(fs.toBlob(n), n.name)
          .then(() => {
            st.current.fileId = props.fileId;
            st.current.localFile = null;
            flushLastDoc();
          })
          .catch((e) => os.msg({ icon: 'error', title: 'WinBox Pad', text: e.message }));
      }
      return;
    }

    let restored = false;
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const saved = JSON.parse(raw);
        const hasNode = Boolean(saved?.fileId && fs.get(saved.fileId));
        if (saved && (typeof saved.html === 'string' || hasNode || saved.localName)) {
          if (typeof saved.html === 'string' && ed.current) {
            ed.current.innerHTML = saved.html || '<p><br></p>';
            lastHtmlRef.current = ed.current.innerHTML;
            const nextFileId = hasNode ? saved.fileId : null;
            const nextLocal = !hasNode && saved.localName ? { name: saved.localName, handle: null } : null;
            const nextFmt = saved.format || 'rtf';
            const nextDirty = Boolean(saved.dirty);
            setFileId(nextFileId);
            setLocalFile(nextLocal);
            setFormat(nextFmt);
            setDirty(nextDirty);
            st.current = { fileId: nextFileId, localFile: nextLocal, format: nextFmt, dirty: nextDirty, skinMode: mode };
            const txt = ed.current.innerText?.trim() || '';
            setWordCount(txt ? txt.split(/\s+/).length : 0);
            syncFromCaret();
            scheduleLiveSpellCheck(250, 1100);
            restored = true;
          } else if (hasNode) {
            const n = fs.get(saved.fileId);
            if (n) {
              setFileId(n.id);
              setLocalFile(null);
              loadFromBlob(fs.toBlob(n), n.name).catch(() => {});
              restored = true;
            }
          }
        }
      }
    } catch { /* ignore corrupted storage */ }

    if (!restored && ed.current) {
      ed.current.innerHTML = '<p><br></p>';
      lastHtmlRef.current = '<p><br></p>';
    }
    draftReadyRef.current = true;
  }, [win.nonce]); // eslint-disable-line

  useEffect(() => {
    if (!draftReadyRef.current) return;
    schedulePersistLastDoc();
  }, [fileId, localFile, format, dirty, skinMode, schedulePersistLastDoc]);

  useEffect(() => {
    const onUnload = () => flushLastDoc();
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      flushLastDoc();
    };
  }, [flushLastDoc]);

  useEffect(() => {
    if (active) SmartTransfer.touchApp('wordpad', win.id);
  }, [active, win.id]);

  useEffect(() => {
    if (props.skinMode === 'word95' || props.skinMode === 'wordpad') {
      setSkinMode(props.skinMode);
    }
  }, [props.skinMode, win.nonce]);

  useEffect(() => {
    const nm = fileId ? fs.get(fileId)?.name : localFile ? localFile.name : 'Document';
    const appTitle = skinMode === 'word95' ? 'WinBox Word' : 'WinBox Pad';
    os.setTitle(win.id, `${nm || 'Document'}${dirty ? '*' : ''} - ${appTitle}`, skinMode === 'word95' ? 'word95' : 'wordpad');
  }, [fileId, localFile, dirty, skinMode, win.id, os]);

  const inlineBlobImagesForStandaloneHtml = async (rawBodyHtml) => {
    if (!rawBodyHtml.includes('blob:')) return rawBodyHtml;
    const parsed = new DOMParser().parseFromString(rawBodyHtml, 'text/html');
    for (const im of [...parsed.body.querySelectorAll('img')]) {
      const src = im.getAttribute('src') || '';
      if (src.startsWith('blob:')) {
        try {
          const res = await fetch(src);
          const b = await res.blob();
          im.setAttribute('src', await blobToDataUrl(b));
        } catch { /* ignore */ }
      }
    }
    return parsed.body.innerHTML;
  };

  const serialize = async (targetFormat, docTitle = 'Document') => {
    const bodyHtml = ed.current?.innerHTML || '<p><br></p>';
    if (targetFormat === 'html') {
      const standaloneBody = await inlineBlobImagesForStandaloneHtml(bodyHtml);
      return { text: wrapStandaloneHtml(standaloneBody, docTitle), mime: 'text/html', ext: 'html' };
    }
    return { text: htmlToRtf(bodyHtml), mime: 'application/rtf', ext: 'rtf' };
  };

  const saveHtmlZipToPC = async () => {
    const s = st.current;
    const baseName = (s.localFile?.name || (s.fileId ? fs.get(s.fileId)?.name : '') || 'Document').replace(/\.\w+$/, '');
    try {
      const { packHtmlToZip } = await import('../utils/htmlZip.js');
      const { blob, imageCount } = await packHtmlToZip(ed.current?.innerHTML || '<p><br></p>', baseName);
      const res = await saveLocalFile({
        blob,
        suggestedName: `${baseName}.zip`,
        description: 'HTML + Images ZIP Package',
        ext: '.zip',
      });
      if (!res) return false;
      setLocalFile({ name: res.name, handle: null });
      setFileId(null);
      setFormat('zip');
      setDirty(false);
      os.msg({
        icon: 'info',
        title: 'WinBox Pad HTML Package Saved',
        text: `Saved "${res.name}" with index.html and ${imageCount} image(s) inside images/.`,
      });
      return true;
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Pad', text: 'Could not save HTML ZIP package: ' + e.message });
      return false;
    }
  };

  const saveHtmlZipToC = async () => {
    const s = st.current;
    const baseName = (s.fileId ? fs.get(s.fileId)?.name : s.localFile?.name || 'Document').replace(/\.\w+$/, '');
    const r = await os.fileDialog({
      mode: 'save',
      exts: ['zip'],
      name: `${baseName}.zip`,
      title: 'Save HTML Package (.zip) to Drive C:',
    });
    if (!r) return false;
    try {
      const { packHtmlToZip } = await import('../utils/htmlZip.js');
      const { blob } = await packHtmlToZip(ed.current?.innerHTML || '<p><br></p>', r.name.replace(/\.\w+$/, ''));
      const node = r.existing
        ? fs.write(r.existing.id, blob, 'application/zip')
        : fs.create({ name: r.name, parent: r.parent, data: blob, mime: 'application/zip' });
      setFileId(node.id);
      setLocalFile(null);
      setFormat('zip');
      setDirty(false);
      return true;
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Pad', text: e.message });
      return false;
    }
  };

  const saveDocxToPC = async (forceDialog = false) => {
    const s = st.current;
    const rawBase = s.localFile?.name || (s.fileId ? fs.get(s.fileId)?.name : '') || 'Document';
    const baseName = rawBase.replace(/\.[^.]+$/, '');
    const suggested = `${baseName}.docx`;
    const reuseHandle = !forceDialog && s.localFile?.handle && /\.docx$/i.test(s.localFile.name || '') ? s.localFile.handle : null;
    try {
      const { exportHtmlToDocx, DOCX_MIME } = await import('../utils/wordDocx.js');
      const { blob } = await exportHtmlToDocx(ed.current?.innerHTML || '<p><br></p>', baseName);
      const res = await saveLocalFile({
        data: blob,
        name: suggested,
        mime: DOCX_MIME,
        handle: reuseHandle,
        types: DOC_TYPES,
        forceDialog: forceDialog || !reuseHandle,
      });
      if (!res) return false;
      const nextLocal = { name: res.name, handle: res.handle || reuseHandle || null };
      setLocalFile(nextLocal);
      setFileId(null);
      setFormat('docx');
      setDirty(false);
      st.current.dirty = false;
      st.current.localFile = nextLocal;
      return true;
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Pad', text: 'Could not export .docx: ' + e.message });
      return false;
    }
  };

  const saveDocxToC = async (as = false) => {
    const s = st.current;
    const existingNode = s.fileId ? fs.get(s.fileId) : null;
    const isExistingDocx = existingNode && /\.docx$/i.test(existingNode.name || '');
    try {
      const { exportHtmlToDocx, DOCX_MIME } = await import('../utils/wordDocx.js');
      if (!as && isExistingDocx) {
        const { blob } = await exportHtmlToDocx(ed.current?.innerHTML || '<p><br></p>', existingNode.name.replace(/\.[^.]+$/, ''));
        fs.write(existingNode.id, blob, DOCX_MIME);
        setFormat('docx');
        setDirty(false);
        st.current.dirty = false;
        return true;
      }
      const baseName = (existingNode?.name || s.localFile?.name || 'Document').replace(/\.[^.]+$/, '');
      const r = await os.fileDialog({
        mode: 'save',
        exts: ['docx'],
        name: `${baseName}.docx`,
        title: 'Save Word Document (.docx) to Drive C:',
      });
      if (!r) return false;
      const { blob } = await exportHtmlToDocx(ed.current?.innerHTML || '<p><br></p>', r.name.replace(/\.[^.]+$/, ''));
      const node = r.existing
        ? fs.write(r.existing.id, blob, DOCX_MIME)
        : fs.create({ name: r.name, parent: r.parent, data: blob, mime: DOCX_MIME });
      setFileId(node.id);
      setLocalFile(null);
      setFormat('docx');
      setDirty(false);
      st.current.dirty = false; st.current.fileId = node.id; st.current.localFile = null;
      return true;
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Pad', text: 'Could not save .docx to C:: ' + e.message });
      return false;
    }
  };

  const saveOdtToPC = async (forceDialog = false) => {
    const s = st.current;
    const rawBase = s.localFile?.name || (s.fileId ? fs.get(s.fileId)?.name : '') || 'Document';
    const baseName = rawBase.replace(/\.[^.]+$/, '');
    const suggested = `${baseName}.odt`;
    const reuseHandle = !forceDialog && s.localFile?.handle && /\.odt$/i.test(s.localFile.name || '') ? s.localFile.handle : null;
    try {
      const { exportHtmlToOdt, ODT_MIME } = await import('../utils/wordOdf.js');
      const { blob } = await exportHtmlToOdt(ed.current?.innerHTML || '<p><br></p>', baseName);
      const res = await saveLocalFile({
        data: blob,
        name: suggested,
        mime: ODT_MIME,
        handle: reuseHandle,
        types: DOC_TYPES,
        forceDialog: forceDialog || !reuseHandle,
      });
      if (!res) return false;
      const nextLocal = { name: res.name, handle: res.handle || reuseHandle || null };
      setLocalFile(nextLocal);
      setFileId(null);
      setFormat('odt');
      setDirty(false);
      st.current.dirty = false;
      st.current.localFile = nextLocal;
      return true;
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Pad', text: 'Could not export .odt: ' + e.message });
      return false;
    }
  };

  const saveOdtToC = async (as = false) => {
    const s = st.current;
    const existingNode = s.fileId ? fs.get(s.fileId) : null;
    const isExistingOdt = existingNode && /\.odt$/i.test(existingNode.name || '');
    try {
      const { exportHtmlToOdt, ODT_MIME } = await import('../utils/wordOdf.js');
      if (!as && isExistingOdt) {
        const { blob } = await exportHtmlToOdt(ed.current?.innerHTML || '<p><br></p>', existingNode.name.replace(/\.[^.]+$/, ''));
        fs.write(existingNode.id, blob, ODT_MIME);
        setFormat('odt');
        setDirty(false);
        st.current.dirty = false;
        return true;
      }
      const baseName = (existingNode?.name || s.localFile?.name || 'Document').replace(/\.[^.]+$/, '');
      const r = await os.fileDialog({
        mode: 'save',
        exts: ['odt'],
        name: `${baseName}.odt`,
        title: 'Save OpenDocument Text (.odt) to Drive C:',
      });
      if (!r) return false;
      const { blob } = await exportHtmlToOdt(ed.current?.innerHTML || '<p><br></p>', r.name.replace(/\.[^.]+$/, ''));
      const node = r.existing
        ? fs.write(r.existing.id, blob, ODT_MIME)
        : fs.create({ name: r.name, parent: r.parent, data: blob, mime: ODT_MIME });
      setFileId(node.id);
      setLocalFile(null);
      setFormat('odt');
      setDirty(false);
      st.current.dirty = false; st.current.fileId = node.id; st.current.localFile = null;
      return true;
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Pad', text: 'Could not save .odt to C:: ' + e.message });
      return false;
    }
  };

  const saveToC = async (as = false, forceExt = null) => {
    const s = st.current;
    if (forceExt === 'zip' || (!as && !forceExt && s.format === 'zip' && s.fileId && /\.zip$/i.test(fs.get(s.fileId)?.name || ''))) {
      return saveHtmlZipToC();
    }
    if (forceExt === 'docx' || (!as && !forceExt && s.format === 'docx' && s.fileId && /\.docx$/i.test(fs.get(s.fileId)?.name || ''))) {
      return saveDocxToC(false);
    }
    if (forceExt === 'odt' || (!as && !forceExt && s.format === 'odt' && s.fileId && /\.odt$/i.test(fs.get(s.fileId)?.name || ''))) {
      return saveOdtToC(false);
    }
    let id = s.fileId;
    try {
      let targetName = id && fs.get(id) ? fs.get(id).name : s.localFile?.name || `Document.${forceExt || (s.format === 'zip' ? 'html' : s.format)}`;
      if (/\.doc$/i.test(targetName) && !forceExt) targetName = targetName.replace(/\.doc$/i, '.docx');
      if (/\.fodt$/i.test(targetName) && !forceExt) targetName = targetName.replace(/\.fodt$/i, '.odt');
      if (forceExt) targetName = targetName.replace(/\.\w+$/, '') + '.' + forceExt;

      if (!id || as || !fs.get(id) || forceExt || /\.(doc|fodt)$/i.test(fs.get(id)?.name || '')) {
        const r = await os.fileDialog({
          mode: 'save',
          exts: forceExt ? [forceExt] : ['docx', 'odt', 'rtf', 'html', 'htm', 'zip'],
          name: targetName,
          title: 'Save As (Drive C:)',
        });
        if (!r) return false;
        if (/\.docx$/i.test(r.name)) {
          const { exportHtmlToDocx, DOCX_MIME } = await import('../utils/wordDocx.js');
          const { blob } = await exportHtmlToDocx(ed.current?.innerHTML || '<p><br></p>', r.name.replace(/\.[^.]+$/, ''));
          id = r.existing ? fs.write(r.existing.id, blob, DOCX_MIME).id : fs.create({ name: r.name, parent: r.parent, data: blob, mime: DOCX_MIME }).id;
          setFormat('docx');
        } else if (/\.odt$/i.test(r.name)) {
          const { exportHtmlToOdt, ODT_MIME } = await import('../utils/wordOdf.js');
          const { blob } = await exportHtmlToOdt(ed.current?.innerHTML || '<p><br></p>', r.name.replace(/\.[^.]+$/, ''));
          id = r.existing ? fs.write(r.existing.id, blob, ODT_MIME).id : fs.create({ name: r.name, parent: r.parent, data: blob, mime: ODT_MIME }).id;
          setFormat('odt');
        } else if (/\.zip$/i.test(r.name)) {
          const { packHtmlToZip } = await import('../utils/htmlZip.js');
          const { blob } = await packHtmlToZip(ed.current?.innerHTML || '<p><br></p>', r.name.replace(/\.\w+$/, ''));
          id = r.existing ? fs.write(r.existing.id, blob, 'application/zip').id : fs.create({ name: r.name, parent: r.parent, data: blob, mime: 'application/zip' }).id;
          setFormat('zip');
        } else {
          const chosenFmt = /\.html?$/i.test(r.name) ? 'html' : 'rtf';
          const { text, mime } = await serialize(chosenFmt, r.name);
          id = r.existing ? fs.write(r.existing.id, text, mime).id : fs.create({ name: r.name, parent: r.parent, data: text, mime }).id;
          setFormat(chosenFmt);
        }
      } else {
        const curName = fs.get(id).name;
        const chosenFmt = /\.html?$/i.test(curName) ? 'html' : 'rtf';
        const { text, mime } = await serialize(chosenFmt, curName);
        fs.write(id, text, mime);
        setFormat(chosenFmt);
      }
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Pad', text: e.message });
      return false;
    }
    setFileId(id); setLocalFile(null); setDirty(false);
    st.current.dirty = false; st.current.fileId = id; st.current.localFile = null;
    return true;
  };

  const saveToLocalPC = async (forceDialog = false, forceExt = null) => {
    const s = st.current;
    if (forceExt === 'zip' || (!forceDialog && !forceExt && s.format === 'zip')) {
      return saveHtmlZipToPC();
    }
    if (forceExt === 'docx' || (!forceExt && (s.format === 'docx' || /\.docx?$/i.test(s.localFile?.name || '')))) {
      return saveDocxToPC(forceDialog);
    }
    if (forceExt === 'odt' || (!forceExt && (s.format === 'odt' || /\.f?odt$/i.test(s.localFile?.name || '')))) {
      return saveOdtToPC(forceDialog);
    }
    let suggested = s.localFile?.name || (s.fileId ? fs.get(s.fileId)?.name : null) || `Document.${forceExt || s.format}`;
    if (forceExt) suggested = suggested.replace(/\.\w+$/, '') + '.' + forceExt;
    const chosenFmt = forceExt ? (forceExt === 'html' ? 'html' : 'rtf') : /\.html?$/i.test(suggested) ? 'html' : s.format === 'html' ? 'html' : 'rtf';
    const { text, mime } = await serialize(chosenFmt, suggested);
    try {
      const res = await saveLocalFile({
        data: text,
        name: suggested,
        mime,
        handle: forceDialog || forceExt ? null : s.localFile?.handle,
        types: DOC_TYPES,
        forceDialog: forceDialog || !!forceExt,
      });
      if (!res) return false;
      if (/\.docx$/i.test(res.name)) {
        const { exportHtmlToDocx, DOCX_MIME } = await import('../utils/wordDocx.js');
        const { blob } = await exportHtmlToDocx(ed.current?.innerHTML || '<p><br></p>', res.name.replace(/\.[^.]+$/, ''));
        await saveLocalFile({ data: blob, name: res.name, mime: DOCX_MIME, handle: res.handle || null });
        const nextLocal = { name: res.name, handle: res.handle || null };
        setLocalFile(nextLocal); setFormat('docx'); setDirty(false);
        st.current.dirty = false; st.current.localFile = nextLocal;
        return true;
      }
      if (/\.odt$/i.test(res.name)) {
        const { exportHtmlToOdt, ODT_MIME } = await import('../utils/wordOdf.js');
        const { blob } = await exportHtmlToOdt(ed.current?.innerHTML || '<p><br></p>', res.name.replace(/\.[^.]+$/, ''));
        await saveLocalFile({ data: blob, name: res.name, mime: ODT_MIME, handle: res.handle || null });
        const nextLocal = { name: res.name, handle: res.handle || null };
        setLocalFile(nextLocal); setFormat('odt'); setDirty(false);
        st.current.dirty = false; st.current.localFile = nextLocal;
        return true;
      }
      const actualFmt = /\.html?$/i.test(res.name) ? 'html' : 'rtf';
      const nextLocal = { name: res.name, handle: res.handle || (!forceExt ? s.localFile?.handle : null) || null };
      setLocalFile(nextLocal);
      setFormat(actualFmt);
      setDirty(false);
      st.current.dirty = false;
      st.current.localFile = nextLocal;
      return true;
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Pad', text: 'Could not save to computer: ' + e.message });
      return false;
    }
  };

  const save = async (as = false) => {
    if (st.current.localFile && !st.current.fileId) return saveToLocalPC(as);
    return saveToC(as);
  };

  const confirmDiscard = async () => {
    if (!st.current.dirty) return true;
    const nm = st.current.fileId ? fs.get(st.current.fileId)?.name : st.current.localFile?.name || 'Document';
    const r = await os.msg({
      title: 'WinBox Pad',
      icon: 'question',
      text: `Save changes to ${nm}?`,
      buttons: ['Yes', 'No', 'Cancel'],
    });
    if (r === 'Cancel') return false;
    if (r === 'Yes') return save(false);
    return true;
  };
  useEffect(() => { os.setGuard(win.id, confirmDiscard); return () => os.setGuard(win.id, null); }, []); // eslint-disable-line

  const newDoc = async () => {
    if (!(await confirmDiscard())) return;
    if (ed.current) {
      ed.current.innerHTML = '<p><br></p>';
      ed.current.style.paddingLeft = '';
      ed.current.style.paddingRight = '';
    }
    selectedImgRef.current = null;
    activeTableRef.current = null;
    activeCellRef.current = null;
    setImgBox(null);
    setTblBox(null);
    setRulerLeft(0); setRulerRight(0); setBlockStyle('p');
    setFileId(null); setLocalFile(null); setFormat('rtf'); setDirty(false);
    st.current = { ...st.current, fileId: null, localFile: null, format: 'rtf', dirty: false };
    lastHtmlRef.current = '<p><br></p>';
    try { localStorage.removeItem(getLastDocKey()); } catch { /* ignore */ }
    updateWordCount();
    paintSpellHighlights([]);
  };

  const openFromC = async () => {
    if (!(await confirmDiscard())) return;
    const n = await os.fileDialog({ mode: 'open', exts: ['docx', 'doc', 'odt', 'fodt', 'rtf', 'html', 'htm', 'zip', 'txt', 'md'], title: 'Open from Drive C:' });
    if (n) {
      try {
        await loadFromBlob(fs.toBlob(n), n.name);
        setFileId(n.id);
        setLocalFile(null);
      } catch (e) {
        os.msg({ icon: 'error', title: 'WinBox Pad', text: e.message });
      }
    }
  };

  const openFromPC = async () => {
    if (!(await confirmDiscard())) return;
    const picked = await pickLocalFiles({ accept: '.docx,.doc,.odt,.fodt,.rtf,.html,.htm,.zip,.txt,.md', types: DOC_TYPES });
    if (!picked) return;
    try {
      await loadFromBlob(picked.file, picked.name);
      setFileId(null);
      setLocalFile({ name: picked.name, handle: picked.handle || null });
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Pad', text: 'Cannot read file: ' + e.message });
    }
  };

  const onDropFile = async (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    e.preventDefault();
    if (!(await confirmDiscard())) return;
    try {
      await loadFromBlob(f, f.name);
      setFileId(null);
      setLocalFile({ name: f.name, handle: null });
    } catch (err) {
      os.msg({ icon: 'error', title: 'WinBox Pad', text: err.message });
    }
  };

  const exec = (cmd, val = null, useSavedRange = false) => {
    if (useSavedRange) restoreSelection();
    else ed.current?.focus();

    try {
      document.execCommand('styleWithCSS', false, true);
    } catch { /* ignore */ }

    let ok = document.execCommand(cmd, false, val);
    if (!ok && cmd === 'hiliteColor') {
      ok = document.execCommand('backColor', false, val);
    }

    const im = selectedImgRef.current;
    if (im && ed.current?.contains(im) && (cmd === 'justifyLeft' || cmd === 'justifyCenter' || cmd === 'justifyRight')) {
      const dir = cmd === 'justifyCenter' ? 'center' : cmd === 'justifyRight' ? 'right' : 'left';
      im.style.float = '';
      im.removeAttribute('align');
      im.style.display = 'block';
      im.style.marginLeft = dir === 'center' || dir === 'right' ? 'auto' : '0';
      im.style.marginRight = dir === 'center' || dir === 'left' ? 'auto' : '0';
    }

    captureSelection();
    setDirty(true);
    updateWordCount();
  };

  const applyHighlight = (hexOrTransparent) => {
    if (hexOrTransparent !== 'transparent') setBgColor(hexOrTransparent);
    exec('hiliteColor', hexOrTransparent, true);
  };

  const insertImageFromPC = async () => {
    const picked = await pickLocalFiles({ accept: 'image/*,.png,.jpg,.jpeg,.gif,.webp,.bmp' });
    if (!picked?.file) return;
    try {
      const dataUrl = await blobToDataUrl(picked.file);
      restoreSelection();
      const safeName = picked.name.replace(/"/g, '');
      exec('insertHTML', `<img src="${dataUrl}" alt="${safeName}" data-filename="${safeName}" style="max-width:100%;height:auto;" />`, true);
    } catch (e) {
      os.msg({ icon: 'error', title: 'Insert Picture', text: e.message });
    }
  };

  const insertImageFromC = async () => {
    const n = await os.fileDialog({ mode: 'open', exts: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'], title: 'Insert Image (Drive C:)' });
    if (!n) return;
    try {
      const dataUrl = await blobToDataUrl(fs.toBlob(n));
      restoreSelection();
      const safeName = n.name.replace(/"/g, '');
      exec('insertHTML', `<img src="${dataUrl}" alt="${safeName}" data-filename="${safeName}" style="max-width:100%;height:auto;" />`, true);
    } catch (e) {
      os.msg({ icon: 'error', title: 'Insert Picture', text: e.message });
    }
  };

  const insertDateTime = () => {
    exec('insertText', new Date().toLocaleString());
  };

  const insertSymbolChar = (ch) => {
    exec('insertText', ch, true);
    setShowSymbolPop(false);
  };

  const clearFormatting = () => {
    restoreSelection();
    try {
      document.execCommand('styleWithCSS', false, true);
      document.execCommand('removeFormat', false, null);
      if (!document.execCommand('hiliteColor', false, 'transparent')) {
        document.execCommand('backColor', false, 'transparent');
      }
    } catch { /* ignore */ }
    const blocks = getTargetBlocks();
    let changedBlock = false;
    for (const blk of blocks) {
      if (blk.style.border) { blk.style.border = ''; blk.style.padding = ''; }
      if (/^H[1-4]|BLOCKQUOTE$/i.test(blk.tagName)) changedBlock = true;
    }
    if (changedBlock) {
      try { document.execCommand('formatBlock', false, '<p>'); } catch { /* ignore */ }
    }
    setPainterFmt(null);
    setDirty(true);
    updateWordCount();
    captureSelection();
  };

  const findNextInEditor = (query, matchCase = false) => {
    const el = ed.current;
    if (!el || !query) return { found: false };
    lastFind.current = query;
    const { segs, full } = collectTextSegments(el);
    if (!segs.length) return { found: false };

    const hay = matchCase ? full : full.toLowerCase();
    const needle = matchCase ? query : query.toLowerCase();

    let startFrom = 0;
    const refRng = savedRange.current && el.contains(savedRange.current.endContainer) ? savedRange.current : null;
    if (refRng) {
      startFrom = linearOffsetFromDom(segs, refRng.endContainer, refRng.endOffset);
    }

    let idx = hay.indexOf(needle, startFrom);
    if (idx < 0 && startFrom > 0) idx = hay.indexOf(needle, 0);
    if (idx < 0) return { found: false };

    const p1 = linearPosToDom(segs, idx, false);
    const p2 = linearPosToDom(segs, idx + query.length, true);
    if (!p1 || !p2) return { found: false };

    const rng = document.createRange();
    rng.setStart(p1.node, p1.offset);
    rng.setEnd(p2.node, p2.offset);
    savedRange.current = rng.cloneRange();
    try {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(rng);
      (p1.node.parentElement || el).scrollIntoView({ block: 'nearest' });
    } catch { /* ignore */ }
    syncFromCaret();
    return { found: true, index: idx };
  };

  const replaceCurrentInEditor = (query, replacement, matchCase = false) => {
    const el = ed.current;
    if (!el || !query) return { replaced: false, found: false, hasNext: false };
    const rng = savedRange.current;
    const selectedText = rng && el.contains(rng.commonAncestorContainer) ? rng.toString() : '';
    const matchesSelected = matchCase
      ? selectedText === query
      : selectedText.toLowerCase() === query.toLowerCase();

    if (!matchesSelected) {
      const first = findNextInEditor(query, matchCase);
      return { replaced: false, found: first.found, hasNext: first.found };
    }

    if (rng.startContainer === rng.endContainer && rng.startContainer.nodeType === 3) {
      const tn = rng.startContainer;
      tn.replaceData(rng.startOffset, rng.endOffset - rng.startOffset, replacement);
      const nextRng = document.createRange();
      nextRng.setStart(tn, rng.startOffset + replacement.length);
      nextRng.collapse(true);
      savedRange.current = nextRng;
    } else {
      rng.deleteContents();
      const tn = document.createTextNode(replacement);
      rng.insertNode(tn);
      const nextRng = document.createRange();
      nextRng.setStartAfter(tn);
      nextRng.collapse(true);
      savedRange.current = nextRng;
    }

    setDirty(true);
    updateWordCount();
    const next = findNextInEditor(query, matchCase);
    return { replaced: true, found: true, hasNext: next.found };
  };

  const replaceAllInEditor = (query, replacement, matchCase = false) => {
    const el = ed.current;
    if (!el || !query) return 0;
    lastFind.current = query;
    const { segs, full } = collectTextSegments(el);
    if (!segs.length) return 0;

    const hay = matchCase ? full : full.toLowerCase();
    const needle = matchCase ? query : query.toLowerCase();
    const matches = [];
    let pos = 0;
    while (pos <= hay.length - needle.length) {
      const idx = hay.indexOf(needle, pos);
      if (idx < 0) break;
      matches.push([idx, idx + query.length]);
      pos = idx + query.length;
    }
    if (!matches.length) return 0;

    // Replace from back to front so earlier text node offsets stay valid
    for (let i = matches.length - 1; i >= 0; i--) {
      const [sIdx, eIdx] = matches[i];
      const p1 = linearPosToDom(segs, sIdx, false);
      const p2 = linearPosToDom(segs, eIdx, true);
      if (!p1 || !p2) continue;
      if (p1.node === p2.node) {
        p1.node.replaceData(p1.offset, p2.offset - p1.offset, replacement);
      } else {
        const rng = document.createRange();
        rng.setStart(p1.node, p1.offset);
        rng.setEnd(p2.node, p2.offset);
        rng.deleteContents();
        const tn = document.createTextNode(replacement);
        rng.insertNode(tn);
      }
    }

    savedRange.current = null;
    setDirty(true);
    updateWordCount();
    syncOverlays();
    return matches.length;
  };

  const openReplaceDialog = () => {
    captureSelection();
    os.dialog((done) => (
      <FindReplaceDialog
        initialFind={lastFind.current}
        onFindNext={findNextInEditor}
        onReplace={replaceCurrentInEditor}
        onReplaceAll={replaceAllInEditor}
        onClose={() => {
          done();
          restoreSelection();
        }}
      />
    ));
  };

  const openSpellCheck = async () => {
    const el = ed.current;
    if (!el) return;
    captureSelection();
    const { segs, full } = collectTextSegments(el);
    if (!segs.length || !full.trim()) {
      os.msg({ icon: 'info', title: 'Spelling', text: 'There is no text in the document to check.' });
      return;
    }

    const sel = window.getSelection();
    let rng = null;
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      rng = sel.getRangeAt(0);
    } else if (savedRange.current && !savedRange.current.collapsed && el.contains(savedRange.current.commonAncestorContainer)) {
      rng = savedRange.current;
    }

    let scopeMode = 'document';
    let scopeStart = 0;
    let scopeEnd = full.length;

    if (rng && rng.toString().trim().length > 0) {
      const a = linearOffsetFromDom(segs, rng.startContainer, rng.startOffset);
      const b = linearOffsetFromDom(segs, rng.endContainer, rng.endOffset);
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      if (hi > lo && full.slice(lo, hi).trim().length > 0) {
        scopeMode = 'selection';
        scopeStart = lo;
        scopeEnd = hi;
      }
    }

    const scopeRef = { start: scopeStart, end: scopeEnd };

    const getScopeText = () => {
      const { full: curFull } = collectTextSegments(ed.current);
      const s = Math.max(0, Math.min(scopeRef.start, curFull.length));
      const e = Math.max(s, Math.min(scopeRef.end, curFull.length));
      return curFull.slice(s, e);
    };

    const highlightScopeSpan = (relOffset, relLength) => {
      const curEl = ed.current;
      if (!curEl) return;
      const { segs: curSegs } = collectTextSegments(curEl);
      if (!curSegs.length) return;
      const p1 = linearPosToDom(curSegs, scopeRef.start + relOffset, false);
      const p2 = linearPosToDom(curSegs, scopeRef.start + relOffset + relLength, true);
      if (!p1 || !p2) return;
      const r = document.createRange();
      r.setStart(p1.node, p1.offset);
      r.setEnd(p2.node, p2.offset);
      savedRange.current = r.cloneRange();
      paintActiveSpellHighlight(r);
      try {
        const curSel = window.getSelection();
        curSel?.removeAllRanges();
        curSel?.addRange(r);
        (p1.node.parentElement || curEl).scrollIntoView({ block: 'nearest' });
      } catch { /* ignore */ }
    };

    const replaceScopeSpan = (relOffset, relLength, replacement) => {
      const curEl = ed.current;
      if (!curEl) return;
      const { segs: curSegs } = collectTextSegments(curEl);
      if (!curSegs.length) return;
      const absStart = scopeRef.start + relOffset;
      const absEnd = absStart + relLength;
      const p1 = linearPosToDom(curSegs, absStart, false);
      const p2 = linearPosToDom(curSegs, absEnd, true);
      if (!p1 || !p2) return;

      if (p1.node === p2.node) {
        p1.node.replaceData(p1.offset, p2.offset - p1.offset, replacement);
      } else {
        const r = document.createRange();
        r.setStart(p1.node, p1.offset);
        r.setEnd(p2.node, p2.offset);
        r.deleteContents();
        r.insertNode(document.createTextNode(replacement));
      }

      scopeRef.end += (replacement.length - relLength);
      setDirty(true);
      updateWordCount();
      syncOverlays();
    };

    setShowBrowserSpellPop(false);
    setSpellDlgSession({
      key: Date.now(),
      scopeMode,
      getScopeText,
      onHighlightSpan: highlightScopeSpan,
      onReplaceSpan: replaceScopeSpan,
    });
  };

  const toggleBrowserSpellPop = () => {
    setShowBrowserSpellPop((prev) => {
      const next = !prev;
      if (next) {
        setSpellDlgSession(null);
        paintActiveSpellHighlight(null);
        if (!browserSpellOn && !browserSpellUserOffRef.current) {
          setBrowserSpellOn(true);
        }
        focusDocCleanly();
      }
      return next;
    });
  };

  const replaceAbsSpan = (absOffset, relLength, replacement) => {
    const curEl = ed.current;
    if (!curEl) return;
    const { segs: curSegs } = collectTextSegments(curEl);
    if (!curSegs.length) return;
    const p1 = linearPosToDom(curSegs, absOffset, false);
    const p2 = linearPosToDom(curSegs, absOffset + relLength, true);
    if (!p1 || !p2) return;

    let caretNode = p1.node;
    let caretOff = p1.offset + replacement.length;
    if (p1.node === p2.node) {
      p1.node.replaceData(p1.offset, p2.offset - p1.offset, replacement);
    } else {
      const r = document.createRange();
      r.setStart(p1.node, p1.offset);
      r.setEnd(p2.node, p2.offset);
      r.deleteContents();
      const tn = document.createTextNode(replacement);
      r.insertNode(tn);
      caretNode = tn;
      caretOff = replacement.length;
    }

    try {
      const cr = document.createRange();
      cr.setStart(caretNode, Math.min(caretOff, caretNode.length ?? caretOff));
      cr.collapse(true);
      savedRange.current = cr.cloneRange();
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(cr);
    } catch { /* ignore */ }

    setDirty(true);
    updateWordCount();
    syncOverlays();
  };

  const applyLiveSpellFix = async (match, replacement) => {
    if (!match || !replacement) return;
    replaceAbsSpan(match.offset, match.length, replacement);
    const diff = replacement.length - match.length;
    const end = match.offset + match.length;
    const next = spellMatchesRef.current
      .filter((m) => !(m.offset === match.offset && m.length === match.length))
      .map((m) => (m.offset >= end ? { ...m, offset: m.offset + diff } : m));
    paintSpellHighlights(next);
    const mods = spellModsRef.current || await loadWordPadSpellMods();
    spellModsRef.current = mods;
    mods.dictMod.learnCorrection(match.word, replacement);
  };

  const applyLiveSpellFixAll = async (match, replacement) => {
    if (!match || !replacement) return;
    const targetWord = match.word;
    const matching = spellMatchesRef.current.filter((m) => m.word === targetWord);
    let remaining = spellMatchesRef.current.filter((m) => m.word !== targetWord);
    const sorted = [...matching].sort((a, b) => b.offset - a.offset);
    for (const m of sorted) {
      replaceAbsSpan(m.offset, m.length, replacement);
      const diff = replacement.length - m.length;
      const mEnd = m.offset + m.length;
      remaining = remaining.map((r) => (r.offset >= mEnd ? { ...r, offset: r.offset + diff } : r));
    }
    paintSpellHighlights(remaining);
    const mods = spellModsRef.current || await loadWordPadSpellMods();
    spellModsRef.current = mods;
    mods.dictMod.learnCorrection(targetWord, replacement);
  };

  const applyLiveSpellIgnore = async (match) => {
    if (!match?.word) return;
    const targetLower = match.word.toLowerCase();
    const next = spellMatchesRef.current.filter((m) => m.word.toLowerCase() !== targetLower);
    paintSpellHighlights(next);
    const mods = spellModsRef.current || await loadWordPadSpellMods();
    spellModsRef.current = mods;
    mods.dictMod.learnIgnoredWord(match.word);
  };

  const findText = async () => {
    const q = await os.prompt({ title: 'Find', label: 'Find what:', value: lastFind.current });
    if (!q) return;
    lastFind.current = q;
    const res = findNextInEditor(q, false);
    if (!res.found) {
      os.msg({ icon: 'info', title: skinMode === 'word95' ? 'WinBox Word' : 'WinBox Pad', text: `${skinMode === 'word95' ? 'WinBox Word' : 'WinBox Pad'} has finished searching the document.\n"${q}" was not found.` });
    } else {
      restoreSelection();
    }
  };

  // --- Smart Image & Table Handle Actions ---
  const startImgResize = (mode, e) => {
    e.preventDefault();
    e.stopPropagation();
    const im = selectedImgRef.current;
    const el = ed.current;
    if (!im || !el?.contains(im)) return;

    const elRect = el.getBoundingClientRect();
    const zoom = el.offsetWidth > 0 && elRect.width > 0
      ? elRect.width / el.offsetWidth
      : (isW95 && zoomPct !== 100 ? zoomPct / 100 : 1);

    const rect = im.getBoundingClientRect();
    const startW = rect.width;
    const aspect = rect.width > 0 ? rect.height / rect.width : 1;
    const startX = e.clientX;
    const startY = e.clientY;

    const hostCell = im.closest('td, th');
    const hostEl = hostCell && el.contains(hostCell) ? hostCell : el;
    const hostCs = getComputedStyle(hostEl);
    const hostPad = (parseFloat(hostCs.paddingLeft) || 0) + (parseFloat(hostCs.paddingRight) || 0);
    const pageMaxW = Math.max(48, Math.round((hostEl.clientWidth || 640) - hostPad));

    const isCentered = (im.style.marginLeft === 'auto' && im.style.marginRight === 'auto') ||
      ((im.closest('p, div, li, h1, h2, h3, h4, blockquote, td, th')?.style?.textAlign || '').toLowerCase() === 'center' &&
        im.style.marginLeft !== '0' && im.style.marginRight !== '0');

    im.removeAttribute('width');
    im.removeAttribute('height');

    const gripTarget = e.currentTarget;
    const pointerId = e.pointerId;
    try { gripTarget?.setPointerCapture?.(pointerId); } catch { /* ignore */ }

    const onMove = (ev) => {
      ev.preventDefault();
      let delta;
      if (mode === 'bm') {
        delta = (ev.clientY - startY) / Math.max(0.15, aspect);
      } else if (mode === 'ml' || mode === 'bl') {
        const dx = startX - ev.clientX;
        delta = isCentered ? dx * 2 : dx;
      } else {
        const dx = ev.clientX - startX;
        delta = isCentered ? dx * 2 : dx;
      }
      const nextCssW = Math.max(24, Math.min(pageMaxW, Math.round((startW + delta) / zoom)));
      im.style.width = `${nextCssW}px`;
      im.style.height = 'auto';
      im.style.maxWidth = '100%';
      const curR = im.getBoundingClientRect();
      setImgDragDim({ w: Math.round(curR.width / zoom), h: Math.round(curR.height / zoom) });
      syncOverlays();
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        if (gripTarget?.hasPointerCapture?.(pointerId)) gripTarget.releasePointerCapture(pointerId);
      } catch { /* ignore */ }
    };
    const onUp = () => {
      cleanup();
      setImgDragDim(null);
      setDirty(true);
      syncOverlays();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const setImgWidthPct = (pct) => {
    const im = selectedImgRef.current;
    if (!im || !ed.current?.contains(im)) return;
    im.removeAttribute('width');
    im.removeAttribute('height');
    if (pct === 100) {
      im.style.width = '';
      im.style.height = 'auto';
      im.style.maxWidth = '100%';
    } else {
      im.style.width = `${pct}%`;
      im.style.height = 'auto';
      im.style.maxWidth = '100%';
    }
    setDirty(true);
    syncOverlays();
    requestAnimationFrame(syncOverlays);
  };

  const alignSelectedImg = (dir) => {
    const im = selectedImgRef.current;
    if (!im || !ed.current?.contains(im)) return;
    im.style.float = '';
    im.removeAttribute('align');
    im.style.display = 'block';
    im.style.marginLeft = dir === 'right' || dir === 'center' ? 'auto' : '0';
    im.style.marginRight = dir === 'left' || dir === 'center' ? 'auto' : '0';
    const blk = im.closest('p, div, li, h1, h2, h3, h4, blockquote, td, th');
    if (blk && ed.current.contains(blk) && blk !== ed.current) {
      blk.style.textAlign = dir;
    }
    setDirty(true);
    syncOverlays();
    requestAnimationFrame(syncOverlays);
  };

  const deleteSelectedImg = () => {
    const im = selectedImgRef.current;
    if (!im) return;
    im.remove();
    selectedImgRef.current = null;
    setImgBox(null);
    setDirty(true);
    updateWordCount();
  };

  const focusTableCell = (cell) => {
    if (!cell) return;
    activeCellRef.current = cell;
    try {
      const r = document.createRange();
      r.selectNodeContents(cell);
      r.collapse(true);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
      savedRange.current = r.cloneRange();
    } catch { /* ignore */ }
  };

  const tableAction = (act) => {
    const tbl = activeTableRef.current;
    if (!tbl || !ed.current?.contains(tbl)) return;
    const rows = [...tbl.rows];
    if (!rows.length) return;
    const cell = activeCellRef.current && tbl.contains(activeCellRef.current)
      ? activeCellRef.current
      : tbl.querySelector('td, th');
    const row = cell?.closest('tr') || rows[0];
    const rowIdx = rows.indexOf(row);
    const colIdx = cell ? cell.cellIndex : 0;
    const colCount = Math.max(1, rows[0]?.cells.length || 1);

    if (act === 'addRow') {
      const nr = tbl.insertRow(rowIdx >= 0 ? rowIdx + 1 : rows.length);
      for (let c = 0; c < colCount; c++) {
        const td = nr.insertCell(c);
        td.innerHTML = '<br>';
      }
      focusTableCell(nr.cells[Math.min(colIdx, nr.cells.length - 1)]);
    } else if (act === 'delRow') {
      if (rows.length <= 1) {
        tbl.remove();
        activeTableRef.current = null;
        activeCellRef.current = null;
        setTblBox(null);
      } else {
        tbl.deleteRow(rowIdx >= 0 ? rowIdx : rows.length - 1);
        const nextRow = tbl.rows[Math.min(rowIdx, tbl.rows.length - 1)];
        focusTableCell(nextRow?.cells[Math.min(colIdx, (nextRow?.cells.length || 1) - 1)]);
      }
    } else if (act === 'addCol') {
      const insertAt = colIdx >= 0 ? colIdx + 1 : colCount;
      for (let r = 0; r < tbl.rows.length; r++) {
        const curRow = tbl.rows[r];
        const isHdrRow = r === 0 && curRow.cells[0]?.tagName === 'TH';
        const nc = document.createElement(isHdrRow ? 'th' : 'td');
        nc.innerHTML = '<br>';
        if (isHdrRow) nc.style.background = '#dfdfdf';
        if (tbl.dataset.borderless === '1') nc.style.border = 'none';
        const refCell = curRow.cells[insertAt] || null;
        curRow.insertBefore(nc, refCell);
      }
      focusTableCell(tbl.rows[Math.max(0, rowIdx)]?.cells[insertAt]);
    } else if (act === 'delCol') {
      if (colCount <= 1) {
        tbl.remove();
        activeTableRef.current = null;
        activeCellRef.current = null;
        setTblBox(null);
      } else {
        for (const r of tbl.rows) {
          if (r.cells[colIdx]) r.deleteCell(colIdx);
        }
        const curRow = tbl.rows[Math.max(0, rowIdx)];
        focusTableCell(curRow?.cells[Math.max(0, Math.min(colIdx, curRow.cells.length - 1))]);
      }
    } else if (act === 'toggleHeader') {
      const firstRow = tbl.rows[0];
      if (firstRow) {
        const makeTh = firstRow.cells[0]?.tagName !== 'TH';
        const cells = [...firstRow.cells];
        for (const c of cells) {
          const replacement = document.createElement(makeTh ? 'th' : 'td');
          replacement.innerHTML = c.innerHTML || '<br>';
          if (c.style.border) replacement.style.border = c.style.border;
          if (makeTh) {
            replacement.style.background = '#dfdfdf';
            replacement.style.fontWeight = 'bold';
          }
          firstRow.replaceChild(replacement, c);
        }
        focusTableCell(firstRow.cells[Math.min(colIdx, firstRow.cells.length - 1)]);
      }
    } else if (act === 'toggleBorders') {
      const borderless = tbl.dataset.borderless === '1';
      tbl.dataset.borderless = borderless ? '' : '1';
      for (const c of tbl.querySelectorAll('td, th')) {
        c.style.border = borderless ? '' : 'none';
      }
    } else if (act === 'delTable') {
      tbl.remove();
      activeTableRef.current = null;
      activeCellRef.current = null;
      setTblBox(null);
    }

    setDirty(true);
    updateWordCount();
    requestAnimationFrame(syncOverlays);
  };

  // --- SmartTransfer Helpers ---
  const docName = () => {
    const s = st.current;
    return (s.fileId ? fs.get(s.fileId)?.name : s.localFile?.name) || 'Document';
  };

  const hasDocText = () => !!(ed.current?.innerText?.trim());
  const hasDocImages = () => !!(ed.current?.querySelector('img'));
  const hasDocContent = () => hasDocText() || hasDocImages();

  const getSelectionOrFull = () => {
    const el = ed.current;
    if (!el) return { text: '', html: '', hasSelection: false };
    const sel = window.getSelection();
    let rng = null;
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      rng = sel.getRangeAt(0);
    } else if (savedRange.current && !savedRange.current.collapsed && el.contains(savedRange.current.commonAncestorContainer)) {
      rng = savedRange.current;
    }
    if (rng) {
      const box = document.createElement('div');
      box.appendChild(rng.cloneContents());
      return { text: rng.toString(), html: box.innerHTML, hasSelection: true };
    }
    return {
      text: (el.innerText || '').replace(/\r?\n/g, '\n'),
      html: el.innerHTML || '',
      hasSelection: false,
    };
  };

  const wordBridgeRef = useRef(null);
  wordBridgeRef.current = {
    getContext: () => {
      const el = ed.current;
      const docRaw = (el?.innerText || '').replace(/\r?\n/g, '\n');
      const docTrim = docRaw.trim();
      const docWordCount = docTrim ? docTrim.split(/\s+/).length : 0;
      const { text, hasSelection } = getSelectionOrFull();
      const useSel = Boolean(hasSelection && text.trim());
      const activeText = useSel ? text : docRaw;
      const activeTrim = activeText.trim();
      const scopeWords = activeTrim ? activeTrim.split(/\s+/).length : 0;

      let ctxBefore = '';
      if (el) {
        const sel = window.getSelection();
        let rng = null;
        if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).endContainer)) rng = sel.getRangeAt(0);
        else if (savedRange.current && el.contains(savedRange.current.endContainer)) rng = savedRange.current;
        if (rng) {
          try {
            const pre = document.createRange();
            pre.setStart(el, 0);
            pre.setEnd(rng.endContainer, rng.endOffset);
            ctxBefore = pre.toString().slice(-1800);
          } catch {
            ctxBefore = docRaw.slice(-1800);
          }
        } else {
          ctxBefore = docRaw.slice(-1800);
        }
      }

      return {
        winId: win.id,
        appId: win.appId || (skinMode === 'word95' ? 'word95' : 'wordpad'),
        appLabel: skinMode === 'word95' ? 'WinBox Word' : 'WinBox Pad',
        docTitle: docName(),
        scope: useSel ? 'selection' : 'document',
        text: activeText,
        wordCount: scopeWords,
        docWordCount,
        contextBefore: ctxBefore,
      };
    },
    applyAiText: (mode, newText, expectedScope = 'document') => {
      const el = ed.current;
      if (!el || typeof newText !== 'string') return false;
      const sel = window.getSelection();
      const escapeP = (str) =>
        str
          .split(/\r?\n/)
          .map((line) => `<p>${line ? line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : '<br>'}</p>`)
          .join('');

      const insertPlainAtSelection = (str) => {
        try {
          if (document.execCommand('insertText', false, str)) return true;
        } catch { /* fallback below */ }
        if (sel && sel.rangeCount > 0) {
          const r = sel.getRangeAt(0);
          r.deleteContents();
          const lines = str.split(/\r?\n/);
          const frag = document.createDocumentFragment();
          let lastNode = null;
          lines.forEach((ln, idx) => {
            if (idx > 0) {
              const br = document.createElement('br');
              frag.appendChild(br);
              lastNode = br;
            }
            if (ln) {
              const tn = document.createTextNode(ln);
              frag.appendChild(tn);
              lastNode = tn;
            }
          });
          r.insertNode(frag);
          if (lastNode) {
            const cr = document.createRange();
            cr.setStartAfter(lastNode);
            cr.collapse(true);
            sel.removeAllRanges();
            sel.addRange(cr);
            savedRange.current = cr.cloneRange();
          }
          return true;
        }
        return false;
      };

      el.focus();

      if (mode === 'replace') {
        if (expectedScope === 'selection') {
          let rng = null;
          if (sel && sel.rangeCount > 0 && !sel.isCollapsed && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
            rng = sel.getRangeAt(0);
          } else if (savedRange.current && !savedRange.current.collapsed && el.contains(savedRange.current.commonAncestorContainer)) {
            rng = savedRange.current;
          }
          if (rng && sel) {
            sel.removeAllRanges();
            sel.addRange(rng);
            insertPlainAtSelection(newText);
          } else {
            return false;
          }
        } else {
          if (sel) {
            const r = document.createRange();
            r.selectNodeContents(el);
            sel.removeAllRanges();
            sel.addRange(r);
            if (!insertPlainAtSelection(newText)) {
              el.innerHTML = escapeP(newText) || '<p><br></p>';
            }
          } else {
            el.innerHTML = escapeP(newText) || '<p><br></p>';
          }
        }
      } else if (mode === 'insert') {
        let hasCaret = false;
        if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
          hasCaret = true;
        } else if (savedRange.current && el.contains(savedRange.current.commonAncestorContainer) && sel) {
          sel.removeAllRanges();
          sel.addRange(savedRange.current);
          hasCaret = true;
        }
        if (!hasCaret && sel) {
          const r = document.createRange();
          const lastBlk = el.lastElementChild;
          if (lastBlk && /^(P|DIV|H[1-6]|LI|BLOCKQUOTE)$/i.test(lastBlk.tagName)) r.selectNodeContents(lastBlk);
          else r.selectNodeContents(el);
          r.collapse(false);
          sel.removeAllRanges();
          sel.addRange(r);
        } else if (sel && sel.rangeCount > 0 && !sel.getRangeAt(0).collapsed) {
          // Collapse to end of selection when inserting continuation after selected text
          const r = sel.getRangeAt(0).cloneRange();
          r.collapse(false);
          sel.removeAllRanges();
          sel.addRange(r);
        }
        const prevChar = getCharBeforeCaret();
        const needsSpace = prevChar && !/\s/.test(prevChar) && newText && !/^[\s,.;:!?)'"’”]/.test(newText);
        insertPlainAtSelection((needsSpace ? ' ' : '') + newText);
      } else if (mode === 'append') {
        if (sel) {
          const r = document.createRange();
          r.selectNodeContents(el);
          r.collapse(false);
          sel.removeAllRanges();
          sel.addRange(r);
          const prefix = (el.innerText || '').trim() ? '\n\n' : '';
          if (!insertPlainAtSelection(prefix + newText)) {
            el.insertAdjacentHTML('beforeend', escapeP(newText));
          }
        } else {
          el.insertAdjacentHTML('beforeend', escapeP(newText));
        }
      }

      setDirty(true);
      updateWordCount();
      captureSelection();
      syncOverlays();
      return true;
    },
  };

  useEffect(() => {
    const unregister = registerWordAssistantTarget(win.id, {
      getContext: () => wordBridgeRef.current?.getContext(),
      applyAiText: (mode, text, scope) => wordBridgeRef.current?.applyAiText(mode, text, scope),
    });
    return unregister;
  }, [win.id]);

  const pickWordPadImageBlob = async () => {
    const el = ed.current;
    if (!el) return null;
    const imgs = [...el.querySelectorAll('img')];
    if (!imgs.length) {
      os.msg({ icon: 'info', title: 'Smart Send', text: 'There are no images in this document.' });
      return null;
    }
    let targetImg = null;
    if (selectedImgRef.current && el.contains(selectedImgRef.current)) {
      targetImg = selectedImgRef.current;
    } else if (imgs.length === 1) {
      targetImg = imgs[0];
    } else {
      const candidates = imgs.map((im, idx) => ({
        imgEl: im,
        previewSrc: im.src,
        label: im.getAttribute('data-filename') || im.getAttribute('alt') || `Image ${idx + 1}`,
        dims: im.naturalWidth ? `${im.naturalWidth}×${im.naturalHeight}` : '',
      }));
      const picked = await pickImageDialog(os, candidates, 'Select Image from WinBox Pad');
      targetImg = picked?.imgEl || null;
    }
    if (!targetImg) return null;
    const blob = await SmartTransfer.imageSrcToBlob(targetImg.currentSrc || targetImg.src);
    if (!blob) {
      os.msg({ icon: 'error', title: 'Smart Send', text: 'Could not read image data.' });
      return null;
    }
    const label = targetImg.getAttribute('data-filename') || targetImg.getAttribute('alt') || 'WinBox Pad Image';
    return { blob, title: label };
  };

  const receiveTransfer = useCallback(async (transfer, action = 'open') => {
    if (!transfer || !ed.current) return false;
    const el = ed.current;
    const isImg = transfer.contentType?.startsWith('image/');
    let mode = action;

    if (mode === 'open' && hasDocContent()) {
      const choice = await receiveConflictDialog(os, {
        targetApp: 'wordpad',
        sourceName: SmartTransfer.APP_NAMES[transfer.sourceApp] || transfer.sourceApp,
        title: transfer.title,
        isImage: isImg,
      });
      if (!choice || choice === 'cancel') return false;
      mode = choice; // 'replace' | 'insert' | 'append'
    } else if (mode === 'open') {
      mode = 'replace';
    }

    let htmlChunk = '';
    if (isImg) {
      const blob = transfer.payload instanceof Blob
        ? transfer.payload
        : await SmartTransfer.imageSrcToBlob(String(transfer.payload || ''));
      if (!blob) {
        os.msg({ icon: 'error', title: 'WinBox Pad', text: 'Could not load received image.' });
        return false;
      }
      const url = regBlob(blob);
      const safeName = (transfer.title || 'image.png').replace(/"/g, '');
      htmlChunk = `<p><img src="${url}" alt="${safeName}" data-filename="${safeName}" style="max-width:100%;height:auto;" /></p>`;
    } else if (transfer.contentType === 'text/html') {
      htmlChunk = sanitizeHtmlForEditor(String(transfer.payload || ''));
    } else {
      htmlChunk = SmartTransfer.plainTextToEditableHtml(String(transfer.payload || ''));
    }

    if (mode === 'replace') {
      el.innerHTML = htmlChunk || '<p><br></p>';
      setFormat(transfer.contentType === 'text/html' ? 'html' : st.current.format);
      setDirty(true);
      updateWordCount();
      return true;
    }

    if (mode === 'append') {
      if (el.innerHTML.trim() === '<p><br></p>' || !hasDocContent()) {
        el.innerHTML = htmlChunk || '<p><br></p>';
      } else {
        el.insertAdjacentHTML('beforeend', htmlChunk);
      }
      setDirty(true);
      updateWordCount();
      return true;
    }

    // mode === 'insert'
    if (savedRange.current && el.contains(savedRange.current.commonAncestorContainer)) {
      restoreSelection();
      document.execCommand('insertHTML', false, htmlChunk);
      captureSelection();
    } else {
      el.insertAdjacentHTML('beforeend', htmlChunk);
    }
    setDirty(true);
    updateWordCount();
    return true;
  }, [os]); // eslint-disable-line

  const receiveTransferRef = useRef(receiveTransfer);
  receiveTransferRef.current = receiveTransfer;

  useEffect(() => {
    return SmartTransfer.registerApp('wordpad', win.id, {
      getCapability: () => ({
        hasText: hasDocText(),
        hasHtml: hasDocContent(),
        hasImage: hasDocImages(),
        hasContent: hasDocContent(),
      }),
      pullFor: async (targetApp, kind) => {
        if (kind === 'image' || targetApp === 'paint') {
          const im = await pickWordPadImageBlob();
          return im ? { contentType: im.blob.type || 'image/png', payload: im.blob, title: im.title } : null;
        }
        const { text, html } = getSelectionOrFull();
        if (targetApp === 'browser' && html) {
          return { contentType: 'text/html', payload: html, title: docName() };
        }
        return text.trim() ? { contentType: 'text/plain', payload: text, title: docName() } : null;
      },
      receiveTransfer: async (t, act) => receiveTransferRef.current?.(t, act),
    });
  }, [win.id]); // eslint-disable-line

  const sendToNotepadTxt = async () => {
    const { text } = getSelectionOrFull();
    if (!text.trim()) {
      os.msg({ icon: 'info', title: 'Smart Send', text: 'There is no text to send.' });
      return;
    }
    await SmartTransfer.send({
      sourceApp: 'wordpad',
      targetApp: 'notepad',
      contentType: 'text/plain',
      payload: text,
      title: docName().replace(/\.\w+$/, '') + '.txt',
    });
  };

  const sendToNotepadHtml = async () => {
    const { html, hasSelection } = getSelectionOrFull();
    const cleaned = (html || '').trim();
    if (!cleaned || cleaned === '<p><br></p>') {
      os.msg({ icon: 'info', title: 'Smart Send', text: 'Document is empty.' });
      return;
    }
    const base = docName().replace(/\.\w+$/, '');
    const htmlPayload = hasSelection
      ? cleaned
      : wrapStandaloneHtml(await inlineBlobImagesForStandaloneHtml(cleaned), base);
    await SmartTransfer.send({
      sourceApp: 'wordpad',
      targetApp: 'notepad',
      contentType: 'text/html',
      payload: htmlPayload,
      title: `${base}.html`,
      meta: { syntaxHighlight: true, asSource: true },
    });
  };

  const sendToPaint = async () => {
    const picked = await pickWordPadImageBlob();
    if (!picked) return;
    await SmartTransfer.send({
      sourceApp: 'wordpad',
      targetApp: 'paint',
      contentType: picked.blob.type || 'image/png',
      payload: picked.blob,
      title: picked.title,
    });
  };

  const pullFrom = async (sourceApp, kind = 'any') => {
    try {
      const t = await SmartTransfer.pull({ sourceApp, targetApp: 'wordpad', kind });
      if (!t) {
        os.msg({ icon: 'info', title: 'WinBox Pad', text: `No content available from ${SmartTransfer.APP_NAMES[sourceApp]}.` });
        return;
      }
      await receiveTransfer(t, 'open');
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Pad', text: e.message });
    }
  };

  const pasteClipboard = async () => {
    try {
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read();
        for (const it of items) {
          const imgType = it.types.find((t) => t.startsWith('image/'));
          if (imgType) {
            const b = await it.getType(imgType);
            const url = regBlob(b);
            exec('insertHTML', `<p><img src="${url}" alt="pasted.png" style="max-width:100%;height:auto;" /></p>`, true);
            return;
          }
          if (it.types.includes('text/html')) {
            const html = sanitizeHtmlForEditor(await (await it.getType('text/html')).text());
            exec('insertHTML', html, true);
            return;
          }
        }
      }
      const txt = await navigator.clipboard.readText();
      if (txt) exec('insertText', txt, true);
    } catch {
      os.msg({ icon: 'info', title: 'WinBox Pad', text: 'Clipboard access was blocked by the browser. Use Ctrl+V to paste.' });
    }
  };

  const editorContextMenu = (e) => {
    if (showBrowserSpellPop) {
      e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const clickedImg = e.target?.closest?.('img');
    if (clickedImg) selectedImgRef.current = clickedImg;
    captureSelection();
    const sel = window.getSelection();
    const hasSel = !!(sel && sel.rangeCount > 0 && !sel.isCollapsed && ed.current?.contains(sel.getRangeAt(0).commonAncestorContainer));

    // Detect highlighted spelling mistake under right-click pointer (no panel needed)
    let hitIssue = null;
    const el = ed.current;
    if (el && !clickedImg && liveSpellOn) {
      let hitRange = null;
      if (typeof document.caretRangeFromPoint === 'function') {
        hitRange = document.caretRangeFromPoint(e.clientX, e.clientY);
      } else if (typeof document.caretPositionFromPoint === 'function') {
        const pos = document.caretPositionFromPoint(e.clientX, e.clientY);
        if (pos) {
          hitRange = document.createRange();
          hitRange.setStart(pos.offsetNode, pos.offset);
          hitRange.collapse(true);
        }
      }
      if (hitRange && el.contains(hitRange.startContainer)) {
        const { segs, full } = collectTextSegments(el);
        const clickOff = linearOffsetFromDom(segs, hitRange.startContainer, hitRange.startOffset);
        hitIssue = spellMatchesRef.current.find((m) => (
          clickOff >= m.offset &&
          clickOff <= m.offset + m.length &&
          full.slice(m.offset, m.offset + m.length) === m.word
        )) || null;

        // Instant local spell.json check under pointer even before background timer fires
        if (!hitIssue && spellModsRef.current?.dictMod) {
          let s = clickOff;
          let end = clickOff;
          const isWordCh = (ch) => !!ch && /[\p{L}'-]/u.test(ch);
          while (s > 0 && isWordCh(full[s - 1])) s -= 1;
          while (end < full.length && isWordCh(full[end])) end += 1;
          if (end > s) {
            const ig = spellModsRef.current.dictMod.buildIgnoreSet();
            const { localMatches } = spellModsRef.current.dictMod.findLocalSpellMatches(
              full,
              [{ origStart: s, origEnd: end }],
              ig,
            );
            if (localMatches.length) hitIssue = localMatches[0];
          }
        }
      }
    }

    const items = [];
    if (hitIssue) {
      const sugs = (hitIssue.suggestions || []).slice(0, 5);
      if (sugs.length) {
        sugs.forEach((sug, idx) => {
          items.push({
            label: idx === 0 ? `✓ ${sug}` : `   ${sug}`,
            bold: idx === 0,
            shortcut: idx === 0 ? 'Accept' : undefined,
            onClick: () => applyLiveSpellFix(hitIssue, sug),
          });
        });
        const dupCount = spellMatchesRef.current.filter((m) => m.word === hitIssue.word).length;
        if (dupCount > 1) {
          items.push({
            label: `Accept &All "${hitIssue.word}" → "${sugs[0]}"`,
            onClick: () => applyLiveSpellFixAll(hitIssue, sugs[0]),
          });
        }
      } else {
        items.push({ label: `(No suggestions for "${hitIssue.word}")`, disabled: true });
      }
      items.push(
        { label: `&Ignore "${hitIssue.word}" (ignore.json)`, onClick: () => applyLiveSpellIgnore(hitIssue) },
        { label: 'S&pelling and grammar v2...', shortcut: 'F7', onClick: openSpellCheck },
        { sep: true },
      );
    }

    items.push(
      { label: 'Cu&t', disabled: !hasSel, onClick: () => exec('cut', null, true) },
      { label: '&Copy', disabled: !hasSel && !clickedImg, onClick: () => (hasSel ? exec('copy', null, true) : null) },
      { label: '&Paste', onClick: pasteClipboard },
      { label: 'C&lear', disabled: !hasSel, onClick: () => exec('delete', null, true) },
      { sep: true },
      { label: 'Select &All', onClick: () => exec('selectAll') },
      { sep: true },
      {
        label: 'F&ormat',
        sub: [
          { label: '&Bold', onClick: () => exec('bold', null, true) },
          { label: '&Italic', onClick: () => exec('italic', null, true) },
          { label: '&Underline', onClick: () => exec('underline', null, true) },
          { sep: true },
          { label: 'B&ullet Style', onClick: () => exec('insertUnorderedList', null, true) },
          { label: 'Align &Left', onClick: () => exec('justifyLeft', null, true) },
          { label: 'Align &Center', onClick: () => exec('justifyCenter', null, true) },
          { label: 'Align &Right', onClick: () => exec('justifyRight', null, true) },
        ],
      },
      { label: 'B&ullet Style', onClick: () => exec('insertUnorderedList', null, true) },
      ...(!hitIssue ? [{ label: 'S&pelling and grammar v2...', shortcut: 'F7', onClick: openSpellCheck }] : []),
      { sep: true },
      { label: voice.listening ? '⏸️ &Voice Dictation: Stop' : '🎙️ &Voice Dictation: Start', onClick: () => voice.toggle() },
      {
        label: 'Voice &Language',
        sub: VOICE_LANGUAGES.map((l) => ({
          label: l.label,
          radio: true,
          checked: voice.lang === l.id,
          onClick: () => voice.changeLang(l.id),
        })),
      },
    );
    if (clickedImg) {
      items.push({ sep: true }, { label: 'Send Image to &WinBox Paint', onClick: sendToPaint });
    }
    os.showMenu(e.clientX, e.clientY, items);
  };

  useEffect(() => {
    if (!active) return;
    const h = (e) => {
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); save(false); }
      else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveToLocalPC(true); }
      else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); openFromPC(); }
      else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); openFromC(); }
      else if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newDoc(); }
      else if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); findText(); }
      else if (e.ctrlKey && e.key.toLowerCase() === 'h') { e.preventDefault(); openReplaceDialog(); }
      else if (e.key === 'F7') { e.preventDefault(); openSpellCheck(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const menus = [
    { label: '&File', items: [
      { label: '&New', shortcut: 'Ctrl+N', onClick: newDoc },
      { label: '&Open (Drive C:)...', shortcut: 'Ctrl+O', onClick: openFromC },
      { label: 'Open from &Local PC (DOCX / DOC / ODT / RTF / HTML / ZIP)...', shortcut: 'Ctrl+Shift+O', onClick: openFromPC },
      { sep: true },
      { label: '&Save', shortcut: 'Ctrl+S', onClick: () => save(false) },
      { label: 'Save &As (Drive C:)...', onClick: () => saveToC(true) },
      { label: 'Save to Local &PC...', shortcut: 'Ctrl+Shift+S', onClick: () => saveToLocalPC(false) },
      { sep: true },
      { label: 'Export as Word Document (.&docx) to PC...', onClick: () => saveDocxToPC(true) },
      { label: 'Export as Word Document (.docx) to &C:\\...', onClick: () => saveDocxToC(true) },
      { label: 'Export as &OpenDocument (.odt) to PC...', onClick: () => saveOdtToPC(true) },
      { label: 'Export as OpenDocument (.odt) to C:\\...', onClick: () => saveOdtToC(true) },
      { label: 'Export as &RTF (.rtf) to PC...', onClick: () => saveToLocalPC(true, 'rtf') },
      { label: 'Export as &HTML (.html) to PC...', onClick: () => saveToLocalPC(true, 'html') },
      { label: 'Export as HTML (.html) to &C:\\...', onClick: () => saveToC(true, 'html') },
      { label: 'Export HTML + Images &ZIP (.zip) to PC...', onClick: saveHtmlZipToPC },
      { label: 'Export HTML + Images ZIP (.zip) to C:\\...', onClick: saveHtmlZipToC },
      { sep: true },
      { label: '&Page Margins Preset', sub: [
        { label: 'Default (0 px)', onClick: () => applyDocMarginPreset(0) },
        { label: 'Narrow (24 px)', onClick: () => applyDocMarginPreset(24) },
        { label: 'Standard Letter (48 px)', onClick: () => applyDocMarginPreset(48) },
        { label: 'Wide Quote (80 px)', onClick: () => applyDocMarginPreset(80) },
      ] },
      { label: 'Print...', onClick: printDocument },
      { sep: true },
      { label: 'E&xit', onClick: () => os.close(win.id) },
    ] },
    { label: '&Edit', items: [
      { label: '&Undo', shortcut: 'Ctrl+Z', onClick: () => exec('undo') },
      { label: '&Redo', shortcut: 'Ctrl+Y', onClick: () => exec('redo') },
      { sep: true },
      { label: 'Cu&t', shortcut: 'Ctrl+X', onClick: () => exec('cut') },
      { label: '&Copy', shortcut: 'Ctrl+C', onClick: () => exec('copy') },
      { label: 'Select &All', shortcut: 'Ctrl+A', onClick: () => exec('selectAll') },
      { sep: true },
      { label: '&Find...', shortcut: 'Ctrl+F', onClick: findText },
      { label: '&Replace...', shortcut: 'Ctrl+H', onClick: openReplaceDialog },
      { label: '&Spelling and grammar v2...', shortcut: 'F7', onClick: openSpellCheck },
      { label: 'Spell &Browser...', onClick: () => { if (!showBrowserSpellPop) toggleBrowserSpellPop(); } },
    ] },
    { label: '&View', items: [
      { label: '&Toolbar', checked: showToolbar, onClick: () => setShowToolbar(!showToolbar) },
      { label: '&Format Bar', checked: showFormatBar, onClick: () => setShowFormatBar(!showFormatBar) },
      { label: '&Ruler', checked: showRuler, onClick: () => setShowRuler(!showRuler) },
      { label: '&Spell Check', checked: liveSpellOn, onClick: toggleAutoSpell },
      { sep: true },
      { label: '&WinBox Word Skin Mode', checked: skinMode === 'word95', onClick: () => setSkinMode((m) => (m === 'word95' ? 'wordpad' : 'word95')) },
      ...(skinMode === 'word95'
        ? [
          { label: '&Page Layout View', radio: true, checked: word95View === 'page', onClick: () => setWord95View('page') },
          { label: '&Normal View', radio: true, checked: word95View === 'normal', onClick: () => setWord95View('normal') },
          { label: 'Show/Hide ¶ &Marks', checked: showMarks, onClick: () => setShowMarks((v) => !v) },
        ]
        : []),
    ] },
    { label: '&Insert', items: [
      { label: '&Picture from PC...', onClick: insertImageFromPC },
      { label: 'Picture from Drive &C:...', onClick: insertImageFromC },
      { sep: true },
      { label: '&Table...', onClick: insertTable },
      { label: '&Symbol (Ω)...', onClick: () => { captureSelection(); setShowSymbolPop(true); } },
      { label: '&Date and Time', onClick: insertDateTime },
      { label: '&Horizontal Rule', onClick: () => exec('insertHorizontalRule') },
    ] },
    { label: 'F&ormat', items: [
      { label: '&Bold', onClick: () => exec('bold') },
      { label: '&Italic', onClick: () => exec('italic') },
      { label: '&Underline', onClick: () => exec('underline') },
      { label: 'Format &Painter', checked: !!painterFmt, onClick: toggleFormatPainter },
      { sep: true },
      { label: 'Clear &Highlight Background', onClick: () => applyHighlight('transparent') },
      { label: '&Clear Formatting', onClick: clearFormatting },
      { sep: true },
      { label: 'Bullet &Style', onClick: () => exec('insertUnorderedList') },
      { label: '&Numbered List', onClick: () => exec('insertOrderedList') },
      { label: '&Increase Indent', onClick: () => adjustIndent(24) },
      { label: '&Decrease Indent', onClick: () => adjustIndent(-24) },
      { label: '&Reset Paragraph Margins', onClick: resetCurrentMargins },
      { sep: true },
      { label: 'Align &Left', onClick: () => exec('justifyLeft') },
      { label: 'Align &Center', onClick: () => exec('justifyCenter') },
      { label: 'Align &Right', onClick: () => exec('justifyRight') },
      { label: '&Justify', onClick: () => exec('justifyFull') },
    ] },
    { label: '&Send', items: () => [
      { label: 'Send to &WinBox Notes as TXT', disabled: !hasDocText(), onClick: sendToNotepadTxt },
      { label: 'Send to WinBox Notes as &HTML (Syntax Highlight ON)', disabled: !hasDocContent(), onClick: sendToNotepadHtml },
      { label: 'Send to &WinBox Paint (selected image)', disabled: !hasDocImages(), onClick: sendToPaint },
      { sep: true },
      { label: 'Get from &WinBox Paint', disabled: !SmartTransfer.canPull('paint', 'image'), onClick: () => pullFrom('paint', 'image') },
      { label: 'Get from &WinBox Explorer', disabled: !SmartTransfer.canPull('browser'), onClick: () => pullFrom('browser', 'any') },
      { label: 'Get from &WinBox Notes', disabled: !SmartTransfer.canPull('notepad'), onClick: () => pullFrom('notepad', 'any') },
      { sep: true },
      { label: 'Transfer &History & Cache...', onClick: () => openTransferHistoryDialog(os) },
    ] },
    { label: '&Help', items: [
      { label: '&Help Topics', onClick: () => os.open('help') },
      { sep: true },
      { label: skinMode === 'word95' ? '&About WinBox Word' : '&About WinBox Pad', onClick: () => os.msg({ icon: 'info', title: skinMode === 'word95' ? 'About WinBox Word' : 'About WinBox Pad', text: `${skinMode === 'word95' ? 'WinBox Word\nWinBox Word Retro Nostalgia' : 'WinBox Pad\nWinBox Pad Retro Nostalgia'}\nSupports Word (.docx/.doc), OpenDocument (.odt/.fodt), Rich Text (.rtf), HTML (.html/.zip), Interactive Margin Ruler, Spelling & Grammar v2, and Smart Office Transfer.` }) },
    ] },
  ];

  const sourceLabel = fileId ? fs.pathOf(fileId) : localFile ? `Local PC: ${localFile.name}${localFile.handle ? ' (Direct Write)' : ''}` : 'New Document';

  const isW95 = skinMode === 'word95';
  const appCls = `app wp-app${isW95 ? ` wp-word95 wp-view-${word95View}` : ''}`;

  return (
    <div className={appCls} onDragOver={(e) => e.preventDefault()} onDrop={onDropFile}>
      <MenuBar menus={menus} />
      {showToolbar && (
        <div className="toolbar">
          {isW95 && <span className="wp-grip" />}
          <button className="btn tool" title="New" onClick={newDoc}><WpIcon name="new" /></button>
          <button className="btn tool" title="Open from Drive C:" onClick={openFromC}><WpIcon name="open-c" /></button>
          <button className="btn tool" title="Open RTF/HTML/ZIP from Local PC" onClick={openFromPC}><WpIcon name="open-pc" /></button>
          <button className="btn tool" title="Save" onClick={() => save(false)}><WpIcon name="save" /></button>
          <button className="btn tool" title="Save to Local PC" onClick={() => saveToLocalPC(false)}><WpIcon name="save-pc" /></button>
          {isW95 && (
            <>
              <button className="btn tool" title="Print" onClick={printDocument}><WpIcon name="print" /></button>
              <span className="tb-div" />
              <button className="btn tool" title="Cut" onMouseDown={(e) => { e.preventDefault(); exec('cut'); }}><WpIcon name="cut" /></button>
              <button className="btn tool" title="Copy" onMouseDown={(e) => { e.preventDefault(); exec('copy'); }}><WpIcon name="copy" /></button>
              <button className="btn tool" title="Paste" onMouseDown={(e) => { e.preventDefault(); captureSelection(); }} onClick={pasteClipboard}><WpIcon name="paste" /></button>
              <button className={'btn tool ' + (painterFmt ? 'pressed' : '')} title="Format Painter (copy & apply selection formatting)" onMouseDown={(e) => { e.preventDefault(); captureSelection(); }} onClick={toggleFormatPainter}><WpIcon name="format-painter" /></button>
              <span className="tb-div" />
              <button className="btn tool" title="Undo" onClick={() => exec('undo')}><WpIcon name="undo" /></button>
              <button className="btn tool" title="Redo" onClick={() => exec('redo')}><WpIcon name="redo" /></button>
            </>
          )}
          <span className="tb-div" />
          <button className="btn tool" title="Insert Picture from PC" onClick={insertImageFromPC}><WpIcon name="image" /></button>
          {isW95 && <button className="btn tool" title="Insert Table" onMouseDown={(e) => { e.preventDefault(); captureSelection(); }} onClick={insertTable}><WpIcon name="table" /></button>}
          <button className="btn tool" title="Export RTF" onClick={() => saveToLocalPC(true, 'rtf')}><WpIcon name="rtf" /></button>
          <button className="btn tool" title="Export HTML" onClick={() => saveToLocalPC(true, 'html')}><WpIcon name="html" /></button>
          <button className="btn tool" title="Export HTML + images/ folder (.zip)" onClick={saveHtmlZipToPC}><WpIcon name="zip" /></button>
          <span className="tb-div" />
          {!isW95 && <button className="btn tool" title="Undo" onClick={() => exec('undo')}><WpIcon name="undo" /></button>}
          <button className={'btn tool ' + (spellDlgSession ? 'pressed' : '')} title="Spelling and grammar v2 (F7) — selected text or full document" onMouseDown={(e) => { e.preventDefault(); captureSelection(); }} onClick={openSpellCheck}><WpIcon name="spell" /></button>
          <button
            className={'btn tool ' + (showBrowserSpellPop ? 'pressed' : '')}
            title="Spell Browser"
            aria-label="Spell Browser"
            onMouseDown={(e) => { e.preventDefault(); captureSelection(); }}
            onClick={toggleBrowserSpellPop}
          >
            <WpIcon name="spell-browser" />
          </button>
          <button className="btn tool" title="Find" onClick={findText}><WpIcon name="find" /></button>
          <button className="btn tool" title="Insert Date/Time" onClick={insertDateTime}><WpIcon name="date" /></button>
          {isW95 && (
            <>
              <button
                className={'btn tool ' + (showMarks ? 'pressed' : '')}
                title="Show/Hide Paragraph Marks (¶)"
                onClick={() => setShowMarks((v) => !v)}
              >
                <WpIcon name="pilcrow" />
              </button>
              <select
                className="field"
                style={{ height: 22, padding: '0 3px', width: 60 }}
                title="Zoom"
                value={zoomPct}
                onChange={(e) => setZoomPct(Number(e.target.value))}
              >
                {[75, 100, 125, 150].map((z) => (
                  <option key={z} value={z}>{z}%</option>
                ))}
              </select>
            </>
          )}
          <span className="tb-div" />
          <button
            className={'btn tool ' + (voice.listening ? 'pressed' : '')}
            title={voice.listening ? 'Pause Voice Dictation' : 'Start Voice Dictation'}
            onMouseDown={(e) => { e.preventDefault(); captureSelection(); }}
            onClick={voice.toggle}
          >
            <WpIcon name={voice.listening ? 'mic-pause' : 'mic'} />
          </button>
          <select
            className="field"
            style={{ height: 22, padding: '0 4px', maxWidth: 118 }}
            title="Voice Dictation Language"
            value={voice.lang}
            onChange={(e) => voice.changeLang(e.target.value)}
          >
            {VOICE_LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>{l.label}</option>
            ))}
          </select>
          <span className="tb-div" />
          <button
            className={'btn tool ' + (isW95 ? 'pressed' : '')}
            title={isW95 ? 'Switch to WinBox Pad Skin' : 'Switch to WinBox Word Skin Mode'}
            onClick={() => setSkinMode((m) => (m === 'word95' ? 'wordpad' : 'word95'))}
          >
            <WpIcon name="word95" />
          </button>
        </div>
      )}
      {showFormatBar && (
        <div className="toolbar">
          {isW95 && (
            <>
              <span className="wp-grip" />
              <select
                className="field"
                style={{ height: 22, padding: '0 3px', width: 88 }}
                title="Paragraph Style"
                value={blockStyle}
                onChange={(e) => {
                  const tag = e.target.value;
                  setBlockStyle(tag);
                  exec('formatBlock', `<${tag}>`, true);
                }}
              >
                <option value="p">Normal</option>
                <option value="h1">Heading 1</option>
                <option value="h2">Heading 2</option>
                <option value="h3">Heading 3</option>
                <option value="blockquote">Quote</option>
              </select>
            </>
          )}
          <select className="field" style={{ height: 22, padding: '0 4px' }} value={font} onChange={(e) => { setFont(e.target.value); exec('fontName', e.target.value, true); }}>
            {FONTS.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
          <select className="field" style={{ height: 22, padding: '0 4px', width: 60 }} value={fontSize} onChange={(e) => { setFontSize(e.target.value); exec('fontSize', e.target.value, true); }}>
            {SIZES.map(([val, pt]) => <option key={val} value={val}>{pt} pt</option>)}
          </select>
          <span className="tb-div" />
          <button className={'btn tool ' + (fmtState.b ? 'pressed' : '')} title="Bold" onMouseDown={(e) => { e.preventDefault(); exec('bold'); }}><WpIcon name="bold" /></button>
          <button className={'btn tool ' + (fmtState.i ? 'pressed' : '')} title="Italic" onMouseDown={(e) => { e.preventDefault(); exec('italic'); }}><WpIcon name="italic" /></button>
          <button className={'btn tool ' + (fmtState.u ? 'pressed' : '')} title="Underline" onMouseDown={(e) => { e.preventDefault(); exec('underline'); }}><WpIcon name="underline" /></button>
          <label className="btn tool" title="Selected Text Color" onPointerDown={captureSelection} style={{ position: 'relative' }}>
            <WpIcon name="color" color={color} />
            <input type="color" value={color} onChange={(e) => { setColor(e.target.value); exec('foreColor', e.target.value, true); }} style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', cursor: 'pointer' }} />
          </label>
          <label className="btn tool" title="Selected Text Background / Highlight Color" onPointerDown={captureSelection} style={{ position: 'relative' }}>
            <WpIcon name="highlight" bgColor={bgColor} />
            <input type="color" value={bgColor} onChange={(e) => applyHighlight(e.target.value)} style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', cursor: 'pointer' }} />
          </label>
          <button className="btn tool" title="Clear Highlight Background" onMouseDown={(e) => { e.preventDefault(); applyHighlight('transparent'); }}><WpIcon name="clear-highlight" /></button>
          <button className="btn tool" title="Clear Formatting" onMouseDown={(e) => { e.preventDefault(); clearFormatting(); }}><WpIcon name="clear-format" /></button>
          <span className="tb-div" />
          <button className={'btn tool ' + (fmtState.align === 'left' ? 'pressed' : '')} title="Align Left" onMouseDown={(e) => { e.preventDefault(); exec('justifyLeft'); }}><WpIcon name="align-left" /></button>
          <button className={'btn tool ' + (fmtState.align === 'center' ? 'pressed' : '')} title="Center" onMouseDown={(e) => { e.preventDefault(); exec('justifyCenter'); }}><WpIcon name="align-center" /></button>
          <button className={'btn tool ' + (fmtState.align === 'right' ? 'pressed' : '')} title="Align Right" onMouseDown={(e) => { e.preventDefault(); exec('justifyRight'); }}><WpIcon name="align-right" /></button>
          {isW95 && <button className={'btn tool ' + (fmtState.align === 'full' ? 'pressed' : '')} title="Justify" onMouseDown={(e) => { e.preventDefault(); exec('justifyFull'); }}><WpIcon name="align-justify" /></button>}
          <button className={'btn tool ' + (fmtState.ul ? 'pressed' : '')} title="Bullets" onMouseDown={(e) => { e.preventDefault(); exec('insertUnorderedList'); }}><WpIcon name="bullets" /></button>
          {isW95 && (
            <>
              <button className={'btn tool ' + (fmtState.ol ? 'pressed' : '')} title="Numbering" onMouseDown={(e) => { e.preventDefault(); exec('insertOrderedList'); }}><WpIcon name="numbers" /></button>
              <button className="btn tool" title="Decrease Indent" onMouseDown={(e) => { e.preventDefault(); adjustIndent(-24); }}><WpIcon name="outdent" /></button>
              <button className="btn tool" title="Increase Indent" onMouseDown={(e) => { e.preventDefault(); adjustIndent(24); }}><WpIcon name="indent" /></button>
              <button className={'btn tool ' + (fmtState.border ? 'pressed' : '')} title="Toggle Paragraph Border" onMouseDown={(e) => { e.preventDefault(); toggleParagraphBorder(); }}><WpIcon name="border" /></button>
            </>
          )}
          <div className="wp-sym-wrap" ref={symbolPopRef}>
            <button
              className={'btn tool ' + (showSymbolPop ? 'pressed' : '')}
              title="Insert Special Symbol (Ω)"
              onMouseDown={(e) => { e.preventDefault(); captureSelection(); }}
              onClick={() => setShowSymbolPop((v) => !v)}
            >
              <WpIcon name="symbol" />
            </button>
            {showSymbolPop && (
              <div className="wp-sym-pop" onMouseDown={(e) => e.preventDefault()}>
                <div className="wp-sym-title">
                  <span>Insert Symbol</span>
                  <button type="button" className="btn" style={{ minWidth: 0, height: 15, padding: '0 4px', fontSize: 9 }} onClick={() => setShowSymbolPop(false)}>×</button>
                </div>
                <div className="wp-sym-grid">
                  {SPECIAL_SYMBOLS.map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      className="btn wp-sym-btn"
                      title={`Insert ${sym}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insertSymbolChar(sym)}
                    >
                      {sym}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {showRuler && (() => {
        const z = rulerGeom.zoom || 1;
        const visL = Math.min(rulerGeom.width, Math.round(rulerLeft * z));
        const visR = Math.min(rulerGeom.width, Math.round(rulerRight * z));
        const maxInches = Math.max(1, Math.floor((rulerGeom.logicalWidth - 10) / 96));
        const inches = Array.from({ length: maxInches }, (_, idx) => idx + 1);
        const tick8 = Math.max(4, +(12 * z).toFixed(2));
        const tick4 = Math.max(8, +(24 * z).toFixed(2));
        const tick2 = Math.max(16, +(48 * z).toFixed(2));
        const tickStyle = {
          backgroundImage: [
            `repeating-linear-gradient(90deg, #808080 0 1px, transparent 1px ${tick8}px)`,
            `repeating-linear-gradient(90deg, #606060 0 1px, transparent 1px ${tick4}px)`,
            `repeating-linear-gradient(90deg, #404040 0 1px, transparent 1px ${tick2}px)`,
          ].join(', '),
          backgroundSize: '100% 3px, 100% 5px, 100% 7px',
          backgroundRepeat: 'no-repeat',
          backgroundPosition: 'bottom left',
        };
        return (
          <div
            className="wp-ruler-bar"
            ref={rulerBarRef}
            onDoubleClick={resetCurrentMargins}
            title="Drag Left / Right margin markers to adjust paragraph L/R margins (double-click to reset)"
          >
            {isW95 && (
              <button
                type="button"
                className="wp-ruler-corner"
                title="Reset Paragraph Margins (0px)"
                onClick={resetCurrentMargins}
              >
                L
              </button>
            )}
            {isW95 && word95View === 'page' && rulerGeom.pLeft > 0 && (
              <div
                className="wp-ruler-pagemargin l"
                style={{ left: rulerGeom.left - rulerGeom.pLeft, width: rulerGeom.pLeft }}
              />
            )}
            {isW95 && word95View === 'page' && rulerGeom.pRight > 0 && (
              <div
                className="wp-ruler-pagemargin r"
                style={{ left: rulerGeom.left + rulerGeom.width, width: rulerGeom.pRight }}
              />
            )}
            <div
              className="wp-ruler-track"
              ref={rulerTrackRef}
              style={{ left: rulerGeom.left, width: rulerGeom.width }}
            >
              <div className="wp-ruler-shade l" style={{ width: visL }} />
              <div className="wp-ruler-shade r" style={{ width: visR }} />
              <div className="wp-ruler-ticks" style={tickStyle}>
                <div className="wp-ruler-nums">
                  {inches.map((inch) => (
                    <span key={inch} className="wp-ruler-num" style={{ left: Math.round(inch * 96 * z) }}>
                      {inch}
                    </span>
                  ))}
                </div>
              </div>
              <div
                className="wp-rmark l"
                style={{ left: visL }}
                title={`Left Paragraph Margin: ${rulerLeft}px (drag to adjust)`}
                onPointerDown={(e) => startRulerDrag('l', e)}
              >
                <svg viewBox="0 0 11 18" aria-hidden="true">
                  <polygon points="1,1 10,1 10,5 5.5,9 1,5" fill="#dfdfdf" stroke="#000" strokeWidth="1" />
                  <polygon points="5.5,9 10,13 10,15 1,15 1,13" fill="#dfdfdf" stroke="#000" strokeWidth="1" />
                  <rect x="2" y="15" width="7" height="2" fill="#c0c0c0" stroke="#000" strokeWidth="1" />
                </svg>
              </div>
              <div
                className="wp-rmark r"
                style={{ right: visR }}
                title={`Right Paragraph Margin: ${rulerRight}px (drag to adjust)`}
                onPointerDown={(e) => startRulerDrag('r', e)}
              >
                <svg viewBox="0 0 11 18" aria-hidden="true">
                  <polygon points="5.5,9 10,14 10,17 1,17 1,14" fill="#dfdfdf" stroke="#000" strokeWidth="1" />
                </svg>
              </div>
            </div>
            {rulerDrag && (
              <div className="wp-ruler-tip" style={{ left: rulerDrag.x + 10, top: rulerDrag.y - 22 }}>
                {rulerDrag.side === 'l' ? 'Left' : 'Right'} Margin: {rulerDrag.px}px ({(rulerDrag.px / 96).toFixed(2)}")
              </div>
            )}
          </div>
        );
      })()}
      <div className="field wp-scroll" ref={scrollBoxRef} onScroll={syncOverlays}>
        <div className="wp-scroll-inner" ref={scrollInnerRef}>
          <div
            ref={ed}
            className={`wp-page${showMarks ? ' wp-show-marks' : ''}${painterFmt ? ' wp-painter-active' : ''}`}
            style={{ zoom: isW95 && zoomPct !== 100 ? zoomPct / 100 : undefined }}
            contentEditable
            spellCheck={browserSpellOn}
            lang={browserSpellLang === 'auto' ? undefined : browserSpellLang}
            suppressContentEditableWarning
            onLoadCapture={syncOverlays}
            onDragStart={(e) => {
              if (e.target?.closest?.('img')) e.preventDefault();
            }}
            onPointerDown={(e) => {
              const im = e.target?.closest?.('img');
              selectedImgRef.current = im && ed.current?.contains(im) ? im : null;
              const cell = e.target?.closest?.('td, th');
              const tbl = cell ? cell.closest('table') : e.target?.closest?.('table');
              if (tbl && ed.current?.contains(tbl)) {
                activeTableRef.current = tbl;
                activeCellRef.current = cell || tbl.querySelector('td, th');
              } else {
                activeTableRef.current = null;
                activeCellRef.current = null;
              }
              requestAnimationFrame(syncOverlays);
            }}
            onInput={() => { setDirty(true); updateWordCount(); captureSelection(); scheduleLiveSpellCheck(300, 1500); }}
            onKeyDown={handleEditorKeyDown}
            onKeyUp={captureSelection}
            onMouseUp={() => { applyPainterFormatIfArmed(); captureSelection(); }}
            onFocus={syncFromCaret}
            onContextMenu={editorContextMenu}
          />
          {tblBox && !imgBox && (
            <>
              <div
                className="wp-tbl-outline"
                style={{ left: tblBox.left, top: tblBox.top, width: tblBox.width, height: tblBox.height }}
              />
              <div
                className="wp-float-bar"
                style={{
                  left: Math.max(4, tblBox.left),
                  top: tblBox.top >= 25 ? tblBox.top - 23 : tblBox.top + tblBox.height + 3,
                }}
                onMouseDown={(e) => e.preventDefault()}
              >
                <span className="wp-fb-lbl">Table</span>
                <button type="button" className="btn" title="Add Row Below" onClick={() => tableAction('addRow')}>+Row</button>
                <button type="button" className="btn" title="Delete Active Row" onClick={() => tableAction('delRow')}>-Row</button>
                <button type="button" className="btn" title="Add Column Right" onClick={() => tableAction('addCol')}>+Col</button>
                <button type="button" className="btn" title="Delete Active Column" onClick={() => tableAction('delCol')}>-Col</button>
                <span className="wp-float-sep" />
                <button type="button" className="btn" title="Toggle Header Row" onClick={() => tableAction('toggleHeader')}>Hdr</button>
                <button type="button" className="btn" title="Toggle Table Borders" onClick={() => tableAction('toggleBorders')}>Bdr</button>
                <button type="button" className="btn" title="Delete Table" onClick={() => tableAction('delTable')}>Del</button>
              </div>
            </>
          )}
          {imgBox && (
            <>
              <div
                className="wp-img-handle"
                style={{ left: imgBox.left, top: imgBox.top, width: imgBox.width, height: imgBox.height }}
              >
                <div className="wp-img-grip ml" title="Drag left edge to resize width" onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => startImgResize('ml', e)} />
                <div className="wp-img-grip mr" title="Drag right edge to resize width" onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => startImgResize('mr', e)} />
                <div className="wp-img-grip bm" title="Drag bottom edge to resize height (keeps aspect ratio)" onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => startImgResize('bm', e)} />
                <div className="wp-img-grip bl" title="Drag bottom-left corner to resize (keeps aspect ratio)" onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => startImgResize('bl', e)} />
                <div className="wp-img-grip br" title="Drag bottom-right corner to resize (keeps aspect ratio)" onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => startImgResize('br', e)} />
                {imgDragDim && <div className="wp-img-size-tip">{imgDragDim.w} × {imgDragDim.h} px</div>}
              </div>
              <div
                className="wp-float-bar"
                style={{
                  left: Math.max(4, Math.min(imgBox.left, Math.max(4, (imgBox.wrapWidth || 640) - 270))),
                  top: imgBox.top >= 26 ? imgBox.top - 25 : imgBox.top + imgBox.height + 5,
                }}
                onMouseDown={(e) => e.preventDefault()}
              >
                <button type="button" className={'btn' + (imgBox.widthPct === 25 ? ' pressed' : '')} title="Resize to 25%" onClick={() => setImgWidthPct(25)}>25%</button>
                <button type="button" className={'btn' + (imgBox.widthPct === 50 ? ' pressed' : '')} title="Resize to 50%" onClick={() => setImgWidthPct(50)}>50%</button>
                <button type="button" className={'btn' + (imgBox.widthPct === 100 ? ' pressed' : '')} title="Reset to 100%" onClick={() => setImgWidthPct(100)}>100%</button>
                <span className="wp-float-sep" />
                <button type="button" className={'btn' + (imgBox.align === 'left' ? ' pressed' : '')} title="Align Left" onClick={() => alignSelectedImg('left')}>L</button>
                <button type="button" className={'btn' + (imgBox.align === 'center' ? ' pressed' : '')} title="Align Center" onClick={() => alignSelectedImg('center')}>C</button>
                <button type="button" className={'btn' + (imgBox.align === 'right' ? ' pressed' : '')} title="Align Right" onClick={() => alignSelectedImg('right')}>R</button>
                <span className="wp-float-sep" />
                <button type="button" className="btn" title="Send Image to WinBox Paint" onClick={sendToPaint}>Paint</button>
                <button type="button" className="btn" title="Remove Image" onClick={deleteSelectedImg}>Del</button>
              </div>
            </>
          )}
        </div>
      </div>
      <StatusBar>
        {isW95 ? (
          <>
            <span>
              <span className="wp-stat-views">
                <button
                  type="button"
                  className={'wp-stat-vbtn ' + (word95View === 'normal' ? 'on' : '')}
                  title="Normal View"
                  onClick={() => setWord95View('normal')}
                >
                  <svg viewBox="0 0 12 12" aria-hidden="true">
                    <rect x="1" y="2" width="10" height="1" fill="#000" />
                    <rect x="1" y="5" width="8" height="1" fill="#000" />
                    <rect x="1" y="8" width="10" height="1" fill="#000" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={'wp-stat-vbtn ' + (word95View === 'page' ? 'on' : '')}
                  title="Page Layout View"
                  onClick={() => setWord95View('page')}
                >
                  <svg viewBox="0 0 12 12" aria-hidden="true">
                    <rect x="2" y="1" width="8" height="10" fill="#fff" stroke="#000" strokeWidth="1" />
                    <rect x="4" y="3" width="4" height="1" fill="#000080" />
                    <rect x="4" y="5" width="4" height="1" fill="#808080" />
                    <rect x="4" y="7" width="3" height="1" fill="#808080" />
                  </svg>
                </button>
              </span>
              {voice.listening ? `🎙️ [${voice.activeLang === 'en-GB' ? 'GB' : 'GR'}] ${voice.interim || 'Listening...'}` : `Page 1  Sec 1  Ln ${cursorPos.ln}  Col ${cursorPos.col}  |  ${sourceLabel}${dirty ? ' *' : ''}`}
            </span>
            <span>L:{rulerLeft} R:{rulerRight}</span>
            <span>Format: {format.toUpperCase()}</span>
            <span>{wordCount} words</span>
          </>
        ) : (
          <>
            <span>{voice.listening ? `🎙️ [${voice.activeLang === 'en-GB' ? 'GB' : 'GR'}] ${voice.interim || 'Listening...'}` : `${sourceLabel}${dirty ? ' *' : ''}`}</span>
            <span>L:{rulerLeft} R:{rulerRight}</span>
            <span>Format: {format.toUpperCase()}</span>
            <span>{wordCount} words</span>
          </>
        )}
      </StatusBar>
      <Suspense fallback={null}>
        {spellDlgSession && (
          <SpellCheckDialog
            key={spellDlgSession.key}
            scopeMode={spellDlgSession.scopeMode}
            getScopeText={spellDlgSession.getScopeText}
            onHighlightSpan={spellDlgSession.onHighlightSpan}
            onReplaceSpan={spellDlgSession.onReplaceSpan}
            onDictChange={() => scheduleLiveSpellCheck(60, 800)}
            onClose={() => {
              setSpellDlgSession(null);
              paintActiveSpellHighlight(null);
              restoreSelection();
              scheduleLiveSpellCheck(60, 800);
            }}
          />
        )}
        {showBrowserSpellPop && (
          <SpellBrowserDialog
            enabled={browserSpellOn}
            onToggle={(nextOn) => {
              browserSpellUserOffRef.current = !nextOn;
              setBrowserSpellOn(nextOn);
            }}
            lang={browserSpellLang}
            onLangChange={(nextLang) => {
              setBrowserSpellLang(nextLang);
              try { localStorage.setItem('win95.wordpad.browserSpellLang.v1', nextLang); } catch { /* ignore */ }
            }}
            onFocusDoc={focusDocCleanly}
            onOpenSpellV2={() => {
              setShowBrowserSpellPop(false);
              setBrowserSpellOn(false);
              openSpellCheck();
            }}
            onClose={() => setShowBrowserSpellPop(false)}
          />
        )}
      </Suspense>
    </div>
  );
}
