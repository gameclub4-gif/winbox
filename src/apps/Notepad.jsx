import { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import { useOS } from '../os/OS.jsx';
import { MenuBar, StatusBar } from '../os/widgets.jsx';
import * as fs from '../os/fs.js';
import { pickLocalFiles, saveLocalFile } from '../os/localFiles.js';
import {
  MAX_FALLBACK_HL_CHARS,
  MAX_FAST_HL_CHARS,
  looksLikeHtml,
  scanHtmlTokenRanges,
  tokenizeHtml,
} from '../utils/htmlHighlight.js';
import * as SmartTransfer from '../os/smartTransfer.js';
import { receiveConflictDialog, openTransferHistoryDialog } from '../os/smartTransferUI.jsx';
import { useVoiceDictation, VOICE_LANGUAGES, formatDictatedChunk } from '../utils/voiceDictation.js';

const TEXT_TYPES = [{
  description: 'Text & Web Documents',
  accept: {
    'text/plain': ['.txt', '.md', '.log', '.ini', '.cfg', '.bat', '.csv', '.json', '.js', '.css', '.xml'],
    'text/html': ['.html', '.htm'],
  },
}];

const SUPPORTS_CSS_HL = typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight !== 'undefined';
const MAX_HL_CHARS = SUPPORTS_CSS_HL ? MAX_FAST_HL_CHARS : MAX_FALLBACK_HL_CHARS;
const WINDOW_HL_THRESHOLD = 40000;
const HL_TYPES = ['comment', 'doctype', 'bracket', 'tag', 'attr', 'str', 'entity'];

const _npHighlightRegistry = new Map();
function syncGlobalNpHighlights() {
  if (!SUPPORTS_CSS_HL) return;
  for (const t of HL_TYPES) {
    const merged = [];
    for (const entry of _npHighlightRegistry.values()) {
      const list = entry[t];
      if (list?.length) merged.push(...list);
    }
    const key = 'np-tk-' + t;
    if (merged.length) CSS.highlights.set(key, new Highlight(...merged));
    else CSS.highlights.delete(key);
  }
}

const normalizeNL = (s) => (!s || !s.includes('\r') ? (s || '') : s.replace(/\r\n?/g, '\n'));
const toCRLF = (s) => (!s || !s.includes('\n') ? (s || '') : s.replace(/\n/g, '\r\n'));

function fmtDocSize(chars) {
  if (chars < 1024) return `${chars} B`;
  if (chars < 1048576) return `${(chars / 1024).toFixed(1)} KB`;
  return `${(chars / 1048576).toFixed(2)} MB`;
}

function computeLineCol(val, offset) {
  const safeOff = Math.max(0, Math.min(offset, val.length));
  let ln = 1;
  let lastNl = -1;
  let p = -1;
  while ((p = val.indexOf('\n', p + 1)) !== -1 && p < safeOff) {
    ln++;
    lastNl = p;
  }
  return { ln, col: safeOff - lastNl };
}

function offsetOfLine(val, targetLine) {
  const lnGoal = Math.max(1, targetLine | 0);
  if (lnGoal === 1 || !val) return 0;
  let ln = 1;
  let p = -1;
  while (ln < lnGoal && (p = val.indexOf('\n', p + 1)) !== -1) {
    ln++;
    if (ln === lnGoal) return p + 1;
  }
  return val.length;
}

function getSingleTextNode(root) {
  if (!root || !root.firstChild || root.firstChild.nodeType !== 3) return null;
  if (root.childNodes.length === 1) return root.firstChild;
  if (root.childNodes.length === 2 && root.lastChild?.dataset?.eof === '1') return root.firstChild;
  return null;
}

function syncCodeDom(root, value) {
  if (!root) return null;
  const needEof = !value || value.endsWith('\n');
  let tn = getSingleTextNode(root);
  if (!tn) {
    root.textContent = '';
    tn = document.createTextNode(value);
    root.appendChild(tn);
  } else if (tn.nodeValue !== value) {
    tn.nodeValue = value;
  }
  const hasEof = root.childNodes.length === 2 && root.lastChild?.dataset?.eof === '1';
  if (needEof && !hasEof) {
    const br = document.createElement('br');
    br.dataset.eof = '1';
    root.appendChild(br);
  } else if (!needEof && hasEof) {
    root.lastChild.remove();
  }
  return tn;
}

function readPreText(root) {
  if (!root) return '';
  const tn = getSingleTextNode(root);
  if (tn) return normalizeNL(tn.nodeValue || '');

  let out = '';
  const walk = (node) => {
    if (node.nodeType === 3) {
      out += node.nodeValue || '';
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.dataset?.eof) return;
    const tag = node.tagName;
    if (tag === 'BR') {
      out += '\n';
      return;
    }
    const isBlock = (tag === 'DIV' || tag === 'P') && node !== root && out.length > 0 && !out.endsWith('\n');
    if (isBlock) out += '\n';
    for (const ch of node.childNodes) walk(ch);
  };
  walk(root);
  return normalizeNL(out);
}

function getPreOffsets(root) {
  const sel = window.getSelection();
  if (!root || !sel || sel.rangeCount === 0) return null;
  const rng = sel.getRangeAt(0);
  if (!root.contains(rng.startContainer) || !root.contains(rng.endContainer)) return null;

  const tn = getSingleTextNode(root);
  if (tn) {
    const resolveFast = (c, off) => {
      if (c === tn) return Math.min(off, tn.length);
      if (c === root) return off <= 0 ? 0 : tn.length;
      return tn.length;
    };
    const a = resolveFast(rng.startContainer, rng.startOffset);
    const b = resolveFast(rng.endContainer, rng.endOffset);
    return { start: Math.min(a, b), end: Math.max(a, b) };
  }

  const offsetOf = (targetContainer, targetOffset) => {
    let total = 0;
    let found = false;
    const walk = (node) => {
      if (found) return;
      if (node.nodeType === 1 && node.dataset?.eof) return;
      if (node === targetContainer) {
        if (node.nodeType === 3) {
          total += targetOffset;
          found = true;
          return;
        }
        const limit = Math.min(targetOffset, node.childNodes.length);
        for (let i = 0; i < limit; i++) {
          const ch = node.childNodes[i];
          if (ch.nodeType === 1 && ch.dataset?.eof) continue;
          if (ch.nodeType === 3) total += ch.nodeValue.length;
          else if (ch.tagName === 'BR') total += 1;
          else total += readPreText(ch).length;
        }
        found = true;
        return;
      }
      if (node.nodeType === 3) {
        total += node.nodeValue.length;
        return;
      }
      if (node.nodeType === 1) {
        if (node.tagName === 'BR') {
          total += 1;
          return;
        }
        for (const ch of node.childNodes) {
          walk(ch);
          if (found) return;
        }
      }
    };
    walk(root);
    return total;
  };

  const a = offsetOf(rng.startContainer, rng.startOffset);
  const b = offsetOf(rng.endContainer, rng.endOffset);
  return { start: Math.min(a, b), end: Math.max(a, b) };
}

function setPreOffsets(root, start, end = start, scrollIntoView = false) {
  if (!root) return;
  const sel = window.getSelection();
  if (!sel) return;

  const rng = document.createRange();
  const tn = getSingleTextNode(root);
  if (tn) {
    const len = tn.length;
    const s = Math.max(0, Math.min(start, len));
    const e = Math.max(s, Math.min(end, len));
    rng.setStart(tn, s);
    rng.setEnd(tn, e);
  } else {
    const findPoint = (target) => {
      let rem = Math.max(0, target);
      let lastText = null;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.parentElement?.closest?.('[data-eof]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      });
      let n;
      while ((n = walker.nextNode())) {
        lastText = n;
        const len = n.nodeValue.length;
        if (rem <= len) return { node: n, offset: rem };
        rem -= len;
      }
      if (lastText) return { node: lastText, offset: lastText.nodeValue.length };
      return { node: root, offset: 0 };
    };
    const p1 = findPoint(start);
    const p2 = end === start ? p1 : findPoint(end);
    rng.setStart(p1.node, p1.offset);
    rng.setEnd(p2.node, p2.offset);
  }

  sel.removeAllRanges();
  sel.addRange(rng);

  if (scrollIntoView) {
    try {
      const rr = rng.getBoundingClientRect();
      const er = root.getBoundingClientRect();
      if (rr.height > 0 && (rr.top < er.top + 8 || rr.bottom > er.bottom - 8)) {
        root.scrollTop += (rr.top - er.top) - er.height * 0.35;
      }
    } catch { /* ignore */ }
  }
}

function pointOffsetInPre(root, tn, x, y, textLen) {
  if (!root || !tn) return null;
  let node = null;
  let offset = 0;
  if (typeof document.caretRangeFromPoint === 'function') {
    const r = document.caretRangeFromPoint(x, y);
    if (r) {
      node = r.startContainer;
      offset = r.startOffset;
    }
  } else if (typeof document.caretPositionFromPoint === 'function') {
    const p = document.caretPositionFromPoint(x, y);
    if (p) {
      node = p.offsetNode;
      offset = p.offset;
    }
  }
  if (!node || !root.contains(node)) return null;
  if (node === tn) return Math.max(0, Math.min(offset, textLen));
  if (node === root) return offset <= 0 ? 0 : textLen;
  return null;
}

export default function Notepad({ win, props, active }) {
  const os = useOS();
  const [text, setText] = useState('');
  const [fileId, setFileId] = useState(props.fileId || null);
  const [localFile, setLocalFile] = useState(null); // { name, handle }
  const [dirty, setDirty] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [hlMode, setHlMode] = useState('auto'); // 'auto' | 'on' | 'off'
  const [pos, setPos] = useState({ ln: 1, col: 1 });
  const ta = useRef(null);
  const codeRef = useRef(null);
  const domSyncTextRef = useRef(null);
  const pendingSel = useRef(null);
  const pendingScrollRef = useRef(false);
  const savedSel = useRef({ start: 0, end: 0 });
  const composingRef = useRef(false);
  const undoStack = useRef([]);
  const redoStack = useRef([]);
  const lastUndoMetaRef = useRef({ time: 0, offset: 0 });
  const hlRafRef = useRef(0);
  const posRafRef = useRef(0);
  const prevHtmlActiveRef = useRef(false);
  const st = useRef({});
  st.current = { text, fileId, localFile, dirty, hlMode, wrap };
  const draftReadyRef = useRef(false);
  const persistTimerRef = useRef(0);
  const lastFind = useRef('');

  const flushLastDoc = useCallback(() => {
    if (!draftReadyRef.current) return;
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = 0;
    }
    const s = st.current;
    const key = 'win95.notepad.lastDoc.v1';
    if (!s.text && !s.fileId && !s.localFile) {
      try { localStorage.removeItem(key); } catch { /* ignore */ }
      return;
    }
    const payload = {
      text: s.text.length <= 1800000 ? s.text : null,
      fileId: s.fileId || null,
      localName: s.localFile?.name || null,
      hlMode: s.hlMode || 'auto',
      wrap: typeof s.wrap === 'boolean' ? s.wrap : true,
      dirty: Boolean(s.dirty),
      updatedAt: Date.now(),
    };
    if (payload.text === null && !payload.fileId) return;
    try {
      localStorage.setItem(key, JSON.stringify(payload));
    } catch {
      if (payload.fileId) {
        try {
          localStorage.setItem(key, JSON.stringify({ ...payload, text: null }));
        } catch { /* ignore quota errors */ }
      }
    }
  }, []);

  const activeName = fileId ? fs.get(fileId)?.name || 'Untitled' : localFile ? localFile.name : 'Untitled';
  const htmlActive = text.length <= MAX_HL_CHARS && (hlMode === 'on' || (hlMode === 'auto' && looksLikeHtml(activeName, text)));
  const useFastDomHl = htmlActive && SUPPORTS_CSS_HL;
  const fallbackTokens = useMemo(
    () => (htmlActive && !SUPPORTS_CSS_HL ? tokenizeHtml(text) : null),
    [htmlActive, text],
  );
  const hasText = useMemo(() => /\S/.test(text), [text]);
  const insertDictatedRef = useRef(null);

  const maxUndoDepth = text.length > 1000000 ? 12 : text.length > 200000 ? 25 : 60;

  const paintVisibleHighlights = useCallback(() => {
    if (!SUPPORTS_CSS_HL) return;
    const el = codeRef.current;
    if (!useFastDomHl || !el) {
      if (_npHighlightRegistry.delete(win.id)) syncGlobalNpHighlights();
      return;
    }
    const tn = getSingleTextNode(el);
    const src = tn?.nodeValue || '';
    const len = src.length;
    if (!tn || !len) {
      if (_npHighlightRegistry.delete(win.id)) syncGlobalNpHighlights();
      return;
    }

    let winStart = 0;
    let winEnd = len;
    if (len > WINDOW_HL_THRESHOLD) {
      const rect = el.getBoundingClientRect();
      let topOff = null;
      let botOff = null;
      if (rect.width > 10 && rect.height > 10) {
        topOff = pointOffsetInPre(el, tn, rect.left + 10, rect.top + 8, len);
        botOff = pointOffsetInPre(el, tn, rect.right - 20, rect.bottom - 8, len);
      }
      if (topOff != null && botOff != null) {
        const lo = Math.min(topOff, botOff);
        const hi = Math.max(topOff, botOff);
        winStart = Math.max(0, lo - 10000);
        winEnd = Math.min(len, hi + 10000);
      } else {
        const sh = Math.max(1, el.scrollHeight);
        const topFrac = Math.max(0, Math.min(1, el.scrollTop / sh));
        const botFrac = Math.max(topFrac, Math.min(1, (el.scrollTop + el.clientHeight) / sh));
        winStart = Math.max(0, Math.floor(topFrac * len) - 18000);
        winEnd = Math.min(len, Math.ceil(botFrac * len) + 18000);
      }
    }

    const buckets = {
      comment: [],
      doctype: [],
      bracket: [],
      tag: [],
      attr: [],
      str: [],
      entity: [],
    };
    let count = 0;
    scanHtmlTokenRanges(src, winStart, winEnd, (type, s, e) => {
      if (type === 'plain' || count >= 14000) return;
      const arr = buckets[type];
      if (!arr || e <= s || s < 0 || e > len) return;
      try {
        const r = document.createRange();
        r.setStart(tn, s);
        r.setEnd(tn, e);
        arr.push(r);
        count++;
      } catch { /* ignore */ }
    });

    _npHighlightRegistry.set(win.id, buckets);
    syncGlobalNpHighlights();
  }, [useFastDomHl, win.id]);

  const scheduleHighlights = useCallback(() => {
    if (!SUPPORTS_CSS_HL) return;
    if (hlRafRef.current) cancelAnimationFrame(hlRafRef.current);
    hlRafRef.current = requestAnimationFrame(() => {
      hlRafRef.current = 0;
      paintVisibleHighlights();
    });
  }, [paintVisibleHighlights]);

  useEffect(() => {
    return () => {
      if (hlRafRef.current) cancelAnimationFrame(hlRafRef.current);
      if (posRafRef.current) cancelAnimationFrame(posRafRef.current);
      if (_npHighlightRegistry.delete(win.id)) syncGlobalNpHighlights();
    };
  }, [win.id]);

  useEffect(() => {
    if (!useFastDomHl) {
      domSyncTextRef.current = null;
      if (_npHighlightRegistry.delete(win.id)) syncGlobalNpHighlights();
      return;
    }
    const el = codeRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => scheduleHighlights());
    ro.observe(el);
    return () => ro.disconnect();
  }, [useFastDomHl, scheduleHighlights, win.id]);

  const voice = useVoiceDictation({
    onResult: (raw) => insertDictatedRef.current?.(raw),
    onError: (msg) => os.msg({ icon: 'warning', title: 'WinBox Notes Voice Dictation', text: msg }),
    getContextText: () => {
      const cur = st.current.text || '';
      const o = savedSel.current || { start: cur.length };
      return cur.slice(Math.max(0, o.start - 120), o.start);
    },
  });

  const fname = () => {
    const s = st.current;
    if (s.fileId) return fs.get(s.fileId)?.name || 'Untitled';
    if (s.localFile) return s.localFile.name;
    return 'Untitled';
  };

  const getActiveOffsets = () => {
    if (htmlActive && codeRef.current) {
      const o = getPreOffsets(codeRef.current);
      if (o) {
        savedSel.current = o;
        return o;
      }
      const len = st.current.text.length;
      return {
        start: Math.min(savedSel.current.start, len),
        end: Math.min(savedSel.current.end, len),
      };
    }
    if (ta.current) {
      const o = { start: ta.current.selectionStart || 0, end: ta.current.selectionEnd || 0 };
      savedSel.current = o;
      return o;
    }
    return savedSel.current;
  };

  const updatePosFromOffset = useCallback((val, offset) => {
    if (posRafRef.current) cancelAnimationFrame(posRafRef.current);
    if (val.length > 350000) {
      posRafRef.current = requestAnimationFrame(() => {
        posRafRef.current = 0;
        setPos(computeLineCol(st.current.text, offset));
      });
    } else {
      setPos(computeLineCol(val, offset));
    }
  }, []);

  const upd = () => {
    const o = getActiveOffsets();
    updatePosFromOffset(st.current.text, o.start);
  };

  const focusAndSelect = (start, end = start, scrollToSelection = true) => {
    savedSel.current = { start, end };
    pendingSel.current = { start, end };
    pendingScrollRef.current = scrollToSelection;
    if (htmlActive && codeRef.current) {
      codeRef.current.focus();
      setPreOffsets(codeRef.current, start, end, scrollToSelection);
      if (useFastDomHl) scheduleHighlights();
    } else if (ta.current) {
      const el = ta.current;
      if (scrollToSelection && el.value.length > 2000 && el.scrollHeight > el.clientHeight) {
        const approxRatio = start / Math.max(1, el.value.length);
        el.scrollTop = Math.max(0, Math.floor(approxRatio * el.scrollHeight - el.clientHeight * 0.35));
      }
      el.focus();
      el.setSelectionRange(start, end);
      if (scrollToSelection) {
        el.blur();
        el.focus();
      }
    }
    updatePosFromOffset(st.current.text, start);
  };

  useLayoutEffect(() => {
    if (useFastDomHl && codeRef.current) {
      const el = codeRef.current;
      const switchedMode = !prevHtmlActiveRef.current;
      if (domSyncTextRef.current !== text || switchedMode) {
        syncCodeDom(el, text);
        domSyncTextRef.current = text;
        if (pendingSel.current || document.activeElement === el || switchedMode) {
          const selToApply = pendingSel.current || savedSel.current;
          pendingSel.current = null;
          const doScroll = pendingScrollRef.current;
          pendingScrollRef.current = false;
          const maxLen = text.length;
          if (switchedMode) el.focus();
          setPreOffsets(el, Math.min(selToApply.start, maxLen), Math.min(selToApply.end, maxLen), doScroll);
        }
      }
      paintVisibleHighlights();
    } else if (htmlActive && !SUPPORTS_CSS_HL && codeRef.current && pendingSel.current) {
      const { start, end } = pendingSel.current;
      pendingSel.current = null;
      const doScroll = pendingScrollRef.current;
      pendingScrollRef.current = false;
      const maxLen = text.length;
      setPreOffsets(codeRef.current, Math.min(start, maxLen), Math.min(end, maxLen), doScroll);
    } else if (!htmlActive && prevHtmlActiveRef.current && ta.current) {
      const { start, end } = savedSel.current;
      const maxLen = text.length;
      ta.current.focus();
      ta.current.setSelectionRange(Math.min(start, maxLen), Math.min(end, maxLen));
    }
    prevHtmlActiveRef.current = htmlActive;
  }, [text, htmlActive, useFastDomHl, wrap, paintVisibleHighlights]);

  const pushUndoSnapshot = (prevText, start, end) => {
    const stack = undoStack.current;
    if (stack.length && stack[stack.length - 1].text === prevText) return;
    stack.push({ text: prevText, start, end });
    while (stack.length > maxUndoDepth) stack.shift();
  };

  const applyTextEdit = (nextText, nextStart, nextEnd = nextStart, markDirty = true) => {
    const prevSel = getActiveOffsets();
    pushUndoSnapshot(st.current.text, prevSel.start, prevSel.end);
    redoStack.current = [];
    lastUndoMetaRef.current = { time: 0, offset: nextStart };
    savedSel.current = { start: nextStart, end: nextEnd };
    pendingSel.current = { start: nextStart, end: nextEnd };
    pendingScrollRef.current = false;
    setText(nextText);
    if (markDirty) setDirty(true);
    updatePosFromOffset(nextText, nextStart);
    if (!htmlActive) {
      requestAnimationFrame(() => {
        if (ta.current) {
          ta.current.focus();
          ta.current.setSelectionRange(nextStart, nextEnd);
        }
      });
    }
  };

  const resetHistory = () => {
    undoStack.current = [];
    redoStack.current = [];
    lastUndoMetaRef.current = { time: 0, offset: 0 };
    savedSel.current = { start: 0, end: 0 };
    pendingSel.current = { start: 0, end: 0 };
  };

  useEffect(() => {
    if (props.transferId) {
      draftReadyRef.current = true;
      SmartTransfer.getTransfer(props.transferId).then((t) => {
        if (t) receiveTransferRef.current?.(t, props.transferAction || 'open');
      });
      return;
    }
    if (props.fileId) {
      draftReadyRef.current = true;
      const n = fs.get(props.fileId);
      if (n) {
        fs.readText(n).then((t) => {
          resetHistory();
          setText(normalizeNL(t));
        });
      }
      return;
    }

    try {
      const raw = localStorage.getItem('win95.notepad.lastDoc.v1');
      if (raw) {
        const saved = JSON.parse(raw);
        const hasNode = Boolean(saved?.fileId && fs.get(saved.fileId));
        if (saved && (typeof saved.text === 'string' || hasNode || saved.localName)) {
          if (saved.hlMode === 'auto' || saved.hlMode === 'on' || saved.hlMode === 'off') setHlMode(saved.hlMode);
          if (typeof saved.wrap === 'boolean') setWrap(saved.wrap);
          if (typeof saved.text === 'string') {
            resetHistory();
            setText(saved.text);
            const nextFileId = hasNode ? saved.fileId : null;
            const nextLocal = !hasNode && saved.localName ? { name: saved.localName, handle: null } : null;
            const nextDirty = Boolean(saved.dirty);
            setFileId(nextFileId);
            setLocalFile(nextLocal);
            setDirty(nextDirty);
            st.current = { ...st.current, text: saved.text, fileId: nextFileId, localFile: nextLocal, dirty: nextDirty };
          } else if (hasNode) {
            const n = fs.get(saved.fileId);
            if (n) {
              setFileId(n.id);
              setLocalFile(null);
              fs.readText(n).then((t) => {
                resetHistory();
                setText(normalizeNL(t));
              });
            }
          }
        }
      }
    } catch { /* ignore corrupted storage */ }
    draftReadyRef.current = true;
  }, [win.nonce]); // eslint-disable-line

  useEffect(() => {
    if (!draftReadyRef.current) return;
    if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
    persistTimerRef.current = setTimeout(() => {
      persistTimerRef.current = 0;
      flushLastDoc();
    }, 350);
    return () => {
      if (persistTimerRef.current) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = 0;
      }
    };
  }, [text, fileId, localFile, dirty, hlMode, wrap, flushLastDoc]);

  useEffect(() => {
    const onUnload = () => flushLastDoc();
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      flushLastDoc();
    };
  }, [flushLastDoc]);

  useEffect(() => {
    if (active) SmartTransfer.touchApp('notepad', win.id);
  }, [active, win.id]);

  useEffect(() => {
    os.setTitle(win.id, `${activeName}${dirty ? '*' : ''} - WinBox Notes`);
  }, [activeName, dirty, win.id, os]);

  const saveToC = async (as = false) => {
    const s = st.current;
    let id = s.fileId;
    const data = toCRLF(s.text);
    try {
      const defName = id && fs.get(id) ? fs.get(id).name : s.localFile?.name || (htmlActive ? 'Untitled.html' : 'Untitled.txt');
      if (!id || as || !fs.get(id)) {
        const r = await os.fileDialog({
          mode: 'save',
          exts: ['txt', 'html', 'htm', 'md', 'css', 'js', 'json', 'xml', 'log'],
          name: defName,
          title: 'Save As (Drive C:)',
        });
        if (!r) return false;
        const mime = /\.html?$/i.test(r.name) ? 'text/html' : 'text/plain';
        if (r.existing) { fs.write(r.existing.id, data, mime); id = r.existing.id; }
        else id = fs.create({ name: r.name, parent: r.parent, data, mime }).id;
      } else {
        const mime = /\.html?$/i.test(fs.get(id).name) ? 'text/html' : 'text/plain';
        fs.write(id, data, mime);
      }
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Notes', text: e.message });
      return false;
    }
    setFileId(id); setLocalFile(null); setDirty(false);
    st.current.dirty = false; st.current.fileId = id; st.current.localFile = null;
    return true;
  };

  const saveToLocalPC = async (forceDialog = false) => {
    const s = st.current;
    const data = toCRLF(s.text);
    const suggested = s.localFile?.name || (s.fileId ? fs.get(s.fileId)?.name : null) || (htmlActive ? 'Untitled.html' : 'Untitled.txt');
    const mime = /\.html?$/i.test(suggested) ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8';
    try {
      const res = await saveLocalFile({
        data,
        name: suggested,
        mime,
        handle: forceDialog ? null : s.localFile?.handle,
        types: TEXT_TYPES,
        forceDialog,
      });
      if (!res) return false;
      const nextLocal = { name: res.name, handle: res.handle || s.localFile?.handle || null };
      setLocalFile(nextLocal);
      setDirty(false);
      st.current.dirty = false;
      st.current.localFile = nextLocal;
      return true;
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Notes', text: 'Could not save to computer: ' + e.message });
      return false;
    }
  };

  const save = async (as = false) => {
    const s = st.current;
    if (s.localFile && !s.fileId) return saveToLocalPC(as);
    return saveToC(as);
  };

  const confirmDiscard = async () => {
    if (!st.current.dirty) return true;
    const r = await os.msg({
      title: 'WinBox Notes',
      icon: 'question',
      text: `The text in the ${fname()} file has changed.\n\nDo you want to save the changes?`,
      buttons: ['Yes', 'No', 'Cancel'],
    });
    if (r === 'Cancel') return false;
    if (r === 'Yes') return save(false);
    return true;
  };
  useEffect(() => { os.setGuard(win.id, confirmDiscard); return () => os.setGuard(win.id, null); }, []); // eslint-disable-line

  const newDoc = async () => {
    if (await confirmDiscard()) {
      resetHistory();
      setText(''); setFileId(null); setLocalFile(null); setDirty(false); setPos({ ln: 1, col: 1 });
      st.current = { ...st.current, text: '', fileId: null, localFile: null, dirty: false };
      try { localStorage.removeItem('win95.notepad.lastDoc.v1'); } catch { /* ignore */ }
    }
  };

  const openFromC = async () => {
    if (!(await confirmDiscard())) return;
    const n = await os.fileDialog({ mode: 'open', title: 'Open from Drive C:' });
    if (n) {
      resetHistory();
      setText(normalizeNL(await fs.readText(n)));
      setFileId(n.id);
      setLocalFile(null);
      setDirty(false);
      setPos({ ln: 1, col: 1 });
    }
  };

  const loadLocalPicked = async (picked) => {
    if (!picked) return;
    try {
      const content = normalizeNL(await picked.file.text());
      resetHistory();
      setText(content);
      setFileId(null);
      setLocalFile({ name: picked.name, handle: picked.handle || null });
      setDirty(false);
      setPos({ ln: 1, col: 1 });
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Notes', text: 'Cannot read file: ' + e.message });
    }
  };

  const openFromPC = async () => {
    if (!(await confirmDiscard())) return;
    const picked = await pickLocalFiles({
      accept: '.txt,.md,.log,.ini,.cfg,.bat,.json,.js,.ts,.tsx,.jsx,.css,.html,.htm,.xhtml,.xml,.svg,.csv,.inf',
      types: TEXT_TYPES,
    });
    await loadLocalPicked(picked);
  };

  const onDropFile = async (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    e.preventDefault();
    if (!(await confirmDiscard())) return;
    await loadLocalPicked({ file: f, name: f.name, handle: null });
  };

  const previewInBrowser = () => {
    const blob = new Blob([text], { type: 'text/html;charset=utf-8' });
    os.open('browser', { localBlob: blob, localName: activeName.endsWith('.html') || activeName.endsWith('.htm') ? activeName : 'Preview.html' });
  };

  const doUndo = () => {
    const snap = undoStack.current.pop();
    if (!snap) return;
    const curSel = getActiveOffsets();
    redoStack.current.push({ text: st.current.text, start: curSel.start, end: curSel.end });
    if (redoStack.current.length > maxUndoDepth) redoStack.current.shift();
    lastUndoMetaRef.current = { time: 0, offset: snap.start };
    savedSel.current = { start: snap.start, end: snap.end };
    pendingSel.current = { start: snap.start, end: snap.end };
    pendingScrollRef.current = true;
    setText(snap.text);
    setDirty(true);
    updatePosFromOffset(snap.text, snap.start);
    if (!htmlActive) {
      requestAnimationFrame(() => {
        if (ta.current) {
          ta.current.focus();
          ta.current.setSelectionRange(snap.start, snap.end);
        }
      });
    }
  };

  const doRedo = () => {
    const snap = redoStack.current.pop();
    if (!snap) return;
    const curSel = getActiveOffsets();
    pushUndoSnapshot(st.current.text, curSel.start, curSel.end);
    lastUndoMetaRef.current = { time: 0, offset: snap.start };
    savedSel.current = { start: snap.start, end: snap.end };
    pendingSel.current = { start: snap.start, end: snap.end };
    pendingScrollRef.current = true;
    setText(snap.text);
    setDirty(true);
    updatePosFromOffset(snap.text, snap.start);
    if (!htmlActive) {
      requestAnimationFrame(() => {
        if (ta.current) {
          ta.current.focus();
          ta.current.setSelectionRange(snap.start, snap.end);
        }
      });
    }
  };

  const insert = (str, rangeOverride = null) => {
    const o = rangeOverride || getActiveOffsets();
    const cur = st.current.text;
    const next = cur.slice(0, o.start) + str + cur.slice(o.end);
    const caret = o.start + str.length;
    applyTextEdit(next, caret, caret);
  };

  insertDictatedRef.current = (rawTranscript) => {
    const o = getActiveOffsets();
    const cur = st.current.text || '';
    const charBefore = o.start > 0 ? cur[o.start - 1] : '';
    const chunk = formatDictatedChunk(rawTranscript, charBefore);
    if (chunk) insert(chunk, o);
  };

  const cutSelection = async (rangeOverride = null) => {
    const o = rangeOverride || getActiveOffsets();
    if (o.end <= o.start) return;
    const slice = st.current.text.slice(o.start, o.end);
    try { await navigator.clipboard.writeText(slice); } catch { /* ignore */ }
    insert('', o);
  };

  const copySelection = async (rangeOverride = null) => {
    const o = rangeOverride || getActiveOffsets();
    if (o.end <= o.start) return;
    const slice = st.current.text.slice(o.start, o.end);
    try { await navigator.clipboard.writeText(slice); } catch { /* ignore */ }
  };

  const deleteSelection = (rangeOverride = null) => {
    const o = rangeOverride || getActiveOffsets();
    if (o.end <= o.start) return;
    insert('', o);
  };

  const paste = async (rangeOverride = null) => {
    try {
      const clip = normalizeNL(await navigator.clipboard.readText());
      insert(clip, rangeOverride);
    } catch {
      os.msg({ icon: 'info', title: 'WinBox Notes', text: 'Clipboard access was blocked by the browser. Use Ctrl+V to paste.' });
    }
  };

  const selectAllEditor = () => {
    const len = st.current.text.length;
    focusAndSelect(0, len, false);
  };

  const find = async (again) => {
    let q = lastFind.current;
    if (!again || !q) { q = await os.prompt({ title: 'Find', label: 'Find what:', value: q }); if (!q) return; lastFind.current = q; }
    const o = getActiveOffsets();
    const val = st.current.text;
    const hay = val.toLowerCase();
    const needle = q.toLowerCase();
    let i = hay.indexOf(needle, o.end);
    if (i < 0 && o.end > 0) i = hay.indexOf(needle, 0);
    if (i < 0) { os.msg({ icon: 'info', title: 'WinBox Notes', text: `Cannot find "${q}"` }); return; }
    focusAndSelect(i, i + q.length, true);
  };

  const goToLine = async () => {
    const raw = await os.prompt({ title: 'Go To Line', label: 'Line number:', value: String(pos.ln) });
    if (!raw) return;
    const ln = parseInt(raw, 10);
    if (!Number.isFinite(ln) || ln < 1) {
      os.msg({ icon: 'info', title: 'WinBox Notes', text: 'Please enter a valid line number (1 or greater).' });
      return;
    }
    const off = offsetOfLine(st.current.text, ln);
    focusAndSelect(off, off, true);
  };

  const handleCodeInput = () => {
    const el = codeRef.current;
    if (composingRef.current || !el) return;
    const raw = readPreText(el);
    const prev = st.current.text;
    if (raw === prev) return;
    const offsets = getPreOffsets(el) || { start: raw.length, end: raw.length };
    const now = Date.now();
    const delta = Math.abs(raw.length - prev.length);
    const prevMeta = lastUndoMetaRef.current;
    const shouldPush =
      !undoStack.current.length ||
      now - prevMeta.time > 650 ||
      Math.abs(offsets.start - prevMeta.offset) > 3 ||
      delta > 2;
    if (shouldPush) {
      pushUndoSnapshot(prev, savedSel.current.start, savedSel.current.end);
    }
    lastUndoMetaRef.current = { time: now, offset: offsets.start };
    redoStack.current = [];
    savedSel.current = offsets;

    if (useFastDomHl) {
      // Keep the browser's single Text node untouched during typing (zero DOM rebuild),
      // only normalize if browser created extra DOM nodes or if EOF <br> state needs updating.
      const singleTn = getSingleTextNode(el);
      const needEof = !raw || raw.endsWith('\n');
      const hasEof = el.childNodes.length === 2 && el.lastChild?.dataset?.eof === '1';
      if (!singleTn || needEof !== hasEof) {
        syncCodeDom(el, raw);
        setPreOffsets(el, Math.min(offsets.start, raw.length), Math.min(offsets.end, raw.length), false);
      }
      domSyncTextRef.current = raw;
    } else {
      pendingSel.current = offsets;
    }

    st.current.text = raw;
    setText(raw);
    setDirty(true);
    updatePosFromOffset(raw, offsets.start);
  };

  const handleCodeKeyDown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      insert('\n');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      insert('\t');
    }
  };

  const handleCodePaste = (e) => {
    e.preventDefault();
    const clip = normalizeNL(e.clipboardData?.getData('text/plain') || '');
    if (clip) insert(clip);
  };

  const key = (e) => {
    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); save(false); }
    else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveToLocalPC(true); }
    else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); openFromPC(); }
    else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); openFromC(); }
    else if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newDoc(); }
    else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'z' && htmlActive) { e.preventDefault(); doUndo(); }
    else if (e.ctrlKey && e.key.toLowerCase() === 'y' && htmlActive) { e.preventDefault(); doRedo(); }
    else if (e.key === 'F5') { e.preventDefault(); insert(new Date().toLocaleString()); }
    else if (e.key === 'F3') { e.preventDefault(); find(true); }
    else if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); find(false); }
    else if (e.ctrlKey && e.key.toLowerCase() === 'g') { e.preventDefault(); goToLine(); }
    else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'v') { e.preventDefault(); voice.toggle(); }
  };

  const editorContextMenu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const o = { ...getActiveOffsets() };
    const hasSel = o.end > o.start;
    os.showMenu(e.clientX, e.clientY, [
      { label: '&Undo', disabled: htmlActive ? !undoStack.current.length : false, onClick: () => (htmlActive ? doUndo() : (ta.current?.focus(), document.execCommand('undo'))) },
      { sep: true },
      { label: 'Cu&t', disabled: !hasSel, onClick: () => cutSelection(o) },
      { label: '&Copy', disabled: !hasSel, onClick: () => copySelection(o) },
      { label: '&Paste', onClick: () => paste(o) },
      { label: '&Delete', disabled: !hasSel, onClick: () => deleteSelection(o) },
      { sep: true },
      { label: 'Select &All', disabled: !st.current.text.length, onClick: selectAllEditor },
      { label: '&Go To Line...', shortcut: 'Ctrl+G', onClick: goToLine },
      { sep: true },
      { label: 'Time/&Date', onClick: () => insert(new Date().toLocaleString(), o) },
      { label: '&Word Wrap', checked: wrap, onClick: () => setWrap((w) => !w) },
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
    ]);
  };

  // --- SmartTransfer Helpers ---
  const getSelectionOrFull = () => {
    const o = getActiveOffsets();
    const full = st.current.text || '';
    if (o.end > o.start) {
      return { text: full.slice(o.start, o.end), hasSelection: true };
    }
    return { text: full, hasSelection: false };
  };

  const receiveTransfer = useCallback(async (transfer, action = 'open') => {
    if (!transfer) return false;
    let incoming = normalizeNL(String(transfer.payload || ''));
    if (transfer.contentType === 'text/html' && !transfer.meta?.asSource) {
      incoming = SmartTransfer.extractTextFromHtml(incoming);
    }

    let mode = action;
    if (mode === 'open' && (st.current.text.length > 0 || st.current.dirty)) {
      const choice = await receiveConflictDialog(os, {
        targetApp: 'notepad',
        sourceName: SmartTransfer.APP_NAMES[transfer.sourceApp] || transfer.sourceApp,
        title: transfer.title,
        isImage: false,
      });
      if (!choice || choice === 'cancel') return false;
      mode = choice; // 'replace' | 'insert' | 'append'
    } else if (mode === 'open') {
      mode = 'replace';
    }

    if (transfer.meta?.syntaxHighlight) {
      setHlMode('on');
    }

    if (mode === 'replace') {
      resetHistory();
      setText(incoming);
      setFileId(null);
      setLocalFile(transfer.title ? { name: transfer.title, handle: null } : null);
      setDirty(true);
      setPos({ ln: 1, col: 1 });
      return true;
    }

    if (mode === 'append') {
      const cur = st.current.text || '';
      const sep = cur && !cur.endsWith('\n') ? '\n' : '';
      const next = cur + sep + incoming;
      applyTextEdit(next, next.length, next.length);
      return true;
    }

    // mode === 'insert'
    insert(incoming);
    return true;
  }, [os]); // eslint-disable-line

  const receiveTransferRef = useRef(receiveTransfer);
  receiveTransferRef.current = receiveTransfer;

  useEffect(() => {
    return SmartTransfer.registerApp('notepad', win.id, {
      getCapability: () => ({
        hasText: /\S/.test(st.current.text || ''),
        hasHtml: /\S/.test(st.current.text || ''),
        hasImage: false,
        hasContent: /\S/.test(st.current.text || ''),
      }),
      pullFor: async () => {
        const { text: payload } = getSelectionOrFull();
        if (!/\S/.test(payload)) return null;
        return { contentType: 'text/plain', payload, title: fname() };
      },
      receiveTransfer: async (t, act) => receiveTransferRef.current?.(t, act),
    });
  }, [win.id]); // eslint-disable-line

  const sendToWordPadTxt = async () => {
    const { text: payload } = getSelectionOrFull();
    if (!/\S/.test(payload)) {
      os.msg({ icon: 'info', title: 'Smart Send', text: 'WinBox Notes is empty.' });
      return;
    }
    await SmartTransfer.send({
      sourceApp: 'notepad',
      targetApp: 'wordpad',
      contentType: 'text/plain',
      payload,
      title: fname(),
    });
  };

  const sendToWordPadHtml = async () => {
    const { text: payload } = getSelectionOrFull();
    if (!/\S/.test(payload)) {
      os.msg({ icon: 'info', title: 'Smart Send', text: 'WinBox Notes is empty.' });
      return;
    }
    const styledHtml = SmartTransfer.syntaxHighlightToInlineHtml(payload);
    await SmartTransfer.send({
      sourceApp: 'notepad',
      targetApp: 'wordpad',
      contentType: 'text/html',
      payload: styledHtml,
      title: fname().replace(/\.\w+$/, '') + '.html',
      meta: { syntaxHighlightedHtml: true },
    });
  };

  const pullFrom = async (sourceApp) => {
    try {
      const t = await SmartTransfer.pull({ sourceApp, targetApp: 'notepad', kind: 'text' });
      if (!t) {
        os.msg({ icon: 'info', title: 'WinBox Notes', text: `No text available from ${SmartTransfer.APP_NAMES[sourceApp]}.` });
        return;
      }
      await receiveTransfer(t, 'open');
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Notes', text: e.message });
    }
  };

  const menus = [
    { label: '&File', items: [
      { label: '&New', shortcut: 'Ctrl+N', onClick: newDoc },
      { label: '&Open (Drive C:)...', shortcut: 'Ctrl+O', onClick: openFromC },
      { label: 'Open from &Local PC (TXT / HTML)...', shortcut: 'Ctrl+Shift+O', onClick: openFromPC },
      { sep: true },
      { label: '&Save', shortcut: 'Ctrl+S', onClick: () => save(false) },
      { label: 'Save &As (Drive C:)...', onClick: () => saveToC(true) },
      { label: 'Save to Local &PC...', shortcut: 'Ctrl+Shift+S', onClick: () => saveToLocalPC(false) },
      { sep: true },
      { label: '&Preview HTML in Browser...', disabled: !hasText, onClick: previewInBrowser },
      { sep: true },
      { label: 'E&xit', onClick: () => os.close(win.id) },
    ] },
    { label: '&Edit', items: [
      { label: '&Undo', shortcut: 'Ctrl+Z', onClick: () => (htmlActive ? doUndo() : (ta.current?.focus(), document.execCommand('undo'))) }, { sep: true },
      { label: 'Cu&t', shortcut: 'Ctrl+X', onClick: () => cutSelection() },
      { label: '&Copy', shortcut: 'Ctrl+C', onClick: () => copySelection() },
      { label: '&Paste', shortcut: 'Ctrl+V', onClick: () => paste() },
      { label: 'De&lete', shortcut: 'Del', onClick: () => deleteSelection() }, { sep: true },
      { label: 'Select &All', onClick: selectAllEditor },
      { label: 'Time/&Date', shortcut: 'F5', onClick: () => insert(new Date().toLocaleString()) }, { sep: true },
      { label: '&Find...', shortcut: 'Ctrl+F', onClick: () => find(false) },
      { label: 'Find &Next', shortcut: 'F3', onClick: () => find(true) },
      { label: '&Go To Line...', shortcut: 'Ctrl+G', onClick: goToLine },
    ] },
    { label: 'F&ormat', items: [
      { label: '&Word Wrap', checked: wrap, onClick: () => setWrap(!wrap) },
      { sep: true },
      { label: 'HTML Highlight: &Auto', radio: true, checked: hlMode === 'auto', onClick: () => setHlMode('auto') },
      { label: 'HTML Highlight: &On', radio: true, checked: hlMode === 'on', onClick: () => setHlMode('on') },
      { label: 'HTML Highlight: O&ff', radio: true, checked: hlMode === 'off', onClick: () => setHlMode('off') },
    ] },
    { label: '&Voice', items: [
      { label: voice.listening ? '⏸️ &Stop Dictation' : '🎙️ &Start Dictation', shortcut: 'Ctrl+Shift+V', onClick: voice.toggle },
      { sep: true },
      ...VOICE_LANGUAGES.map((l) => ({
        label: l.label,
        radio: true,
        checked: voice.lang === l.id,
        onClick: () => voice.changeLang(l.id),
      })),
    ] },
    { label: '&Send', items: () => [
      { label: 'Send to WinBox Pad (&TXT)', disabled: !hasText, onClick: sendToWordPadTxt },
      { label: 'Send to WinBox Pad (&HTML with Syntax Colors)', disabled: !hasText, onClick: sendToWordPadHtml },
      { sep: true },
      { label: 'Get from &WinBox Pad', disabled: !SmartTransfer.canPull('wordpad'), onClick: () => pullFrom('wordpad') },
      { label: 'Get from &WinBox Explorer', disabled: !SmartTransfer.canPull('browser'), onClick: () => pullFrom('browser') },
      { sep: true },
      { label: 'Transfer &History & Cache...', onClick: () => openTransferHistoryDialog(os) },
    ] },
    { label: '&Help', items: [{ label: '&Help Topics', onClick: () => os.open('help') }, { sep: true }, { label: '&About WinBox Notes', onClick: () => os.msg({ icon: 'info', title: 'About WinBox Notes', text: 'WinBox Notes\nWinBox Notes Retro Nostalgia\nSupports large text documents and windowed zero-DOM HTML syntax highlighting up to 2.5 MB, Go To Line, and Smart Office Transfer.' }) }] },
  ];

  const sourceLabel = fileId ? fs.pathOf(fileId) : localFile ? `Local PC: ${localFile.name}${localFile.handle ? ' (Direct Write)' : ''}` : 'Untitled';
  const hlStatus = htmlActive
    ? (text.length > WINDOW_HL_THRESHOLD ? 'HTML Syntax (Fast Window)' : 'HTML Syntax')
    : (text.length > MAX_HL_CHARS ? 'Plain Text (Large File)' : 'Plain Text');

  return (
    <div className="app" onKeyDown={key} onDragOver={(e) => e.preventDefault()} onDrop={onDropFile}>
      <MenuBar menus={menus} />
      {useFastDomHl ? (
        <pre
          ref={codeRef}
          className="field np-code"
          contentEditable="plaintext-only"
          suppressContentEditableWarning
          spellCheck={false}
          style={{ whiteSpace: wrap ? 'pre-wrap' : 'pre', overflowWrap: wrap ? 'break-word' : 'normal' }}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={() => { composingRef.current = false; handleCodeInput(); }}
          onInput={handleCodeInput}
          onScroll={scheduleHighlights}
          onKeyDown={handleCodeKeyDown}
          onPaste={handleCodePaste}
          onKeyUp={upd}
          onMouseUp={upd}
          onBlur={getActiveOffsets}
          onContextMenu={editorContextMenu}
          autoFocus
        />
      ) : htmlActive ? (
        <pre
          ref={codeRef}
          className="field np-code"
          contentEditable="plaintext-only"
          suppressContentEditableWarning
          spellCheck={false}
          style={{ whiteSpace: wrap ? 'pre-wrap' : 'pre', overflowWrap: wrap ? 'break-word' : 'normal' }}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={() => { composingRef.current = false; handleCodeInput(); }}
          onInput={handleCodeInput}
          onKeyDown={handleCodeKeyDown}
          onPaste={handleCodePaste}
          onKeyUp={upd}
          onMouseUp={upd}
          onBlur={getActiveOffsets}
          onContextMenu={editorContextMenu}
          autoFocus
        >
          {fallbackTokens.map((tk, idx) => (
            <span key={idx} className={'np-tk-' + tk.type}>{tk.text}</span>
          ))}
          {(!text || text.endsWith('\n')) && <br data-eof="1" />}
        </pre>
      ) : (
        <textarea
          ref={ta}
          className="field np-text"
          value={text}
          spellCheck={false}
          wrap={wrap ? 'soft' : 'off'}
          style={{ whiteSpace: wrap ? 'pre-wrap' : 'pre' }}
          onChange={(e) => {
            const v = e.target.value;
            st.current.text = v;
            setText(v);
            setDirty(true);
            upd();
          }}
          onKeyUp={upd}
          onClick={upd}
          onSelect={upd}
          onBlur={getActiveOffsets}
          onContextMenu={editorContextMenu}
          autoFocus
        />
      )}
      <StatusBar>
        <span>{voice.listening ? `🎙️ [${voice.activeLang === 'en-GB' ? 'GB' : 'GR'}] ${voice.interim || 'Listening...'}` : `${sourceLabel}${dirty ? ' *' : ''}`}</span>
        <span>{hlStatus}</span>
        <span>{fmtDocSize(text.length)} | Ln {pos.ln}, Col {pos.col}</span>
      </StatusBar>
    </div>
  );
}
