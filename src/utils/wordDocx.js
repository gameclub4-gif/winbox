// Modular, lazy-loaded .docx (OOXML) import/export & legacy .doc text extraction engine
// Built directly for WinBox WordPad / Word 95 contentEditable editor (zero TipTap, 100% local in-memory).
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { rtfToHtml, sanitizeHtmlForEditor } from './rtf.js';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const MAX_EXPORT_IMG_WIDTH = 580;
const EMU_PER_PX = 9525; // 914400 EMU/inch ÷ 96 px/inch

const IMG_MIMES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
};

const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
};

const HIGHLIGHT_COLORS = {
  yellow: '#ffff00',
  green: '#00ff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  blue: '#0000ff',
  red: '#ff0000',
  darkBlue: '#000080',
  darkCyan: '#008080',
  darkGreen: '#008000',
  darkMagenta: '#800080',
  darkRed: '#800000',
  darkYellow: '#808000',
  darkGray: '#808080',
  lightGray: '#c0c0c0',
  black: '#000000',
};

const REVERSE_HIGHLIGHT = {
  '#ffff00': 'yellow',
  '#00ff00': 'green',
  '#00ffff': 'cyan',
  '#ff00ff': 'magenta',
  '#0000ff': 'blue',
  '#ff0000': 'red',
  '#000080': 'darkBlue',
  '#008080': 'darkCyan',
  '#008000': 'darkGreen',
  '#800080': 'darkMagenta',
  '#800000': 'darkRed',
  '#808000': 'darkYellow',
  '#808080': 'darkGray',
  '#c0c0c0': 'lightGray',
  '#000000': 'black',
};

const FONT_SIZE_TAG_TO_PT = { 1: 8, 2: 10, 3: 12, 4: 14, 5: 18, 6: 24, 7: 36 };

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function uint8ToBase64(u8) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode(...u8.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToUint8(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function normalizeZipPath(p) {
  const parts = [];
  for (const seg of String(p || '').replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (parts.length) parts.pop(); continue; }
    parts.push(seg);
  }
  return parts.join('/');
}

function createZipLookup(files) {
  const map = new Map();
  for (const k of Object.keys(files)) {
    if (k.endsWith('/')) continue;
    map.set(normalizeZipPath(k).toLowerCase(), { origPath: k, data: files[k] });
  }
  return {
    getBytes(path) {
      return map.get(normalizeZipPath(path).toLowerCase())?.data || null;
    },
    getText(path) {
      const b = map.get(normalizeZipPath(path).toLowerCase())?.data;
      return b ? new TextDecoder('utf-8').decode(b) : null;
    },
    resolveFrom(baseFile, target) {
      const clean = String(target || '').split('?')[0].split('#')[0];
      if (!clean) return null;
      if (clean.startsWith('/')) {
        return map.get(normalizeZipPath(clean.slice(1)).toLowerCase()) || null;
      }
      const dir = baseFile.includes('/') ? baseFile.slice(0, baseFile.lastIndexOf('/')) : '';
      const joined = normalizeZipPath(dir ? `${dir}/${clean}` : clean).toLowerCase();
      return map.get(joined) || map.get(normalizeZipPath(clean).toLowerCase()) || null;
    },
  };
}

function parseXml(xmlText) {
  if (!xmlText) return null;
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) return null;
  return doc;
}

function directChild(el, localName) {
  if (!el) return null;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (c.localName === localName) return c;
  }
  return null;
}

function directChildren(el, localName) {
  const out = [];
  if (!el) return out;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (!localName || c.localName === localName) out.push(c);
  }
  return out;
}

function findDescendant(el, localName) {
  if (!el) return null;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (c.localName === localName) return c;
    const hit = findDescendant(c, localName);
    if (hit) return hit;
  }
  return null;
}

function getAttr(el, localName) {
  if (!el || !el.attributes) return null;
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if (a.localName === localName || a.name === localName) return a.value;
  }
  return null;
}

function isToggleOn(el) {
  if (!el) return false;
  const v = getAttr(el, 'val');
  if (v == null) return true;
  const lv = String(v).toLowerCase();
  return lv !== '0' && lv !== 'false' && lv !== 'off' && lv !== 'none';
}

function parseHexColor(raw) {
  if (!raw) return null;
  const s = String(raw).trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(s)) return `#${s.toLowerCase()}`;
  if (/^[0-9a-f]{3}$/i.test(s)) {
    return `#${s[0]}${s[0]}${s[1]}${s[1]}${s[2]}${s[2]}`.toLowerCase();
  }
  return null;
}

function colorToHex6(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s || s === 'transparent' || s === 'inherit' || s === 'initial' || s === 'windowtext') return null;
  if (s.startsWith('#')) {
    const h = parseHexColor(s);
    return h ? h.slice(1).toUpperCase() : null;
  }
  const m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (m) {
    if (m[4] != null && parseFloat(m[4]) === 0) return null;
    const hex = [m[1], m[2], m[3]]
      .map((n) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0'))
      .join('');
    return hex.toUpperCase();
  }
  const named = {
    black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF',
    yellow: 'FFFF00', navy: '000080', teal: '008080', maroon: '800000', purple: '800080',
    gray: '808080', grey: '808080', silver: 'C0C0C0', orange: 'FFA500', cyan: '00FFFF',
  };
  return named[s.toLowerCase()] || null;
}

function ptFromCss(val) {
  if (!val) return null;
  const s = String(val).trim().toLowerCase();
  if (s.endsWith('pt')) return Math.max(6, Math.min(72, Math.round(parseFloat(s))));
  if (s.endsWith('px')) return Math.max(6, Math.min(72, Math.round(parseFloat(s) * 0.75)));
  const n = parseFloat(s);
  if (!Number.isNaN(n) && n >= 1 && n <= 7) return FONT_SIZE_TAG_TO_PT[Math.round(n)] || 12;
  return null;
}

function extractRunProps(rPr) {
  if (!rPr) return {};
  const props = {};
  const b = directChild(rPr, 'b');
  if (b) props.bold = isToggleOn(b);
  const i = directChild(rPr, 'i');
  if (i) props.italic = isToggleOn(i);
  const u = directChild(rPr, 'u');
  if (u) props.underline = isToggleOn(u);
  const strike = directChild(rPr, 'strike') || directChild(rPr, 'dstrike');
  if (strike) props.strike = isToggleOn(strike);

  const col = directChild(rPr, 'color');
  if (col) {
    const val = getAttr(col, 'val');
    const hex = val && val.toLowerCase() !== 'auto' ? parseHexColor(val) : null;
    if (hex) props.color = hex;
  }

  const hl = directChild(rPr, 'highlight');
  if (hl) {
    const val = getAttr(hl, 'val');
    if (val && HIGHLIGHT_COLORS[val]) props.bgColor = HIGHLIGHT_COLORS[val];
  } else {
    const shd = directChild(rPr, 'shd');
    const fill = shd ? getAttr(shd, 'fill') : null;
    if (fill && fill.toLowerCase() !== 'auto' && fill.toLowerCase() !== 'ffffff') {
      const hex = parseHexColor(fill);
      if (hex) props.bgColor = hex;
    }
  }

  const sz = directChild(rPr, 'sz');
  if (sz) {
    const hp = parseFloat(getAttr(sz, 'val') || '');
    if (hp > 0) props.fontSizePt = Math.max(6, Math.min(72, Math.round((hp / 2) * 10) / 10));
  }

  const rf = directChild(rPr, 'rFonts');
  if (rf) {
    const ff = getAttr(rf, 'ascii') || getAttr(rf, 'hAnsi') || getAttr(rf, 'cs') || getAttr(rf, 'eastAsia');
    if (ff && !ff.startsWith('+')) props.fontFamily = ff.replace(/['"]/g, '').trim();
  }
  return props;
}

function parseRelationships(xmlText, zip, basePath) {
  const rels = new Map();
  const doc = parseXml(xmlText);
  if (!doc) return rels;
  for (const el of directChildren(doc.documentElement, 'Relationship')) {
    const id = getAttr(el, 'Id');
    const type = getAttr(el, 'Type') || '';
    const target = getAttr(el, 'Target') || '';
    const mode = getAttr(el, 'TargetMode') || '';
    if (!id || !target) continue;

    if (type.endsWith('/image')) {
      const hit = zip.resolveFrom(basePath, target);
      if (hit) {
        const ext = (hit.origPath.split('.').pop() || 'png').toLowerCase();
        const mime = IMG_MIMES[ext] || 'image/png';
        rels.set(id, {
          kind: 'image',
          filename: hit.origPath.split('/').pop() || 'image.png',
          dataUri: `data:${mime};base64,${uint8ToBase64(hit.data)}`,
        });
      }
    } else if (type.endsWith('/hyperlink') || mode.toLowerCase() === 'external') {
      if (/^(https?:|mailto:|#)/i.test(target.trim())) {
        rels.set(id, { kind: 'link', href: target.trim() });
      }
    }
  }
  return rels;
}

function parseNumbering(xmlText) {
  const numMap = new Map();
  const doc = parseXml(xmlText);
  if (!doc) return numMap;
  const abstractTypes = new Map();

  for (const abs of directChildren(doc.documentElement, 'abstractNum')) {
    const absId = getAttr(abs, 'abstractNumId');
    if (absId == null) continue;
    let listType = 'ul';
    const lvl0 = directChildren(abs, 'lvl').find((l) => (getAttr(l, 'ilvl') || '0') === '0') || directChild(abs, 'lvl');
    const fmt = lvl0 ? getAttr(directChild(lvl0, 'numFmt'), 'val') : null;
    if (fmt && fmt !== 'bullet' && fmt !== 'none') listType = 'ol';
    abstractTypes.set(absId, listType);
  }

  for (const num of directChildren(doc.documentElement, 'num')) {
    const numId = getAttr(num, 'numId');
    const absRef = getAttr(directChild(num, 'abstractNumId'), 'val');
    if (numId != null) {
      numMap.set(numId, abstractTypes.get(absRef) || 'ul');
    }
  }
  return numMap;
}

function parseStyles(xmlText) {
  const styles = new Map();
  let defaultRun = {};
  const doc = parseXml(xmlText);
  if (!doc) return { styles, defaultRun };

  const docDefs = directChild(doc.documentElement, 'docDefaults');
  if (docDefs) {
    const rPrDef = directChild(docDefs, 'rPrDefault');
    const rPr = rPrDef ? directChild(rPrDef, 'rPr') : null;
    if (rPr) defaultRun = extractRunProps(rPr);
  }

  for (const st of directChildren(doc.documentElement, 'style')) {
    const id = getAttr(st, 'styleId');
    if (!id) continue;
    const nameEl = directChild(st, 'name');
    const nameVal = (getAttr(nameEl, 'val') || id).toLowerCase();
    let tag = 'p';
    if (/^(heading\s*1|title|h1)$/i.test(nameVal) || /^(heading1|title)$/i.test(id)) tag = 'h1';
    else if (/^(heading\s*2|subtitle|h2)$/i.test(nameVal) || /^(heading2|subtitle)$/i.test(id)) tag = 'h2';
    else if (/^(heading\s*[3-6]|h[3-6])$/i.test(nameVal) || /^heading[3-6]$/i.test(id)) tag = 'h3';
    else if (/quote/i.test(nameVal) || /quote/i.test(id)) tag = 'blockquote';

    const pPr = directChild(st, 'pPr');
    const jc = pPr ? getAttr(directChild(pPr, 'jc'), 'val') : null;
    const run = extractRunProps(directChild(st, 'rPr'));
    styles.set(id, { tag, align: jc, run });
  }

  return { styles, defaultRun };
}

function detectDocxDrawingAlign(drawingEl) {
  const anchor = findDescendant(drawingEl, 'anchor') || (drawingEl.localName === 'anchor' ? drawingEl : null);
  if (!anchor) return null;
  const posH = directChild(anchor, 'positionH');
  if (!posH) return null;
  const alignEl = directChild(posH, 'align');
  const alignVal = alignEl?.textContent?.trim().toLowerCase();
  if (alignVal === 'left' || alignVal === 'center' || alignVal === 'right') return alignVal;
  const relFrom = (getAttr(posH, 'relativeFrom') || '').toLowerCase();
  const offsetEl = directChild(posH, 'posOffset');
  if (offsetEl && (relFrom === 'column' || relFrom === 'margin' || relFrom === 'page' || !relFrom)) {
    const emu = parseInt(offsetEl.textContent?.trim() || '', 10);
    if (!Number.isNaN(emu)) {
      if (emu >= 2200000) return 'right';
      if (emu >= 900000) return 'center';
      if (emu >= 0) return 'left';
    }
  }
  return null;
}

function detectVmlPictAlign(pictEl) {
  const shape = findDescendant(pictEl, 'shape');
  const st = shape ? (getAttr(shape, 'style') || '').toLowerCase() : '';
  if (!st) return null;
  const mPos = st.match(/mso-position-horizontal\s*:\s*(left|center|right)/i);
  if (mPos) return mPos[1].toLowerCase();
  const mFloat = st.match(/float\s*:\s*(left|right)/i);
  if (mFloat) return mFloat[1].toLowerCase();
  return null;
}

function renderRunHtml(rEl, rels, inheritedRun = {}, metaOut = null) {
  const rPr = directChild(rEl, 'rPr');
  const props = { ...inheritedRun, ...extractRunProps(rPr) };

  const parts = [];
  for (let c = rEl.firstElementChild; c; c = c.nextElementSibling) {
    const ln = c.localName;
    if (ln === 't' || ln === 'delText') {
      if (c.textContent) parts.push(escHtml(c.textContent));
    } else if (ln === 'br') {
      parts.push('<br>');
    } else if (ln === 'cr') {
      parts.push('<br>');
    } else if (ln === 'tab') {
      parts.push('&nbsp;&nbsp;&nbsp;&nbsp;');
    } else if (ln === 'drawing') {
      const blip = findDescendant(c, 'blip');
      const rId = blip ? (getAttr(blip, 'embed') || getAttr(blip, 'link')) : null;
      const hit = rId ? rels.get(rId) : null;
      if (hit && hit.kind === 'image') {
        const extEl = findDescendant(c, 'extent');
        const imgAlign = detectDocxDrawingAlign(c);
        if (imgAlign && metaOut && !metaOut.imgAlign) metaOut.imgAlign = imgAlign;
        let style = 'max-width:100%;height:auto;';
        if (extEl) {
          const cx = parseInt(getAttr(extEl, 'cx') || '0', 10);
          if (cx > 0) {
            const px = Math.max(16, Math.min(620, Math.round(cx / EMU_PER_PX)));
            style = `width:${px}px;max-width:100%;height:auto;`;
          }
        }
        parts.push(`<img src="${hit.dataUri}" alt="${escHtml(hit.filename)}" data-filename="${escHtml(hit.filename)}" style="${style}" />`);
      }
    } else if (ln === 'pict') {
      const imgData = findDescendant(c, 'imagedata');
      const rId = imgData ? getAttr(imgData, 'id') : null;
      const hit = rId ? rels.get(rId) : null;
      if (hit && hit.kind === 'image') {
        const imgAlign = detectVmlPictAlign(c);
        if (imgAlign && metaOut && !metaOut.imgAlign) metaOut.imgAlign = imgAlign;
        parts.push(`<img src="${hit.dataUri}" alt="${escHtml(hit.filename)}" data-filename="${escHtml(hit.filename)}" style="max-width:100%;height:auto;" />`);
      }
    }
  }

  let html = parts.join('');
  if (!html) return '';

  // Skip wrapping styles around bare images
  const isOnlyImage = /^<img\b[^>]*>$/i.test(html);
  if (isOnlyImage) return html;

  const spanStyles = [];
  if (props.fontFamily) spanStyles.push(`font-family:${escHtml(props.fontFamily)}`);
  if (props.fontSizePt) spanStyles.push(`font-size:${props.fontSizePt}pt`);
  if (props.color) spanStyles.push(`color:${props.color}`);
  if (props.bgColor) spanStyles.push(`background-color:${props.bgColor}`);

  if (spanStyles.length) html = `<span style="${spanStyles.join(';')}">${html}</span>`;
  if (props.strike) html = `<s>${html}</s>`;
  if (props.underline) html = `<u>${html}</u>`;
  if (props.italic) html = `<i>${html}</i>`;
  if (props.bold) html = `<b>${html}</b>`;
  return html;
}

function extractParagraph(pEl, ctx) {
  const { rels, styles, defaultRun, numMap } = ctx;
  const pPr = directChild(pEl, 'pPr');
  const styleId = pPr ? getAttr(directChild(pPr, 'pStyle'), 'val') : null;
  const styleInfo = styleId ? styles.get(styleId) : null;

  let tag = styleInfo?.tag || 'p';
  let listType = null;
  if (pPr) {
    const numPr = directChild(pPr, 'numPr');
    if (numPr) {
      const numId = getAttr(directChild(numPr, 'numId'), 'val');
      if (numId && numId !== '0') {
        listType = numMap.get(numId) || 'ul';
        tag = 'li';
      }
    }
  }

  const blockStyle = [];
  const rawJc = (pPr ? getAttr(directChild(pPr, 'jc'), 'val') : null) || styleInfo?.align;
  if (rawJc) {
    const mapAlign = { left: 'left', start: 'left', center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' };
    const cssAlign = mapAlign[rawJc.toLowerCase()];
    if (cssAlign && cssAlign !== 'left') blockStyle.push(`text-align:${cssAlign}`);
  }

  if (pPr && tag !== 'li') {
    const ind = directChild(pPr, 'ind');
    if (ind) {
      const leftTw = parseInt(getAttr(ind, 'left') || getAttr(ind, 'start') || '0', 10);
      const rightTw = parseInt(getAttr(ind, 'right') || getAttr(ind, 'end') || '0', 10);
      if (leftTw > 0) blockStyle.push(`margin-left:${Math.min(360, Math.round(leftTw / 15))}px`);
      if (rightTw > 0) blockStyle.push(`margin-right:${Math.min(360, Math.round(rightTw / 15))}px`);
    }
    const shd = directChild(pPr, 'shd');
    const fill = shd ? getAttr(shd, 'fill') : null;
    if (fill && fill.toLowerCase() !== 'auto' && fill.toLowerCase() !== 'ffffff') {
      const hex = parseHexColor(fill);
      if (hex) blockStyle.push(`background-color:${hex}`);
    }
  }

  const baseRun = { ...defaultRun, ...(styleInfo?.run || {}), ...(extractRunProps(pPr ? directChild(pPr, 'rPr') : null)) };
  const innerParts = [];
  const runMeta = { imgAlign: null };

  const walkParaChild = (node) => {
    const ln = node.localName;
    if (ln === 'r') {
      const rHtml = renderRunHtml(node, rels, baseRun, runMeta);
      if (rHtml) innerParts.push(rHtml);
    } else if (ln === 'hyperlink') {
      const rId = getAttr(node, 'id');
      const hit = rId ? rels.get(rId) : null;
      const linkChunks = [];
      for (const ch of directChildren(node)) {
        if (ch.localName === 'r') {
          const h = renderRunHtml(ch, rels, baseRun, runMeta);
          if (h) linkChunks.push(h);
        }
      }
      const linkInner = linkChunks.join('');
      if (linkInner) {
        if (hit && hit.kind === 'link') {
          innerParts.push(`<a href="${escHtml(hit.href)}">${linkInner}</a>`);
        } else {
          innerParts.push(linkInner);
        }
      }
    } else if (ln === 'ins' || ln === 'smartTag' || ln === 'sdt') {
      const target = ln === 'sdt' ? (directChild(node, 'sdtContent') || node) : node;
      for (const ch of directChildren(target)) walkParaChild(ch);
    }
  };

  for (const ch of directChildren(pEl)) walkParaChild(ch);

  const innerHtml = innerParts.join('') || '<br>';
  if (runMeta.imgAlign && !blockStyle.some((s) => s.startsWith('text-align:'))) {
    blockStyle.push(`text-align:${runMeta.imgAlign}`);
  }
  const styleAttr = blockStyle.length ? ` style="${blockStyle.join(';')}"` : '';
  return {
    listType,
    hasImage: innerHtml.includes('<img '),
    html: `<${tag}${styleAttr}>${innerHtml}</${tag}>`,
  };
}

function renderTableHtml(tblEl, ctx) {
  const rowsHtml = [];
  for (const tr of directChildren(tblEl, 'tr')) {
    const cellsHtml = [];
    for (const tc of directChildren(tr, 'tc')) {
      const tcPr = directChild(tc, 'tcPr');
      const vMerge = tcPr ? directChild(tcPr, 'vMerge') : null;
      if (vMerge && getAttr(vMerge, 'val') !== 'restart') {
        // Vertically merged continuation cell: skip to keep grid tidy
        continue;
      }
      const span = tcPr ? parseInt(getAttr(directChild(tcPr, 'gridSpan'), 'val') || '1', 10) : 1;
      const cellStyles = [];
      const shd = tcPr ? directChild(tcPr, 'shd') : null;
      const fill = shd ? getAttr(shd, 'fill') : null;
      if (fill && fill.toLowerCase() !== 'auto' && fill.toLowerCase() !== 'ffffff') {
        const hex = parseHexColor(fill);
        if (hex) cellStyles.push(`background-color:${hex}`);
      }
      const cellBlocks = renderBlockSequence(directChildren(tc), ctx);
      const attrs = [
        span > 1 ? `colspan="${span}"` : '',
        cellStyles.length ? `style="${cellStyles.join(';')}"` : '',
      ].filter(Boolean).join(' ');
      cellsHtml.push(`<td${attrs ? ' ' + attrs : ''}>${cellBlocks.html || '<br>'}</td>`);
    }
    if (cellsHtml.length) rowsHtml.push(`<tr>${cellsHtml.join('')}</tr>`);
  }
  return rowsHtml.length ? `<table><tbody>${rowsHtml.join('')}</tbody></table>` : '';
}

function renderBlockSequence(elements, ctx) {
  const out = [];
  let activeList = null;
  let listItems = [];
  let imageCount = 0;
  let paragraphCount = 0;
  let tableCount = 0;

  const flushList = () => {
    if (activeList && listItems.length) {
      out.push(`<${activeList}>${listItems.join('')}</${activeList}>`);
    }
    activeList = null;
    listItems = [];
  };

  const handleEl = (el) => {
    const ln = el.localName;
    if (ln === 'p') {
      const p = extractParagraph(el, ctx);
      paragraphCount++;
      if (p.hasImage) imageCount++;
      if (p.listType) {
        if (activeList !== p.listType) {
          flushList();
          activeList = p.listType;
        }
        listItems.push(p.html);
      } else {
        flushList();
        out.push(p.html);
      }
    } else if (ln === 'tbl') {
      flushList();
      const tHtml = renderTableHtml(el, ctx);
      if (tHtml) {
        tableCount++;
        out.push(tHtml);
      }
    } else if (ln === 'sdt') {
      const content = directChild(el, 'sdtContent');
      if (content) {
        for (const ch of directChildren(content)) handleEl(ch);
      }
    }
  };

  for (const el of elements) handleEl(el);
  flushList();

  return {
    html: out.join(''),
    imageCount,
    paragraphCount,
    tableCount,
  };
}

/**
 * Import a .docx buffer 100% locally in memory using fflate + DOMParser.
 * Maps rId relationships from word/_rels/document.xml.rels to word/media/* base64 data URIs.
 */
export function importDocxBuffer(buffer, filename = 'Document.docx') {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const files = unzipSync(u8);
  const zip = createZipLookup(files);

  const docXmlText = zip.getText('word/document.xml');
  if (!docXmlText) {
    throw new Error(`"${filename}" is not a valid .docx archive (missing word/document.xml).`);
  }
  const docXml = parseXml(docXmlText);
  if (!docXml) {
    throw new Error(`Could not parse word/document.xml in "${filename}".`);
  }

  const rels = parseRelationships(zip.getText('word/_rels/document.xml.rels'), zip, 'word/document.xml');
  const { styles, defaultRun } = parseStyles(zip.getText('word/styles.xml'));
  const numMap = parseNumbering(zip.getText('word/numbering.xml'));

  const body = directChild(docXml.documentElement, 'body') || docXml.documentElement;
  const rendered = renderBlockSequence(directChildren(body), { rels, styles, defaultRun, numMap });

  return {
    html: sanitizeHtmlForEditor(rendered.html),
    imageCount: rendered.imageCount,
    paragraphCount: rendered.paragraphCount,
    tableCount: rendered.tableCount,
  };
}

export async function importDocxFromBlob(blob, filename = 'Document.docx') {
  const buf = await blob.arrayBuffer();
  return importDocxBuffer(buf, filename);
}

/* ==================== EXPORT TO .DOCX (100% LOCAL) ==================== */

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = src;
  });
}

async function resolveAndResizeImageForDocx(imgEl, idx) {
  const rawSrc = (imgEl.getAttribute('src') || '').trim();
  if (!rawSrc) return null;

  let bytes = null;
  let ext = 'png';
  let mime = 'image/png';
  let dataUrl = rawSrc;

  const dataMatch = rawSrc.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  if (dataMatch) {
    mime = dataMatch[1].toLowerCase();
    ext = MIME_TO_EXT[mime] || 'png';
    try { bytes = base64ToUint8(dataMatch[2]); } catch { bytes = null; }
  } else if (rawSrc.startsWith('blob:') || rawSrc.startsWith('http://') || rawSrc.startsWith('https://')) {
    try {
      const res = await fetch(rawSrc);
      const blob = await res.blob();
      mime = (blob.type || 'image/png').toLowerCase();
      ext = MIME_TO_EXT[mime] || 'png';
      bytes = new Uint8Array(await blob.arrayBuffer());
      dataUrl = `data:${mime};base64,${uint8ToBase64(bytes)}`;
    } catch {
      bytes = null;
    }
  }
  if (!bytes || !bytes.length) return null;

  let natW = 320;
  let natH = 240;
  try {
    const loaded = await loadImageElement(dataUrl);
    if (loaded.naturalWidth > 0 && loaded.naturalHeight > 0) {
      natW = loaded.naturalWidth;
      natH = loaded.naturalHeight;

      // Determine requested display width (CSS px / % / attr), then clamp to MAX_EXPORT_IMG_WIDTH (580px) keeping aspect ratio
      const rawW = (imgEl.style?.width || imgEl.getAttribute('width') || '').trim();
      let targetW = natW;
      if (rawW.endsWith('%')) {
        const pct = parseFloat(rawW);
        if (pct > 0) targetW = Math.round((pct / 100) * MAX_EXPORT_IMG_WIDTH);
      } else {
        const attrW = parseFloat(rawW || '0');
        if (attrW > 0) targetW = Math.min(natW, attrW);
      }
      if (targetW > MAX_EXPORT_IMG_WIDTH) targetW = MAX_EXPORT_IMG_WIDTH;
      const targetH = Math.max(1, Math.round(targetW * (natH / natW)));

      // Downscale raster bytes if intrinsic pixel width > 580px (or SVG -> PNG for universal Word support)
      if ((natW > MAX_EXPORT_IMG_WIDTH && ext !== 'gif') || ext === 'svg') {
        const canvasW = Math.min(MAX_EXPORT_IMG_WIDTH, Math.round(natW));
        const canvasH = Math.max(1, Math.round(canvasW * (natH / natW)));
        const canvas = document.createElement('canvas');
        canvas.width = canvasW;
        canvas.height = canvasH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(loaded, 0, 0, canvasW, canvasH);
          const outMime = ext === 'jpg' ? 'image/jpeg' : 'image/png';
          const outExt = ext === 'jpg' ? 'jpg' : 'png';
          const outUrl = canvas.toDataURL(outMime, 0.9);
          const m = outUrl.match(/^data:[^;]+;base64,(.+)$/);
          if (m) {
            bytes = base64ToUint8(m[1]);
            ext = outExt;
            mime = outMime;
          }
        }
      }

      natW = Math.max(16, Math.round(targetW));
      natH = Math.max(16, targetH);
    }
  } catch {
    // Fallback proportional dimensions capped at 580px
    if (natW > MAX_EXPORT_IMG_WIDTH) {
      natH = Math.round(natH * (MAX_EXPORT_IMG_WIDTH / natW));
      natW = MAX_EXPORT_IMG_WIDTH;
    }
  }

  return {
    bytes,
    ext,
    mime,
    filename: `image${idx}.${ext}`,
    widthPx: natW,
    heightPx: natH,
    cx: natW * EMU_PER_PX,
    cy: natH * EMU_PER_PX,
  };
}

function buildRunPropsXml(fmt) {
  const tags = [];
  if (fmt.fontFamily) {
    const f = escXml(fmt.fontFamily);
    tags.push(`<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}"/>`);
  }
  if (fmt.bold) tags.push('<w:b/>');
  if (fmt.italic) tags.push('<w:i/>');
  if (fmt.underline) tags.push('<w:u w:val="single"/>');
  if (fmt.strike) tags.push('<w:strike/>');
  if (fmt.color) tags.push(`<w:color w:val="${fmt.color}"/>`);
  if (fmt.fontSizePt) tags.push(`<w:sz w:val="${Math.round(fmt.fontSizePt * 2)}"/><w:szCs w:val="${Math.round(fmt.fontSizePt * 2)}"/>`);
  if (fmt.bgColor) {
    const hlName = REVERSE_HIGHLIGHT[`#${fmt.bgColor.toLowerCase()}`];
    if (hlName) tags.push(`<w:highlight w:val="${hlName}"/>`);
    else tags.push(`<w:shd w:val="clear" w:color="auto" w:fill="${fmt.bgColor}"/>`);
  }
  return tags.length ? `<w:rPr>${tags.join('')}</w:rPr>` : '';
}

function buildInlineImageRunXml(rId, imgInfo, docPrId) {
  const nm = escXml(imgInfo.filename);
  return (
    `<w:r><w:drawing>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${imgInfo.cx}" cy="${imgInfo.cy}"/>` +
    `<wp:docPr id="${docPrId}" name="${nm}"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${nm}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${imgInfo.cx}" cy="${imgInfo.cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic>` +
    `</wp:inline></w:drawing></w:r>`
  );
}

/**
 * Export WordPad / Word 95 DOM HTML to a valid OOXML .docx Blob 100% locally.
 * Caps inline image widths at <= 580px while preserving aspect ratio.
 */
export async function exportHtmlToDocx(bodyHtml, docTitle = 'Document') {
  const dom = new DOMParser().parseFromString(bodyHtml || '<p><br></p>', 'text/html');
  const mediaEntries = [];
  const imgDataByEl = new Map();
  let nextDocPrId = 1;

  // Pre-resolve and constrain inline images up to 580px wide preserving aspect ratio
  const imgEls = [...dom.body.querySelectorAll('img')];
  for (let i = 0; i < imgEls.length; i++) {
    const resolved = await resolveAndResizeImageForDocx(imgEls[i], mediaEntries.length + 1);
    if (resolved) {
      const rId = `rIdImg${mediaEntries.length + 1}`;
      mediaEntries.push({ ...resolved, rId });
      imgDataByEl.set(imgEls[i], { ...resolved, rId });
    }
  }

  const hyperlinkRels = [];
  const bodyXml = [];

  const collectInlineRuns = (node, fmt, runsOut) => {
    if (node.nodeType === 3) {
      const txt = node.nodeValue || '';
      if (!txt) return;
      const rPr = buildRunPropsXml(fmt);
      const chunks = txt.split('\n');
      chunks.forEach((chunk, idx) => {
        if (chunk) {
          runsOut.push(`<w:r>${rPr}<w:t xml:space="preserve">${escXml(chunk)}</w:t></w:r>`);
        }
        if (idx < chunks.length - 1) runsOut.push('<w:r><w:br/></w:r>');
      });
      return;
    }
    if (node.nodeType !== 1) return;

    const tag = node.tagName.toLowerCase();
    if (tag === 'br') {
      if (node.parentElement && node.parentElement.childNodes.length === 1) return;
      runsOut.push('<w:r><w:br/></w:r>');
      return;
    }
    if (tag === 'img') {
      const info = imgDataByEl.get(node);
      if (info) runsOut.push(buildInlineImageRunXml(info.rId, info, nextDocPrId++));
      return;
    }

    const next = { ...fmt };
    if (tag === 'b' || tag === 'strong') next.bold = true;
    if (tag === 'i' || tag === 'em') next.italic = true;
    if (tag === 'u') next.underline = true;
    if (tag === 's' || tag === 'strike' || tag === 'del') next.strike = true;

    if (tag === 'font') {
      if (node.getAttribute('face')) next.fontFamily = node.getAttribute('face').split(',')[0].replace(/['"]/g, '').trim();
      if (node.getAttribute('size')) next.fontSizePt = ptFromCss(node.getAttribute('size')) || next.fontSizePt;
      if (node.getAttribute('color')) next.color = colorToHex6(node.getAttribute('color')) || next.color;
    }

    const st = node.style;
    if (st) {
      if (st.fontWeight === 'bold' || +st.fontWeight >= 600) next.bold = true;
      if (st.fontStyle === 'italic') next.italic = true;
      if (st.textDecoration?.includes('underline')) next.underline = true;
      if (st.textDecoration?.includes('line-through')) next.strike = true;
      if (st.fontFamily) next.fontFamily = st.fontFamily.split(',')[0].replace(/['"]/g, '').trim();
      if (st.fontSize) next.fontSizePt = ptFromCss(st.fontSize) || next.fontSizePt;
      if (st.color) next.color = colorToHex6(st.color) || next.color;
      if (st.backgroundColor) next.bgColor = colorToHex6(st.backgroundColor) || next.bgColor;
    }

    if (tag === 'a') {
      const href = (node.getAttribute('href') || '').trim();
      if (/^(https?:|mailto:)/i.test(href)) {
        const rId = `rIdLink${hyperlinkRels.length + 1}`;
        hyperlinkRels.push({ rId, href });
        const linkRuns = [];
        const linkFmt = { ...next, color: next.color || '0000FF', underline: true };
        for (const ch of node.childNodes) collectInlineRuns(ch, linkFmt, linkRuns);
        if (linkRuns.length) {
          runsOut.push(`<w:hyperlink r:id="${rId}">${linkRuns.join('')}</w:hyperlink>`);
        }
        return;
      }
    }

    for (const ch of node.childNodes) collectInlineRuns(ch, next, runsOut);
  };

  const detectDomImgAlign = (imgEl) => {
    if (!imgEl) return null;
    const fl = (imgEl.style?.float || imgEl.style?.cssFloat || '').toLowerCase();
    if (fl === 'left' || fl === 'right') return fl;
    const ml = (imgEl.style?.marginLeft || '').toLowerCase();
    const mr = (imgEl.style?.marginRight || '').toLowerCase();
    if (ml === 'auto' && mr === 'auto') return 'center';
    if (ml === 'auto' && mr !== 'auto') return 'right';
    if (mr === 'auto' && ml !== 'auto') return 'left';
    const attrAlign = (imgEl.getAttribute?.('align') || '').toLowerCase();
    if (attrAlign === 'left' || attrAlign === 'center' || attrAlign === 'right') return attrAlign;
    return null;
  };

  const emitParagraph = (el, opts = {}) => {
    const tag = el.tagName ? el.tagName.toLowerCase() : 'p';
    const st = el.style;
    const pPrTags = [];

    let baseFmt = { fontFamily: 'Arial', fontSizePt: 12 };
    if (tag === 'h1') {
      pPrTags.push('<w:pStyle w:val="Heading1"/>');
      baseFmt = { ...baseFmt, bold: true, fontSizePt: 18 };
    } else if (tag === 'h2') {
      pPrTags.push('<w:pStyle w:val="Heading2"/>');
      baseFmt = { ...baseFmt, bold: true, fontSizePt: 14 };
    } else if (tag === 'h3') {
      pPrTags.push('<w:pStyle w:val="Heading3"/>');
      baseFmt = { ...baseFmt, bold: true, fontSizePt: 12 };
    } else if (tag === 'blockquote') {
      pPrTags.push('<w:pStyle w:val="Quote"/>');
      pPrTags.push('<w:ind w:left="480"/>');
    }

    if (opts.listNumId) {
      pPrTags.push(`<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${opts.listNumId}"/></w:numPr>`);
    }

    let alignRaw = (st?.textAlign || el.getAttribute?.('align') || '').toLowerCase();
    if (!alignRaw) {
      const childImg = el.querySelector?.('img');
      alignRaw = detectDomImgAlign(childImg) || '';
    }
    const jcMap = { left: 'left', center: 'center', right: 'right', justify: 'both' };
    if (jcMap[alignRaw]) pPrTags.push(`<w:jc w:val="${jcMap[alignRaw]}"/>`);

    const mlPx = Math.max(0, Math.round(parseFloat(st?.marginLeft || '0') || 0));
    const mrPx = Math.max(0, Math.round(parseFloat(st?.marginRight || '0') || 0));
    if (!opts.listNumId && (mlPx > 0 || mrPx > 0)) {
      const attrs = [mlPx > 0 ? `w:left="${mlPx * 15}"` : '', mrPx > 0 ? `w:right="${mrPx * 15}"` : ''].filter(Boolean).join(' ');
      pPrTags.push(`<w:ind ${attrs}/>`);
    }

    const bgHex = colorToHex6(st?.backgroundColor);
    if (bgHex) pPrTags.push(`<w:shd w:val="clear" w:color="auto" w:fill="${bgHex}"/>`);

    const runs = [];
    for (const ch of el.childNodes) collectInlineRuns(ch, baseFmt, runs);

    const pPrXml = pPrTags.length ? `<w:pPr>${pPrTags.join('')}</w:pPr>` : '';
    return `<w:p>${pPrXml}${runs.join('')}</w:p>`;
  };

  const walkBlock = (node, listNumId = null) => {
    if (node.nodeType === 3) {
      if (node.nodeValue && node.nodeValue.trim()) {
        bodyXml.push(`<w:p><w:r><w:t xml:space="preserve">${escXml(node.nodeValue)}</w:t></w:r></w:p>`);
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();

    if (tag === 'ul') {
      for (const ch of node.children) walkBlock(ch, 1);
      return;
    }
    if (tag === 'ol') {
      for (const ch of node.children) walkBlock(ch, 2);
      return;
    }
    if (tag === 'hr') {
      bodyXml.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="808080"/></w:pBdr></w:pPr></w:p>');
      return;
    }
    if (tag === 'table') {
      const trs = [...node.querySelectorAll(':scope > tr, :scope > tbody > tr, :scope > thead > tr')];
      if (!trs.length) return;
      const rowsXml = trs.map((tr) => {
        const tds = [...tr.children].filter((c) => c.tagName === 'TD' || c.tagName === 'TH');
        if (!tds.length) return '';
        const cellsXml = tds.map((td) => {
          const span = Math.max(1, parseInt(td.getAttribute('colspan') || '1', 10));
          const bgHex = colorToHex6(td.style?.backgroundColor);
          const tcPrTags = [];
          if (span > 1) tcPrTags.push(`<w:gridSpan w:val="${span}"/>`);
          if (bgHex) tcPrTags.push(`<w:shd w:val="clear" w:color="auto" w:fill="${bgHex}"/>`);
          else if (td.tagName === 'TH') tcPrTags.push('<w:shd w:val="clear" w:color="auto" w:fill="E8E8E8"/>');

          const tcInner = [];
          const hasBlocks = [...td.children].some((ch) => ['P', 'DIV', 'H1', 'H2', 'H3', 'UL', 'OL'].includes(ch.tagName));
          if (hasBlocks) {
            for (const ch of td.childNodes) {
              if (ch.nodeType === 1 && ['P', 'DIV', 'H1', 'H2', 'H3'].includes(ch.tagName)) {
                tcInner.push(emitParagraph(ch));
              } else if (ch.nodeType === 1 && (ch.tagName === 'UL' || ch.tagName === 'OL')) {
                const nId = ch.tagName === 'OL' ? 2 : 1;
                for (const li of ch.children) tcInner.push(emitParagraph(li, { listNumId: nId }));
              } else if (ch.nodeType === 3 && ch.nodeValue?.trim()) {
                tcInner.push(`<w:p><w:r><w:t xml:space="preserve">${escXml(ch.nodeValue)}</w:t></w:r></w:p>`);
              }
            }
          } else {
            tcInner.push(emitParagraph(td));
          }
          if (!tcInner.length) tcInner.push('<w:p/>');
          return `<w:tc>${tcPrTags.length ? `<w:tcPr>${tcPrTags.join('')}</w:tcPr>` : ''}${tcInner.join('')}</w:tc>`;
        }).join('');
        return `<w:tr>${cellsXml}</w:tr>`;
      }).filter(Boolean).join('');
      if (rowsXml) {
        bodyXml.push(
          `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/>` +
          `<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="808080"/>` +
          `<w:left w:val="single" w:sz="4" w:space="0" w:color="808080"/>` +
          `<w:bottom w:val="single" w:sz="4" w:space="0" w:color="808080"/>` +
          `<w:right w:val="single" w:sz="4" w:space="0" w:color="808080"/>` +
          `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="808080"/>` +
          `<w:insideV w:val="single" w:sz="4" w:space="0" w:color="808080"/>` +
          `</w:tblBorders></w:tblPr>${rowsXml}</w:tbl>`,
        );
      }
      return;
    }
    if (['p', 'div', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'pre', 'li'].includes(tag)) {
      bodyXml.push(emitParagraph(node, { listNumId: tag === 'li' ? (listNumId || 1) : null }));
      return;
    }
    if (tag === 'img') {
      const info = imgDataByEl.get(node);
      if (info) {
        const align = detectDomImgAlign(node);
        const pPr = align ? `<w:pPr><w:jc w:val="${align}"/></w:pPr>` : '';
        bodyXml.push(`<w:p>${pPr}${buildInlineImageRunXml(info.rId, info, nextDocPrId++)}</w:p>`);
      }
      return;
    }
    bodyXml.push(emitParagraph(node));
  };

  for (const ch of dom.body.childNodes) walkBlock(ch);
  if (!bodyXml.length) bodyXml.push('<w:p/>');

  // [Content_Types].xml
  const mediaExts = [...new Set(mediaEntries.map((m) => m.ext))];
  const contentDefaults = [
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    ...mediaExts.map((ext) => `<Default Extension="${ext}" ContentType="${IMG_MIMES[ext] || 'application/octet-stream'}"/>`),
  ].join('');
  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    contentDefaults +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rIdDoc" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const docRelsList = [
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    `<Relationship Id="rIdNum" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>`,
    ...mediaEntries.map((m) => `<Relationship Id="${m.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.filename}"/>`),
    ...hyperlinkRels.map((h) => `<Relationship Id="${h.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escXml(h.href)}" TargetMode="External"/>`),
  ].join('');
  const docRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${docRelsList}</Relationships>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="480"/></w:pPr><w:rPr><w:i/><w:color w:val="333333"/></w:rPr></w:style>` +
    `</w:styles>`;

  const numberingXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="480" w:hanging="240"/></w:pPr></w:lvl></w:abstractNum>` +
    `<w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="480" w:hanging="240"/></w:pPr></w:lvl></w:abstractNum>` +
    `<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>` +
    `<w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>` +
    `</w:numbering>`;

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">\n` +
    `<w:body>${bodyXml.join('')}` +
    `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>` +
    `</w:body></w:document>`;

  const zipEntries = Object.create(null);
  zipEntries['[Content_Types].xml'] = strToU8(contentTypesXml);
  zipEntries['_rels/.rels'] = strToU8(rootRelsXml);
  zipEntries['word/document.xml'] = strToU8(documentXml);
  zipEntries['word/_rels/document.xml.rels'] = strToU8(docRelsXml);
  zipEntries['word/styles.xml'] = strToU8(stylesXml);
  zipEntries['word/numbering.xml'] = strToU8(numberingXml);
  for (const m of mediaEntries) {
    zipEntries[`word/media/${m.filename}`] = m.bytes;
  }

  const zipped = zipSync(zipEntries, { level: 6 });
  return {
    blob: new Blob([zipped], { type: DOCX_MIME }),
    imageCount: mediaEntries.length,
    title: docTitle,
  };
}

/* ==================== LEGACY .DOC FALLBACK EXTRACTOR ==================== */

const NOISE_OLE_RE = /^(Root Entry|WordDocument|[01]Table|Data|CompObj|SummaryInformation|DocumentSummaryInformation|MsoDataStore|Macros|VBA|Microsoft Word|Normal\.dot|Times New Roman|Arial|Courier New|Calibri|Cambria|Symbol|Wingdings)$/i;

function isPrintableU16Code(code) {
  if (code === 0x09 || code === 0x0a || code === 0x0d) return true;
  if (code >= 0x20 && code <= 0x7e) return true;
  if (code >= 0xa0 && code <= 0x024f) return true; // Latin-1 / Extended
  if (code >= 0x0370 && code <= 0x03ff) return true; // Greek
  if (code >= 0x0400 && code <= 0x04ff) return true; // Cyrillic
  if (code >= 0x2000 && code <= 0x206f) return true; // Punctuation (quotes, dashes, ellipsis)
  if (code === 0x20ac) return true; // Euro sign
  return false;
}

function extractBinaryDocText(u8) {
  // 1) Scan UTF-16LE runs (standard Word 97-2003 text storage)
  const utf16Runs = [];
  for (const phase of [0, 1]) {
    let cur = '';
    for (let i = phase; i + 1 < u8.length; i += 2) {
      const code = u8[i] | (u8[i + 1] << 8);
      if (isPrintableU16Code(code)) {
        cur += code === 0x0d ? '\n' : String.fromCharCode(code);
      } else {
        if (cur.trim().length >= 4) utf16Runs.push(cur);
        cur = '';
      }
    }
    if (cur.trim().length >= 4) utf16Runs.push(cur);
    if (utf16Runs.join('').length > 80) break;
  }

  let candidate = utf16Runs
    .map((s) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ').trim())
    .filter((s) => s.length >= 4 && !NOISE_OLE_RE.test(s) && /[\p{L}\d]{2,}/u.test(s))
    .join('\n');

  // 2) Fallback: Windows-1252/1253 / ASCII runs (Word 6.0 or ANSI .doc)
  if (candidate.replace(/\s+/g, '').length < 32) {
    let cur = '';
    const ansiRuns = [];
    for (let i = 0; i < u8.length; i++) {
      const b = u8[i];
      if ((b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d || b >= 0xc0) {
        cur += b === 0x0d ? '\n' : String.fromCharCode(b);
      } else {
        if (cur.trim().length >= 5) ansiRuns.push(cur);
        cur = '';
      }
    }
    if (cur.trim().length >= 5) ansiRuns.push(cur);
    candidate = ansiRuns
      .map((s) => s.trim())
      .filter((s) => s.length >= 5 && !NOISE_OLE_RE.test(s) && /[A-Za-z0-9]{3,}/.test(s))
      .join('\n');
  }

  const lines = candidate
    .split(/\r?\n+/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l, idx, arr) => l && !NOISE_OLE_RE.test(l) && l !== arr[idx - 1]);

  if (!lines.length) {
    return '<p><i>(Legacy .doc file contained no readable text or uses unsupported binary compression. Save or convert to .docx or .rtf for full formatting.)</i></p>';
  }
  return lines.map((l) => `<p>${escHtml(l)}</p>`).join('');
}

/**
 * Simple, safe in-memory fallback loader for legacy .doc files (never freezes WinBox).
 * Handles misnamed .docx (ZIP), .rtf-disguised .doc, HTML .doc, and binary OLE2 .doc text extraction.
 */
export async function importLegacyDocFromBlob(blob, filename = 'Document.doc') {
  const buf = await blob.arrayBuffer();
  const u8 = new Uint8Array(buf);

  // Misnamed .docx (ZIP signature PK\x03\x04)
  if (u8.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 0x03 && u8[3] === 0x04) {
    const res = importDocxBuffer(u8, filename);
    return { ...res, mode: 'docx' };
  }

  // Head probe for RTF or HTML saved with .doc extension
  const head = new TextDecoder('utf-8', { fatal: false }).decode(u8.subarray(0, Math.min(u8.length, 512))).trimStart();
  if (head.startsWith('{\\rtf')) {
    const fullText = new TextDecoder('windows-1252', { fatal: false }).decode(u8);
    return { html: rtfToHtml(fullText), mode: 'rtf', imageCount: 0 };
  }
  if (/^(<!doctype|<html|<w:worddocument|<xml)/i.test(head)) {
    const fullHtml = new TextDecoder('utf-8', { fatal: false }).decode(u8);
    return { html: sanitizeHtmlForEditor(fullHtml), mode: 'html', imageCount: 0 };
  }

  // Classic binary MS Word .doc -> safe bounded text extraction (cap scan at 6 MB so WinBox never stalls)
  const slice = u8.length > 6 * 1024 * 1024 ? u8.subarray(0, 6 * 1024 * 1024) : u8;
  const html = extractBinaryDocText(slice);
  return { html: sanitizeHtmlForEditor(html), mode: 'binary-doc-fallback', imageCount: 0 };
}
