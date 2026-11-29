// Modular, lazy-loaded ODF (.odt OpenDocument Text) read & write engine
// Built directly for WinBox WordPad / Word 95 contentEditable editor (zero TipTap, 100% local in-memory).
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { sanitizeHtmlForEditor } from './rtf.js';

export const ODT_MIME = 'application/vnd.oasis.opendocument.text';
export const MAX_EXPORT_IMG_WIDTH = 580;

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
    getText(path) {
      const b = map.get(normalizeZipPath(path).toLowerCase())?.data;
      return b ? new TextDecoder('utf-8').decode(b) : null;
    },
    resolve(href) {
      const clean = String(href || '').replace(/^\.\//, '').split('?')[0].split('#')[0];
      if (!clean) return null;
      const norm = normalizeZipPath(clean).toLowerCase();
      return map.get(norm) || map.get(`pictures/${norm.split('/').pop()}`) || null;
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

function getAttr(el, localName) {
  if (!el || !el.attributes) return null;
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if (a.localName === localName || a.name === localName) return a.value;
  }
  return null;
}

function parseLenToPx(raw) {
  if (!raw) return null;
  const m = String(raw).trim().match(/^(-?[\d.]+)\s*(cm|mm|in|pt|pc|px)?$/i);
  if (!m) return null;
  const v = parseFloat(m[1]);
  if (Number.isNaN(v)) return null;
  const u = (m[2] || 'px').toLowerCase();
  if (u === 'in') return v * 96;
  if (u === 'cm') return v * 37.7952756;
  if (u === 'mm') return v * 3.77952756;
  if (u === 'pt') return v * (96 / 72);
  if (u === 'pc') return v * 16;
  return v;
}

function parseLenToPt(raw) {
  if (!raw) return null;
  const m = String(raw).trim().match(/^([\d.]+)\s*(pt|px|cm|mm|in)?$/i);
  if (!m) return null;
  const v = parseFloat(m[1]);
  if (Number.isNaN(v) || v <= 0) return null;
  const u = (m[2] || 'pt').toLowerCase();
  if (u === 'pt') return Math.round(v * 10) / 10;
  if (u === 'px') return Math.round(v * 0.75 * 10) / 10;
  if (u === 'in') return Math.round(v * 72 * 10) / 10;
  if (u === 'cm') return Math.round(v * 28.3465 * 10) / 10;
  if (u === 'mm') return Math.round(v * 2.83465 * 10) / 10;
  return null;
}

function parseHexColor(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s || s === 'transparent' || s === 'inherit' || s === 'none') return null;
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  const rgb = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (rgb) {
    if (rgb[4] != null && parseFloat(rgb[4]) === 0) return null;
    return '#' + [rgb[1], rgb[2], rgb[3]]
      .map((n) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0'))
      .join('');
  }
  const named = {
    black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
    yellow: '#ffff00', navy: '#000080', teal: '#008080', maroon: '#800000', purple: '#800080',
    gray: '#808080', grey: '#808080', silver: '#c0c0c0', orange: '#ffa500', cyan: '#00ffff',
  };
  return named[s.toLowerCase()] || null;
}

function colorToHexWithHash(raw) {
  return parseHexColor(raw);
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

function extractOdfTextProps(tpEl) {
  if (!tpEl) return {};
  const out = {};
  const fw = getAttr(tpEl, 'font-weight');
  if (fw && (fw === 'bold' || parseInt(fw, 10) >= 600)) out.bold = true;
  const fs = getAttr(tpEl, 'font-style');
  if (fs === 'italic' || fs === 'oblique') out.italic = true;
  const ul = getAttr(tpEl, 'text-underline-style');
  if (ul && ul !== 'none') out.underline = true;
  const lt = getAttr(tpEl, 'text-line-through-style');
  if (lt && lt !== 'none') out.strike = true;

  const col = parseHexColor(getAttr(tpEl, 'color'));
  if (col) out.color = col;
  const bg = parseHexColor(getAttr(tpEl, 'background-color'));
  if (bg && bg !== '#ffffff') out.bgColor = bg;

  const sz = parseLenToPt(getAttr(tpEl, 'font-size'));
  if (sz) out.fontSizePt = Math.max(6, Math.min(72, sz));

  const fn = getAttr(tpEl, 'font-name') || getAttr(tpEl, 'font-family');
  if (fn) out.fontFamily = fn.split(',')[0].replace(/['"]/g, '').trim();
  return out;
}

function extractOdfParaProps(ppEl) {
  if (!ppEl) return {};
  const out = {};
  const ta = (getAttr(ppEl, 'text-align') || '').toLowerCase();
  const mapAlign = { left: 'left', start: 'left', center: 'center', right: 'right', end: 'right', justify: 'justify' };
  if (mapAlign[ta]) out.align = mapAlign[ta];

  const ml = parseLenToPx(getAttr(ppEl, 'margin-left'));
  if (ml != null && ml > 0) out.marginLeft = Math.min(360, Math.round(ml));
  const mr = parseLenToPx(getAttr(ppEl, 'margin-right'));
  if (mr != null && mr > 0) out.marginRight = Math.min(360, Math.round(mr));

  const bg = parseHexColor(getAttr(ppEl, 'background-color'));
  if (bg && bg !== '#ffffff') out.bgColor = bg;
  return out;
}

function extractOdfGraphicAlign(gpEl) {
  if (!gpEl) return null;
  const hp = (getAttr(gpEl, 'horizontal-pos') || '').toLowerCase();
  if (hp === 'left' || hp === 'center' || hp === 'right') return hp;
  if (hp === 'from-left') {
    const ml = parseLenToPx(getAttr(gpEl, 'margin-left'));
    if (ml != null) {
      if (ml >= 230) return 'right';
      if (ml >= 90) return 'center';
      if (ml >= 0) return 'left';
    }
  }
  return null;
}

function collectOdfStyles(xmlDocs) {
  const styles = new Map();
  const listStyles = new Map();
  let defaultText = {};
  let defaultPara = {};

  const ingestContainer = (container) => {
    if (!container) return;
    for (const defSt of directChildren(container, 'default-style')) {
      const fam = getAttr(defSt, 'family');
      if (fam === 'paragraph') {
        defaultPara = { ...defaultPara, ...extractOdfParaProps(directChild(defSt, 'paragraph-properties')) };
        defaultText = { ...defaultText, ...extractOdfTextProps(directChild(defSt, 'text-properties')) };
      } else if (fam === 'text') {
        defaultText = { ...defaultText, ...extractOdfTextProps(directChild(defSt, 'text-properties')) };
      }
    }

    for (const st of directChildren(container, 'style')) {
      const name = getAttr(st, 'name');
      if (!name) continue;
      const parent = getAttr(st, 'parent-style-name') || null;
      const fam = getAttr(st, 'family') || 'paragraph';
      const para = extractOdfParaProps(directChild(st, 'paragraph-properties'));
      const text = extractOdfTextProps(directChild(st, 'text-properties'));
      const gProps = directChild(st, 'graphic-properties');
      const imgAlign = extractOdfGraphicAlign(gProps);
      const tcProps = directChild(st, 'table-cell-properties');
      const cellBg = tcProps ? parseHexColor(getAttr(tcProps, 'background-color')) : null;
      styles.set(name, { name, fam, parent, para, text, imgAlign, cellBg });
    }

    for (const ls of directChildren(container, 'list-style')) {
      const name = getAttr(ls, 'name');
      if (!name) continue;
      const numLvl = directChild(ls, 'list-level-style-number');
      const bullLvl = directChild(ls, 'list-level-style-bullet');
      listStyles.set(name, numLvl && !bullLvl ? 'ol' : 'ul');
    }
  };

  for (const doc of xmlDocs) {
    if (!doc) continue;
    ingestContainer(directChild(doc.documentElement, 'styles'));
    ingestContainer(directChild(doc.documentElement, 'automatic-styles'));
  }

  const resolveStyle = (styleName) => {
    if (!styleName) return { para: { ...defaultPara }, text: { ...defaultText }, imgAlign: null, cellBg: null };
    const chain = [];
    const seen = new Set();
    let cur = styleName;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const entry = styles.get(cur);
      if (!entry) break;
      chain.unshift(entry);
      cur = entry.parent;
    }
    const para = { ...defaultPara };
    const text = { ...defaultText };
    let imgAlign = null;
    let cellBg = null;
    for (const item of chain) {
      Object.assign(para, item.para);
      Object.assign(text, item.text);
      if (item.imgAlign) imgAlign = item.imgAlign;
      if (item.cellBg) cellBg = item.cellBg;
    }
    return { para, text, imgAlign, cellBg };
  };

  return { resolveStyle, listStyles };
}

function wrapInlineTextHtml(rawText, props = {}) {
  const escaped = escHtml(rawText);
  if (!escaped) return '';
  const spanStyles = [];
  if (props.fontFamily) spanStyles.push(`font-family:${escHtml(props.fontFamily)}`);
  if (props.fontSizePt) spanStyles.push(`font-size:${props.fontSizePt}pt`);
  if (props.color) spanStyles.push(`color:${props.color}`);
  if (props.bgColor) spanStyles.push(`background-color:${props.bgColor}`);

  let html = spanStyles.length ? `<span style="${spanStyles.join(';')}">${escaped}</span>` : escaped;
  if (props.strike) html = `<s>${html}</s>`;
  if (props.underline) html = `<u>${html}</u>`;
  if (props.italic) html = `<i>${html}</i>`;
  if (props.bold) html = `<b>${html}</b>`;
  return html;
}

function renderOdfInline(node, ctx, inheritedText, metaOut) {
  const { zip, resolveStyle } = ctx;
  const out = [];

  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 3) {
      if (c.nodeValue) out.push(wrapInlineTextHtml(c.nodeValue, inheritedText));
      continue;
    }
    if (c.nodeType !== 1) continue;
    const ln = c.localName;

    if (ln === 's') {
      const cnt = Math.max(1, Math.min(32, parseInt(getAttr(c, 'c') || '1', 10)));
      out.push(wrapInlineTextHtml(cnt > 1 ? '\u00a0'.repeat(cnt) : ' ', inheritedText));
    } else if (ln === 'tab') {
      out.push('&nbsp;&nbsp;&nbsp;&nbsp;');
    } else if (ln === 'line-break') {
      out.push('<br>');
    } else if (ln === 'span') {
      const stName = getAttr(c, 'style-name');
      const resolved = stName ? resolveStyle(stName).text : {};
      out.push(renderOdfInline(c, ctx, { ...inheritedText, ...resolved }, metaOut));
    } else if (ln === 'a') {
      const href = (getAttr(c, 'href') || '').trim();
      const inner = renderOdfInline(c, ctx, inheritedText, metaOut);
      if (inner) {
        if (/^(https?:|mailto:|#)/i.test(href)) {
          out.push(`<a href="${escHtml(href)}">${inner}</a>`);
        } else {
          out.push(inner);
        }
      }
    } else if (ln === 'frame') {
      const imgEl = directChild(c, 'image');
      const href = imgEl ? getAttr(imgEl, 'href') : null;
      const hit = href && zip ? zip.resolve(href) : null;
      if (hit) {
        const ext = (hit.origPath.split('.').pop() || 'png').toLowerCase();
        const mime = IMG_MIMES[ext] || 'image/png';
        const dataUri = `data:${mime};base64,${uint8ToBase64(hit.data)}`;
        const fname = hit.origPath.split('/').pop() || 'image.png';

        const frameStyleName = getAttr(c, 'style-name');
        const frameResolved = frameStyleName ? resolveStyle(frameStyleName) : null;
        let imgAlign = frameResolved?.imgAlign || null;
        if (!imgAlign) {
          const xPx = parseLenToPx(getAttr(c, 'x'));
          if (xPx != null) {
            if (xPx >= 230) imgAlign = 'right';
            else if (xPx >= 90) imgAlign = 'center';
            else if (xPx >= 0) imgAlign = 'left';
          }
        }
        if (imgAlign && metaOut && !metaOut.imgAlign) metaOut.imgAlign = imgAlign;

        const wPx = parseLenToPx(getAttr(c, 'width'));
        const style = wPx && wPx > 0
          ? `width:${Math.max(16, Math.min(620, Math.round(wPx)))}px;max-width:100%;height:auto;`
          : 'max-width:100%;height:auto;';
        out.push(`<img src="${dataUri}" alt="${escHtml(fname)}" data-filename="${escHtml(fname)}" style="${style}" />`);
        if (metaOut) metaOut.imageCount++;
      } else {
        // Fallback if frame holds a text-box
        const tb = directChild(c, 'text-box');
        if (tb) out.push(renderOdfBlocks(directChildren(tb), ctx).html);
      }
    } else {
      out.push(renderOdfInline(c, ctx, inheritedText, metaOut));
    }
  }

  return out.join('');
}

function renderOdfBlocks(elements, ctx) {
  const { resolveStyle, listStyles } = ctx;
  const out = [];
  let imageCount = 0;
  let paragraphCount = 0;
  let tableCount = 0;

  const renderPara = (el, overrideTag = null) => {
    const stName = getAttr(el, 'style-name');
    const resolved = resolveStyle(stName);
    let tag = overrideTag || 'p';
    if (!overrideTag && el.localName === 'h') {
      const lvl = Math.max(1, Math.min(3, parseInt(getAttr(el, 'outline-level') || '1', 10)));
      tag = `h${lvl}`;
    } else if (!overrideTag && stName && /quote/i.test(stName)) {
      tag = 'blockquote';
    }

    const meta = { imgAlign: null, imageCount: 0 };
    const inner = renderOdfInline(el, ctx, resolved.text, meta) || '<br>';
    imageCount += meta.imageCount;
    paragraphCount++;

    const blkStyles = [];
    const effectiveAlign = resolved.para.align || meta.imgAlign;
    if (effectiveAlign && effectiveAlign !== 'left') {
      blkStyles.push(`text-align:${effectiveAlign}`);
    } else if (meta.imgAlign === 'left' && !resolved.para.align) {
      blkStyles.push('text-align:left');
    }
    if (tag !== 'li') {
      if (resolved.para.marginLeft) blkStyles.push(`margin-left:${resolved.para.marginLeft}px`);
      if (resolved.para.marginRight) blkStyles.push(`margin-right:${resolved.para.marginRight}px`);
    }
    if (resolved.para.bgColor) blkStyles.push(`background-color:${resolved.para.bgColor}`);

    const stAttr = blkStyles.length ? ` style="${blkStyles.join(';')}"` : '';
    return `<${tag}${stAttr}>${inner}</${tag}>`;
  };

  const renderList = (listEl, inheritedType = 'ul') => {
    const stName = getAttr(listEl, 'style-name');
    const listTag = (stName && listStyles.get(stName)) || inheritedType;
    const items = [];
    for (const li of directChildren(listEl, 'list-item')) {
      const liParts = [];
      for (const ch of directChildren(li)) {
        if (ch.localName === 'p' || ch.localName === 'h') {
          liParts.push(renderPara(ch, items.length === 0 && directChildren(li).length === 1 ? 'li' : null));
        } else if (ch.localName === 'list') {
          liParts.push(renderList(ch, listTag));
        }
      }
      if (liParts.length === 1 && liParts[0].startsWith('<li')) {
        items.push(liParts[0]);
      } else {
        const cleaned = liParts.map((h) => h.replace(/^<p\b[^>]*>|<\/p>$/g, '')).join('<br>');
        items.push(`<li>${cleaned || '<br>'}</li>`);
      }
    }
    return items.length ? `<${listTag}>${items.join('')}</${listTag}>` : '';
  };

  const renderTable = (tblEl) => {
    const rows = [];
    const allRows = [];
    for (const ch of directChildren(tblEl)) {
      if (ch.localName === 'table-row') allRows.push(ch);
      else if (ch.localName === 'table-header-rows') {
        for (const hr of directChildren(ch, 'table-row')) allRows.push(hr);
      }
    }
    for (const tr of allRows) {
      const cells = [];
      for (const tc of directChildren(tr)) {
        if (tc.localName !== 'table-cell') continue;
        const span = Math.max(1, parseInt(getAttr(tc, 'number-columns-spanned') || '1', 10));
        const stName = getAttr(tc, 'style-name');
        const cellBg = stName ? resolveStyle(stName).cellBg : null;
        const inner = renderOdfBlocks(directChildren(tc), ctx);
        imageCount += inner.imageCount;
        const attrs = [
          span > 1 ? `colspan="${span}"` : '',
          cellBg ? `style="background-color:${cellBg}"` : '',
        ].filter(Boolean).join(' ');
        cells.push(`<td${attrs ? ' ' + attrs : ''}>${inner.html || '<br>'}</td>`);
      }
      if (cells.length) rows.push(`<tr>${cells.join('')}</tr>`);
    }
    if (!rows.length) return '';
    tableCount++;
    return `<table><tbody>${rows.join('')}</tbody></table>`;
  };

  for (const el of elements) {
    const ln = el.localName;
    if (ln === 'p' || ln === 'h') out.push(renderPara(el));
    else if (ln === 'list') out.push(renderList(el));
    else if (ln === 'table') out.push(renderTable(el));
    else if (ln === 'section') {
      const sec = renderOdfBlocks(directChildren(el), ctx);
      out.push(sec.html);
      imageCount += sec.imageCount;
      paragraphCount += sec.paragraphCount;
      tableCount += sec.tableCount;
    }
  }

  return { html: out.join(''), imageCount, paragraphCount, tableCount };
}

/**
 * Import an .odt (OpenDocument Text) buffer 100% locally in memory.
 * Maps draw:image Pictures/* assets to base64 data URIs and preserves text, styles, lists, tables, and image L/C/R alignment.
 */
export function importOdtBuffer(buffer, filename = 'Document.odt') {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  // Also support Flat XML OpenDocument (.fodt / plain XML) seamlessly
  const head = new TextDecoder('utf-8', { fatal: false }).decode(u8.subarray(0, Math.min(u8.length, 256))).trimStart();
  if (head.startsWith('<?xml') || head.startsWith('<office:document')) {
    const doc = parseXml(new TextDecoder('utf-8').decode(u8));
    if (!doc) throw new Error(`Could not parse ODF XML in "${filename}".`);
    const { resolveStyle, listStyles } = collectOdfStyles([doc]);
    const body = directChild(doc.documentElement, 'body');
    const textEl = body ? directChild(body, 'text') : null;
    if (!textEl) throw new Error(`Missing office:text in "${filename}".`);
    const rendered = renderOdfBlocks(directChildren(textEl), { zip: null, resolveStyle, listStyles });
    return {
      html: sanitizeHtmlForEditor(rendered.html),
      imageCount: rendered.imageCount,
      paragraphCount: rendered.paragraphCount,
      tableCount: rendered.tableCount,
    };
  }

  const files = unzipSync(u8);
  const zip = createZipLookup(files);
  const contentText = zip.getText('content.xml');
  if (!contentText) {
    throw new Error(`"${filename}" is not a valid .odt archive (missing content.xml).`);
  }
  const contentDoc = parseXml(contentText);
  if (!contentDoc) {
    throw new Error(`Could not parse content.xml in "${filename}".`);
  }
  const stylesDoc = parseXml(zip.getText('styles.xml'));

  const { resolveStyle, listStyles } = collectOdfStyles([stylesDoc, contentDoc]);
  const body = directChild(contentDoc.documentElement, 'body');
  const textEl = body ? directChild(body, 'text') : null;
  if (!textEl) {
    throw new Error(`Missing office:text inside "${filename}".`);
  }

  const rendered = renderOdfBlocks(directChildren(textEl), { zip, resolveStyle, listStyles });
  return {
    html: sanitizeHtmlForEditor(rendered.html),
    imageCount: rendered.imageCount,
    paragraphCount: rendered.paragraphCount,
    tableCount: rendered.tableCount,
  };
}

export async function importOdtFromBlob(blob, filename = 'Document.odt') {
  const buf = await blob.arrayBuffer();
  return importOdtBuffer(buf, filename);
}

/* ==================== EXPORT TO .ODT (100% LOCAL) ==================== */

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = src;
  });
}

async function resolveAndResizeImageForOdt(imgEl, idx) {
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
    widthPt: (natW * 0.75).toFixed(2) + 'pt',
    heightPt: (natH * 0.75).toFixed(2) + 'pt',
  };
}

function detectDomImgAlign(imgEl) {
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
}

/**
 * Export WordPad / Word 95 DOM HTML to a standard OpenDocument (.odt) Blob 100% locally.
 * Constrains image widths up to 580px (preserving aspect ratio) and preserves L / Center / R image alignment.
 */
export async function exportHtmlToOdt(bodyHtml, docTitle = 'Document') {
  const dom = new DOMParser().parseFromString(bodyHtml || '<p><br></p>', 'text/html');
  const mediaEntries = [];
  const imgDataByEl = new Map();

  const imgEls = [...dom.body.querySelectorAll('img')];
  for (let i = 0; i < imgEls.length; i++) {
    const resolved = await resolveAndResizeImageForOdt(imgEls[i], mediaEntries.length + 1);
    if (resolved) {
      mediaEntries.push(resolved);
      imgDataByEl.set(imgEls[i], resolved);
    }
  }

  const autoStyles = [];
  const paraStyleCache = new Map();
  const textStyleCache = new Map();
  const cellStyleCache = new Map();
  let nextFrameId = 1;

  const getParaStyleName = ({ parentStyle = 'Standard', align = '', marginLeft = 0, marginRight = 0, bgColor = null }) => {
    const key = `${parentStyle}|${align}|${marginLeft}|${marginRight}|${bgColor || ''}`;
    if (paraStyleCache.has(key)) return paraStyleCache.get(key);
    const props = [];
    if (align) props.push(`fo:text-align="${align}"`);
    if (marginLeft > 0) props.push(`fo:margin-left="${(marginLeft * 0.75).toFixed(2)}pt"`);
    if (marginRight > 0) props.push(`fo:margin-right="${(marginRight * 0.75).toFixed(2)}pt"`);
    if (bgColor) props.push(`fo:background-color="${bgColor}"`);
    if (!props.length && parentStyle === 'Standard') return 'Standard';
    const name = `P${paraStyleCache.size + 1}`;
    paraStyleCache.set(key, name);
    autoStyles.push(
      `<style:style style:name="${name}" style:family="paragraph" style:parent-style-name="${escXml(parentStyle)}">` +
      (props.length ? `<style:paragraph-properties ${props.join(' ')}/>` : '') +
      `</style:style>`,
    );
    return name;
  };

  const getTextStyleName = (fmt) => {
    const props = [];
    if (fmt.bold) props.push('fo:font-weight="bold"');
    if (fmt.italic) props.push('fo:font-style="italic"');
    if (fmt.underline) props.push('style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"');
    if (fmt.strike) props.push('style:text-line-through-style="solid"');
    if (fmt.color) props.push(`fo:color="${fmt.color}"`);
    if (fmt.bgColor) props.push(`fo:background-color="${fmt.bgColor}"`);
    if (fmt.fontSizePt) props.push(`fo:font-size="${fmt.fontSizePt}pt"`);
    if (fmt.fontFamily) props.push(`fo:font-family="${escXml(fmt.fontFamily)}"`);
    if (!props.length) return null;
    const key = props.join(' ');
    if (textStyleCache.has(key)) return textStyleCache.get(key);
    const name = `T${textStyleCache.size + 1}`;
    textStyleCache.set(key, name);
    autoStyles.push(
      `<style:style style:name="${name}" style:family="text"><style:text-properties ${key}/></style:style>`,
    );
    return name;
  };

  const getCellStyleName = (bgColor) => {
    const key = bgColor || 'plain';
    if (cellStyleCache.has(key)) return cellStyleCache.get(key);
    const name = `Cell${cellStyleCache.size + 1}`;
    cellStyleCache.set(key, name);
    const bgAttr = bgColor ? ` fo:background-color="${bgColor}"` : '';
    autoStyles.push(
      `<style:style style:name="${name}" style:family="table-cell">` +
      `<style:table-cell-properties fo:padding="3pt" fo:border="0.5pt solid #808080"${bgAttr}/>` +
      `</style:style>`,
    );
    return name;
  };

  const encodeTextRuns = (txt) => {
    let res = '';
    let i = 0;
    while (i < txt.length) {
      const ch = txt[i];
      if (ch === '\n') {
        res += '<text:line-break/>';
        i++;
      } else if (ch === '\t') {
        res += '<text:tab/>';
        i++;
      } else if (ch === ' ' && (i === 0 || txt[i - 1] === ' ')) {
        let count = 0;
        while (i < txt.length && txt[i] === ' ') { count++; i++; }
        res += count === 1 ? '<text:s/>' : `<text:s text:c="${count}"/>`;
      } else {
        let j = i;
        while (j < txt.length && txt[j] !== '\n' && txt[j] !== '\t' && !(txt[j] === ' ' && txt[j - 1] === ' ')) {
          j++;
        }
        res += escXml(txt.slice(i, j));
        i = j;
      }
    }
    return res;
  };

  const collectInline = (node, fmt, out, paraAlignFallback = null) => {
    if (node.nodeType === 3) {
      const txt = node.nodeValue || '';
      if (!txt) return;
      const encoded = encodeTextRuns(txt);
      const tName = getTextStyleName(fmt);
      out.push(tName ? `<text:span text:style-name="${tName}">${encoded}</text:span>` : encoded);
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();

    if (tag === 'br') {
      if (node.parentElement && node.parentElement.childNodes.length === 1) return;
      out.push('<text:line-break/>');
      return;
    }
    if (tag === 'img') {
      const info = imgDataByEl.get(node);
      if (info) {
        const align = detectDomImgAlign(node) || paraAlignFallback || 'left';
        const gName = align === 'center' ? 'G_center' : align === 'right' ? 'G_right' : 'G_left';
        const idNum = nextFrameId++;
        out.push(
          `<draw:frame draw:style-name="${gName}" draw:name="Image${idNum}" text:anchor-type="as-char" svg:width="${info.widthPt}" svg:height="${info.heightPt}">` +
          `<draw:image xlink:href="Pictures/${escXml(info.filename)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>` +
          `</draw:frame>`,
        );
      }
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
      if (node.getAttribute('color')) next.color = colorToHexWithHash(node.getAttribute('color')) || next.color;
    }

    const st = node.style;
    if (st) {
      if (st.fontWeight === 'bold' || +st.fontWeight >= 600) next.bold = true;
      if (st.fontStyle === 'italic') next.italic = true;
      if (st.textDecoration?.includes('underline')) next.underline = true;
      if (st.textDecoration?.includes('line-through')) next.strike = true;
      if (st.fontFamily) next.fontFamily = st.fontFamily.split(',')[0].replace(/['"]/g, '').trim();
      if (st.fontSize) next.fontSizePt = ptFromCss(st.fontSize) || next.fontSizePt;
      if (st.color) next.color = colorToHexWithHash(st.color) || next.color;
      if (st.backgroundColor) next.bgColor = colorToHexWithHash(st.backgroundColor) || next.bgColor;
    }

    if (tag === 'a') {
      const href = (node.getAttribute('href') || '').trim();
      if (/^(https?:|mailto:)/i.test(href)) {
        const inner = [];
        const linkFmt = { ...next, color: next.color || '#0000ff', underline: true };
        for (const ch of node.childNodes) collectInline(ch, linkFmt, inner, paraAlignFallback);
        if (inner.length) out.push(`<text:a xlink:type="simple" xlink:href="${escXml(href)}">${inner.join('')}</text:a>`);
        return;
      }
    }

    for (const ch of node.childNodes) collectInline(ch, next, out, paraAlignFallback);
  };

  const emitPara = (el, inList = false) => {
    const tag = el.tagName ? el.tagName.toLowerCase() : 'p';
    const st = el.style;

    let parentStyle = 'Standard';
    let baseFmt = {};
    if (tag === 'h1') { parentStyle = 'Heading_20_1'; baseFmt = { bold: true, fontSizePt: 18 }; }
    else if (tag === 'h2') { parentStyle = 'Heading_20_2'; baseFmt = { bold: true, fontSizePt: 14 }; }
    else if (tag === 'h3') { parentStyle = 'Heading_20_3'; baseFmt = { bold: true, fontSizePt: 12 }; }
    else if (tag === 'blockquote') { parentStyle = 'Quotations'; }

    let alignRaw = (st?.textAlign || el.getAttribute?.('align') || '').toLowerCase();
    if (!alignRaw) {
      const childImg = el.querySelector?.('img');
      alignRaw = detectDomImgAlign(childImg) || '';
    }
    const alignMap = { left: 'start', center: 'center', right: 'end', justify: 'justify' };
    const imgAlignNorm = alignRaw === 'left' || alignRaw === 'center' || alignRaw === 'right' ? alignRaw : null;

    const mlPx = inList ? 0 : Math.max(0, Math.round(parseFloat(st?.marginLeft || '0') || 0));
    const mrPx = inList ? 0 : Math.max(0, Math.round(parseFloat(st?.marginRight || '0') || 0));
    const bgHex = colorToHexWithHash(st?.backgroundColor);

    const pStyleName = getParaStyleName({
      parentStyle,
      align: alignMap[alignRaw] || '',
      marginLeft: mlPx,
      marginRight: mrPx,
      bgColor: bgHex,
    });

    const runs = [];
    for (const ch of el.childNodes) collectInline(ch, baseFmt, runs, imgAlignNorm);
    const inner = runs.join('');

    if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
      const lvl = tag[1];
      return `<text:h text:style-name="${pStyleName}" text:outline-level="${lvl}">${inner}</text:h>`;
    }
    return `<text:p text:style-name="${pStyleName}">${inner}</text:p>`;
  };

  const bodyParts = [];
  const walkBlock = (node) => {
    if (node.nodeType === 3) {
      if (node.nodeValue && node.nodeValue.trim()) {
        bodyParts.push(`<text:p text:style-name="Standard">${encodeTextRuns(node.nodeValue)}</text:p>`);
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();

    if (tag === 'ul' || tag === 'ol') {
      const lsName = tag === 'ol' ? 'L_num' : 'L_bullet';
      const items = [...node.children]
        .filter((c) => c.tagName === 'LI')
        .map((li) => `<text:list-item>${emitPara(li, true)}</text:list-item>`)
        .join('');
      if (items) bodyParts.push(`<text:list text:style-name="${lsName}">${items}</text:list>`);
      return;
    }

    if (tag === 'hr') {
      bodyParts.push('<text:p text:style-name="Standard">----------------------------------------</text:p>');
      return;
    }

    if (tag === 'table') {
      const trs = [...node.querySelectorAll(':scope > tr, :scope > tbody > tr, :scope > thead > tr')];
      if (!trs.length) return;
      const maxCols = Math.max(1, ...trs.map((r) => [...r.children].filter((c) => c.tagName === 'TD' || c.tagName === 'TH').length));
      const colsXml = '<table:table-column/>'.repeat(maxCols);
      const rowsXml = trs.map((tr) => {
        const tds = [...tr.children].filter((c) => c.tagName === 'TD' || c.tagName === 'TH');
        const cellsXml = tds.map((td) => {
          const span = Math.max(1, parseInt(td.getAttribute('colspan') || '1', 10));
          const bg = colorToHexWithHash(td.style?.backgroundColor) || (td.tagName === 'TH' ? '#e8e8e8' : null);
          const cStyle = getCellStyleName(bg);
          const spanAttr = span > 1 ? ` table:number-columns-spanned="${span}"` : '';
          const covered = span > 1 ? '<table:covered-table-cell/>'.repeat(span - 1) : '';
          const innerBlocks = [];
          const hasBlocks = [...td.children].some((ch) => ['P', 'DIV', 'H1', 'H2', 'H3', 'UL', 'OL'].includes(ch.tagName));
          if (hasBlocks) {
            for (const ch of td.childNodes) {
              if (ch.nodeType === 1 && ['P', 'DIV', 'H1', 'H2', 'H3'].includes(ch.tagName)) innerBlocks.push(emitPara(ch));
              else if (ch.nodeType === 1 && (ch.tagName === 'UL' || ch.tagName === 'OL')) {
                const lsName = ch.tagName === 'OL' ? 'L_num' : 'L_bullet';
                const items = [...ch.children]
                  .filter((c) => c.tagName === 'LI')
                  .map((li) => `<text:list-item>${emitPara(li, true)}</text:list-item>`)
                  .join('');
                if (items) innerBlocks.push(`<text:list text:style-name="${lsName}">${items}</text:list>`);
              } else if (ch.nodeType === 3 && ch.nodeValue?.trim()) {
                innerBlocks.push(`<text:p text:style-name="Standard">${encodeTextRuns(ch.nodeValue)}</text:p>`);
              }
            }
          } else {
            innerBlocks.push(emitPara(td));
          }
          return `<table:table-cell table:style-name="${cStyle}" office:value-type="string"${spanAttr}>${innerBlocks.join('')}</table:table-cell>${covered}`;
        }).join('');
        return `<table:table-row>${cellsXml}</table:table-row>`;
      }).join('');
      bodyParts.push(`<table:table table:name="Table1" table:style-name="TblStd">${colsXml}${rowsXml}</table:table>`);
      return;
    }

    if (tag === 'img') {
      const info = imgDataByEl.get(node);
      if (info) {
        const align = detectDomImgAlign(node) || 'left';
        const gName = align === 'center' ? 'G_center' : align === 'right' ? 'G_right' : 'G_left';
        const pStyle = getParaStyleName({ align: align === 'right' ? 'end' : align === 'center' ? 'center' : 'start' });
        const idNum = nextFrameId++;
        bodyParts.push(
          `<text:p text:style-name="${pStyle}">` +
          `<draw:frame draw:style-name="${gName}" draw:name="Image${idNum}" text:anchor-type="as-char" svg:width="${info.widthPt}" svg:height="${info.heightPt}">` +
          `<draw:image xlink:href="Pictures/${escXml(info.filename)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>` +
          `</draw:frame></text:p>`,
        );
      }
      return;
    }

    bodyParts.push(emitPara(node));
  };

  for (const ch of dom.body.childNodes) walkBlock(ch);
  if (!bodyParts.length) bodyParts.push('<text:p text:style-name="Standard"/>');

  const staticAutoStyles =
    `<style:style style:name="G_left" style:family="graphic" style:parent-style-name="Graphics"><style:graphic-properties style:horizontal-pos="left" style:horizontal-rel="paragraph" style:vertical-pos="top" style:vertical-rel="baseline"/></style:style>` +
    `<style:style style:name="G_center" style:family="graphic" style:parent-style-name="Graphics"><style:graphic-properties style:horizontal-pos="center" style:horizontal-rel="paragraph" style:vertical-pos="top" style:vertical-rel="baseline"/></style:style>` +
    `<style:style style:name="G_right" style:family="graphic" style:parent-style-name="Graphics"><style:graphic-properties style:horizontal-pos="right" style:horizontal-rel="paragraph" style:vertical-pos="top" style:vertical-rel="baseline"/></style:style>` +
    `<style:style style:name="TblStd" style:family="table"><style:table-properties table:align="margins"/></style:style>` +
    `<text:list-style style:name="L_bullet"><text:list-level-style-bullet text:level="1" text:bullet-char="•"><style:list-level-properties text:min-label-width="14pt" fo:margin-left="24pt"/></text:list-level-style-bullet></text:list-style>` +
    `<text:list-style style:name="L_num"><text:list-level-style-number text:level="1" style:num-format="1" style:num-suffix="."><style:list-level-properties text:min-label-width="14pt" fo:margin-left="24pt"/></text:list-level-style-number></text:list-style>`;

  const contentXml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<office:document-content ` +
    `xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ` +
    `xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ` +
    `xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ` +
    `xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ` +
    `xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ` +
    `xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" ` +
    `xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" ` +
    `office:version="1.2">` +
    `<office:automatic-styles>${staticAutoStyles}${autoStyles.join('')}</office:automatic-styles>` +
    `<office:body><office:text>${bodyParts.join('')}</office:text></office:body>` +
    `</office:document-content>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<office:document-styles ` +
    `xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ` +
    `xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ` +
    `xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" ` +
    `office:version="1.2">` +
    `<office:styles>` +
    `<style:default-style style:family="paragraph"><style:text-properties fo:font-family="Arial" fo:font-size="12pt"/></style:default-style>` +
    `<style:style style:name="Standard" style:family="paragraph"/>` +
    `<style:style style:name="Graphics" style:family="graphic"/>` +
    `<style:style style:name="Heading_20_1" style:display-name="Heading 1" style:family="paragraph" style:parent-style-name="Standard"><style:text-properties fo:font-weight="bold" fo:font-size="18pt"/></style:style>` +
    `<style:style style:name="Heading_20_2" style:display-name="Heading 2" style:family="paragraph" style:parent-style-name="Standard"><style:text-properties fo:font-weight="bold" fo:font-size="14pt"/></style:style>` +
    `<style:style style:name="Heading_20_3" style:display-name="Heading 3" style:family="paragraph" style:parent-style-name="Standard"><style:text-properties fo:font-weight="bold" fo:font-size="12pt"/></style:style>` +
    `<style:style style:name="Quotations" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="18pt"/><style:text-properties fo:font-style="italic" fo:color="#333333"/></style:style>` +
    `</office:styles>` +
    `</office:document-styles>`;

  const metaXml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" office:version="1.2">` +
    `<office:meta><dc:title>${escXml(docTitle)}</dc:title></office:meta>` +
    `</office:document-meta>`;

  const manifestEntries = [
    `<manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="${ODT_MIME}"/>`,
    `<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>`,
    `<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>`,
    `<manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>`,
    ...mediaEntries.map((m) => `<manifest:file-entry manifest:full-path="Pictures/${escXml(m.filename)}" manifest:media-type="${escXml(m.mime)}"/>`),
  ].join('');
  const manifestXml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">${manifestEntries}</manifest:manifest>`;

  // ODF spec: 'mimetype' MUST be first & uncompressed (level: 0)
  const zipEntries = Object.create(null);
  zipEntries['mimetype'] = [strToU8(ODT_MIME), { level: 0 }];
  zipEntries['META-INF/manifest.xml'] = strToU8(manifestXml);
  zipEntries['meta.xml'] = strToU8(metaXml);
  zipEntries['styles.xml'] = strToU8(stylesXml);
  zipEntries['content.xml'] = strToU8(contentXml);
  for (const m of mediaEntries) {
    zipEntries[`Pictures/${m.filename}`] = m.bytes;
  }

  const zipped = zipSync(zipEntries, { level: 6 });
  return {
    blob: new Blob([zipped], { type: ODT_MIME }),
    imageCount: mediaEntries.length,
    title: docTitle,
  };
}
