// Fast, lossless linear HTML/XML tokenizer & viewport range scanner for WinBox Notes.
// Concatenating all token ranges reproduces the exact original source string.

export const MAX_FALLBACK_HL_CHARS = 150000;
export const MAX_FAST_HL_CHARS = 2500000;

const ENT_RE = /&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/y;
const SCRIPT_CLOSE_RE = /<\/script\b[^>]*>/gi;
const STYLE_CLOSE_RE = /<\/style\b[^>]*>/gi;

export function looksLikeHtml(filename = '', text = '') {
  if (/\.(html?|xhtml|xml|svg)$/i.test(filename)) return true;
  if (!text) return false;
  const head = text.slice(0, 512).trimStart().slice(0, 160).toLowerCase();
  return /^(<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<div[\s>]|<p[\s>]|<\?xml|<svg[\s>])/.test(head);
}

function findSafeWindowStart(src, approxStart) {
  if (approxStart <= 0) return { start: 0, mode: 'html' };

  // Detect if window starts inside an open <!-- ... --> comment, <script>, or <style>
  const cOpen = src.lastIndexOf('<!--', approxStart);
  const cClose = src.lastIndexOf('-->', approxStart);
  if (cOpen > cClose) {
    return { start: approxStart, mode: 'comment' };
  }

  const lowerWindow = src.slice(Math.max(0, approxStart - 65536), approxStart).toLowerCase();
  const base = Math.max(0, approxStart - 65536);

  const sOpen = lowerWindow.lastIndexOf('<script');
  const sClose = lowerWindow.lastIndexOf('</script');
  if (sOpen > sClose) {
    const gt = src.indexOf('>', base + sOpen);
    if (gt >= 0 && gt < approxStart) return { start: approxStart, mode: 'script' };
  }

  const stOpen = lowerWindow.lastIndexOf('<style');
  const stClose = lowerWindow.lastIndexOf('</style');
  if (stOpen > stClose) {
    const gt = src.indexOf('>', base + stOpen);
    if (gt >= 0 && gt < approxStart) return { start: approxStart, mode: 'style' };
  }

  // Snap backward up to 2048 chars to a clean '<' or '\n' boundary outside tags
  const floor = Math.max(0, approxStart - 2048);
  let pos = approxStart;
  while (pos > floor) {
    const ch = src[pos];
    if (ch === '<') return { start: pos, mode: 'html' };
    if (ch === '>') return { start: pos + 1, mode: 'html' };
    pos--;
  }
  const nl = src.lastIndexOf('\n', approxStart);
  return { start: nl >= floor ? nl + 1 : approxStart, mode: 'html' };
}

function findBlockClose(src, from, re, limit) {
  re.lastIndex = from;
  const m = re.exec(src);
  if (!m) return -1;
  return m.index <= limit ? m.index : -1;
}

/**
 * Zero-allocation range scanner over [rangeStart, rangeEnd).
 * Calls onRange(type, start, end) in strict ascending order.
 */
export function scanHtmlTokenRanges(src, rangeStart = 0, rangeEnd = src ? src.length : 0, onRange) {
  if (!src || !onRange) return;
  const n = Math.min(src.length, rangeEnd);
  if (rangeStart >= n) return;

  const startInfo = rangeStart > 0 ? findSafeWindowStart(src, rangeStart) : { start: 0, mode: 'html' };
  let i = startInfo.start;

  if (startInfo.mode === 'comment') {
    const end = src.indexOf('-->', i);
    const stop = end >= 0 ? Math.min(end + 3, n) : n;
    onRange('comment', i, stop);
    i = stop;
  } else if (startInfo.mode === 'script') {
    const closeIdx = findBlockClose(src, i, SCRIPT_CLOSE_RE, n);
    if (closeIdx < 0) {
      onRange('plain', i, n);
      return;
    }
    if (closeIdx > i) onRange('plain', i, closeIdx);
    i = closeIdx;
  } else if (startInfo.mode === 'style') {
    const closeIdx = findBlockClose(src, i, STYLE_CLOSE_RE, n);
    if (closeIdx < 0) {
      onRange('plain', i, n);
      return;
    }
    if (closeIdx > i) onRange('plain', i, closeIdx);
    i = closeIdx;
  }

  while (i < n) {
    const code = src.charCodeAt(i);

    // '&' HTML entities outside tags
    if (code === 38) {
      ENT_RE.lastIndex = i;
      const m = ENT_RE.exec(src);
      if (m && i + m[0].length <= n) {
        onRange('entity', i, i + m[0].length);
        i += m[0].length;
        continue;
      }
    }

    // Plain text up to next '<' or '&'
    if (code !== 60) {
      let j = i + 1;
      while (j < n) {
        const c = src.charCodeAt(j);
        if (c === 60 || c === 38) break;
        j++;
      }
      onRange('plain', i, j);
      i = j;
      continue;
    }

    // Comment: <!-- ... -->
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4);
      const stop = end >= 0 ? Math.min(end + 3, n) : n;
      onRange('comment', i, stop);
      i = stop;
      continue;
    }

    // Doctype / Processing instruction: <!...> or <?...>
    const nextCode = i + 1 < n ? src.charCodeAt(i + 1) : 0;
    if (nextCode === 33 || nextCode === 63) {
      const end = src.indexOf('>', i + 2);
      const stop = end >= 0 ? Math.min(end + 1, n) : n;
      onRange('doctype', i, stop);
      i = stop;
      continue;
    }

    // Opening or closing tag: <tag ...> or </tag>
    const isClose = nextCode === 47; // '/'
    const openEnd = isClose ? i + 2 : i + 1;
    let t = openEnd;
    while (t < n) {
      const c = src.charCodeAt(t);
      if (
        (c >= 97 && c <= 122) || // a-z
        (c >= 65 && c <= 90) ||  // A-Z
        (c >= 48 && c <= 57) ||  // 0-9
        c === 58 || c === 45     // : -
      ) {
        t++;
      } else {
        break;
      }
    }

    if (t === openEnd) {
      onRange('plain', i, i + 1);
      i++;
      continue;
    }

    onRange('bracket', i, openEnd);
    onRange('tag', openEnd, t);
    const tagLen = t - openEnd;
    const isScriptOpen = !isClose && tagLen === 6 && src.slice(openEnd, t).toLowerCase() === 'script';
    const isStyleOpen = !isClose && tagLen === 5 && src.slice(openEnd, t).toLowerCase() === 'style';
    i = t;

    let selfClosed = false;
    // Attributes until >
    while (i < n) {
      const c = src.charCodeAt(i);
      if (c === 62) { // '>'
        onRange('bracket', i, i + 1);
        i++;
        break;
      }
      if (c === 47 && i + 1 < n && src.charCodeAt(i + 1) === 62) { // '/>'
        onRange('bracket', i, i + 2);
        i += 2;
        selfClosed = true;
        break;
      }
      if (c === 32 || c === 9 || c === 10 || c === 13 || c === 12) {
        let s = i + 1;
        while (s < n) {
          const sc = src.charCodeAt(s);
          if (sc === 32 || sc === 9 || sc === 10 || sc === 13 || sc === 12) s++;
          else break;
        }
        onRange('plain', i, s);
        i = s;
        continue;
      }
      if (c === 34 || c === 39) { // " or '
        let e = i + 1;
        while (e < n) {
          const ec = src.charCodeAt(e);
          if (ec === c || ec === 62) break;
          e++;
        }
        if (e < n && src.charCodeAt(e) === c) e++;
        onRange('str', i, e);
        i = e;
        continue;
      }
      if (c === 61) { // '='
        onRange('bracket', i, i + 1);
        i++;
        continue;
      }
      let a = i + 1;
      while (a < n) {
        const ac = src.charCodeAt(a);
        if (ac === 32 || ac === 9 || ac === 10 || ac === 13 || ac === 61 || ac === 62 || ac === 34 || ac === 39 || ac === 47) break;
        a++;
      }
      onRange('attr', i, a);
      i = a;
    }

    // Skip JS/CSS contents inside <script>...</script> and <style>...</style> until closing tag
    if ((isScriptOpen || isStyleOpen) && !selfClosed && i < n) {
      const closeRe = isScriptOpen ? SCRIPT_CLOSE_RE : STYLE_CLOSE_RE;
      const closeIdx = findBlockClose(src, i, closeRe, n);
      if (closeIdx < 0) {
        onRange('plain', i, n);
        break;
      }
      if (closeIdx > i) {
        onRange('plain', i, closeIdx);
      }
      i = closeIdx;
    }
  }
}

export function tokenizeHtml(src) {
  if (!src) return [];
  if (src.length > MAX_FALLBACK_HL_CHARS) return [{ type: 'plain', text: src }];

  const tokens = [];
  scanHtmlTokenRanges(src, 0, src.length, (type, start, end) => {
    const chunk = src.slice(start, end);
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === type) prev.text += chunk;
    else tokens.push({ type, text: chunk });
  });
  return tokens;
}
