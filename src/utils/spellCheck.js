import {
  AMBIGUOUS_GRAMMAR_WORDS,
  buildIgnoreSet,
  buildKnownSet,
  buildKnownTargetsSet,
  findLocalSpellMatches,
  learnKnownWords,
} from './spellDictionaries.js';

export const SPELL_LANGUAGES = [
  { id: 'auto', label: 'Auto Detect' },
  { id: 'en-GB', label: 'English (UK)' },
  { id: 'en-US', label: 'English (US)' },
  { id: 'el', label: 'Ελληνικά (GR)' },
];

const API_URL = 'https://api.languagetool.org/v2/check';
const SCACHE_LS_KEY = 'win95.spell.scache.v1';
const MAX_CHUNK_CHARS = 2500;
const MAX_CHUNKS = 6;
const TIMEOUT_MS = 9000;
const CHUNK_CACHE_LIMIT = 24;
const SENTENCE_CACHE_LIMIT = 250;

const chunkCache = new Map();
const sentenceCache = new Map();
const inflightChunks = new Map();
let _scacheLoaded = false;
let rateLimitedUntil = 0;

function ensureSentenceCacheLoaded() {
  if (_scacheLoaded) return;
  _scacheLoaded = true;
  try {
    const raw = localStorage.getItem(SCACHE_LS_KEY);
    if (!raw) return;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return;
    for (const item of arr.slice(-SENTENCE_CACHE_LIMIT)) {
      if (item && typeof item.k === 'string' && Array.isArray(item.m)) {
        sentenceCache.set(item.k, {
          matches: item.m,
          detectedLang: typeof item.l === 'string' ? item.l : 'auto',
        });
      }
    }
  } catch { /* ignore */ }
}

function persistSentenceCache() {
  try {
    const entries = [];
    for (const [k, v] of sentenceCache.entries()) {
      entries.push({ k, m: v.matches || [], l: v.detectedLang || 'auto' });
    }
    localStorage.setItem(SCACHE_LS_KEY, JSON.stringify(entries.slice(-SENTENCE_CACHE_LIMIT)));
  } catch { /* ignore */ }
}

export function clearSpellCaches() {
  chunkCache.clear();
  sentenceCache.clear();
  _scacheLoaded = true;
  try {
    localStorage.removeItem(SCACHE_LS_KEY);
  } catch { /* ignore */ }
}

// --- Protected Code & Technical Vocabulary (Word-Bounded Allowlist) ---
const PROTECTED_VOCAB = new Set([
  // HTML
  'html', 'head', 'title', 'link', 'doctype', 'script', 'style', 'body', 'div', 'span',
  'ul', 'ol', 'li', 'img', 'image', 'form', 'input', 'button', 'textarea', 'select', 'option',
  'iframe', 'header', 'footer', 'section', 'article', 'nav', 'aside', 'main', 'table', 'tr', 'td',
  'th', 'thead', 'tbody', 'tfoot', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'hr', 'href', 'src',
  'alt', 'rel', 'target', 'blank', 'action', 'method', 'name', 'value', 'type', 'text', 'number',
  'email', 'password', 'checkbox', 'radio', 'placeholder', 'submit', 'class', 'id', 'data',
  'charset', 'viewport', 'content', 'lang', 'nbsp', 'amp', 'quot', 'copy',
  // CSS
  'css', 'hover', 'focus', 'active', 'color', 'background', 'font', 'family', 'size', 'weight',
  'padding', 'margin', 'border', 'display', 'position', 'opacity', 'gap', 'center', 'middle',
  'left', 'right', 'top', 'bottom', 'none', 'block', 'inline', 'flex', 'grid', 'row', 'column',
  'solid', 'bold', 'normal', 'italic', 'underline', 'hidden', 'visible', 'scroll', 'static',
  'relative', 'absolute', 'fixed', 'sticky', 'repeat', 'box', 'sizing', 'sans', 'serif',
  'important', 'root', 'calc', 'rgba', 'rgb', 'width', 'height', 'media', 'screen', 'max', 'min',
  'deg', 'justify', 'align', 'items', 'direction', 'template', 'columns', 'container', 'flexbox',
  'wrapper', 'stylesheet', 'responsive', 'bgcolor', 'hreflang', 'colspan', 'rowspan',
  'cellpadding', 'cellspacing', 'frameborder', 'srcset', 'novalidate', 'autoplay', 'controls',
  'disabled',
  // JS / Frameworks
  'js', 'json', 'const', 'let', 'var', 'function', 'return', 'if', 'else', 'switch', 'case',
  'break', 'default', 'for', 'while', 'foreach', 'map', 'filter', 'push', 'pop', 'slice',
  'document', 'window', 'queryselector', 'queryselectorall', 'getelementbyid', 'textcontent',
  'innerhtml', 'classlist', 'addeventlistener', 'toggle', 'remove', 'add', 'localstorage',
  'setitem', 'getitem', 'fetch', 'then', 'catch', 'async', 'await', 'stringify', 'parse',
  'true', 'false', 'null', 'undefined', 'element', 'selector', 'array', 'string', 'object',
  'scope', 'arrow', 'loop', 'item', 'key', 'node', 'mailto', 'arg', 'args', 'fn', 'url', 'obj',
  'val', 'javascript', 'bootstrap',
  // SQL / PHP / Shell
  'select', 'where', 'npm', 'git',
]);

// Code-only tokens safe to skip BEFORE sending to the API without hurting prose grammar
const PRE_SKIP_TECH_WORDS = new Set([
  'html', 'doctype', 'div', 'ul', 'ol', 'li', 'img', 'textarea', 'iframe', 'tr', 'td', 'th',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'hr', 'href', 'src', 'charset', 'nbsp', 'amp', 'quot',
  'css', 'rgba', 'rgb', 'flexbox', 'stylesheet', 'bgcolor', 'hreflang', 'colspan', 'rowspan',
  'cellpadding', 'cellspacing', 'frameborder', 'srcset', 'novalidate', 'autoplay',
  'js', 'json', 'const', 'var', 'foreach', 'queryselector', 'queryselectorall', 'getelementbyid',
  'textcontent', 'innerhtml', 'classlist', 'addeventlistener', 'localstorage', 'setitem', 'getitem',
  'stringify', 'mailto', 'args', 'fn', 'url', 'obj', 'val', 'javascript', 'bootstrap', 'npm', 'git',
]);

// --- Name, Entity & Technical Domain Allowlist ---
const PROTECTED_ENTITIES = new Set([
  // Greek & foreign first names
  'nikos', 'giorgos', 'kostas', 'dimitris', 'yannis', 'giannis', 'petros', 'andreas', 'vassilis',
  'takis', 'christos', 'evangelos', 'panagiotis', 'alexandros', 'konstantinos', 'thanasis',
  'manolis', 'spyros', 'michalis', 'stelios', 'maria', 'eleni', 'sofia', 'anna', 'katerina',
  'christina', 'ioanna', 'georgia', 'despina', 'vasiliki', 'anastasia', 'athanasia', 'dimitra',
  'eugenia', 'panagiota', 'nikoletta', 'stavros', 'antonis', 'thodoris', 'lefteris', 'angelos',
  'νίκος', 'γιώργος', 'κώστας', 'δημήτρης', 'γιάννης', 'πέτρος', 'ανδρέας', 'βασίλης', 'χρήστος',
  'ευάγγελος', 'παναγιώτης', 'αλέξανδρος', 'κωνσταντίνος', 'θανάσης', 'μανώλης', 'σπύρος',
  'μιχάλης', 'στέλιος', 'μαρία', 'ελένη', 'σοφία', 'άννα', 'κατερίνα', 'χριστίνα', 'ιωάννα',
  'γεωργία', 'δέσποινα', 'βασιλική', 'αναστασία', 'δήμητρα',
  'john', 'michael', 'david', 'sarah', 'james', 'robert', 'emily', 'daniel', 'chris', 'alex',
  'marco', 'luca', 'pierre', 'jean', 'hans', 'carlos', 'pedro', 'elena', 'matteo', 'sophie',
  // Surnames
  'papadopoulos', 'papadopoulou', 'georgiou', 'nikolaou', 'konstantinidis', 'pappas', 'karagiannis',
  'vasileiou', 'athanasiou', 'ioannou', 'oikonomou', 'dimitriou', 'makris', 'alexiou', 'giannopoulos',
  'παπαδόπουλος', 'παπαδοπούλου', 'γεωργίου', 'νικολάου', 'κωνσταντινίδης', 'παππάς', 'καραγιάννης',
  'βασιλείου', 'αθανασίου', 'ιωάννου', 'οικονόμου', 'δημητρίου', 'μακρής', 'αλεξίου', 'γιαννόπουλος',
  'smith', 'johnson', 'williams', 'brown', 'miller', 'garcia', 'muller', 'rossi', 'dubois', 'schmidt',
  // Cities, regions & countries
  'athens', 'thessaloniki', 'patras', 'heraklion', 'piraeus', 'larissa', 'volos', 'rhodes', 'ioannina',
  'chania', 'kavala', 'kalamata', 'corfu', 'crete', 'cyclades', 'peloponnese', 'attica', 'macedonia',
  'cyprus', 'nicosia', 'limassol', 'greece', 'hellas', 'london', 'paris', 'berlin', 'rome', 'madrid',
  'munich', 'zurich', 'amsterdam', 'brussels', 'vienna', 'prague', 'tokyo', 'seoul', 'toronto',
  'αθήνα', 'θεσσαλονίκη', 'πάτρα', 'ηράκλειο', 'πειραιάς', 'λάρισα', 'βόλος', 'ρόδος', 'ιωάννινα',
  'χανιά', 'καβάλα', 'καλαμάτα', 'κέρκυρα', 'κρήτη', 'κύπρος', 'λευκωσία', 'λεμεσός', 'ελλάδα',
  // Companies, brands & platforms
  'google', 'microsoft', 'apple', 'amazon', 'meta', 'nvidia', 'intel', 'amd', 'oracle', 'ibm',
  'adobe', 'samsung', 'sony', 'toyota', 'tesla', 'spacex', 'github', 'gitlab', 'docker', 'kubernetes',
  'react', 'vite', 'typescript', 'nodejs', 'python', 'rust', 'linux', 'ubuntu', 'windows', 'wordpad',
  'notepad', 'win95', 'dosbox', 'languagetool', 'cloudflare', 'vercel', 'firebase', 'postgresql',
  // Scientific, engineering & technical terminology
  'algorithm', 'algorithms', 'async', 'bandwidth', 'binary', 'biotech', 'boolean', 'buffer', 'bytecode',
  'capacitor', 'catalyst', 'compiler', 'concurrency', 'cryptography', 'cybersecurity', 'database',
  'debugging', 'decibel', 'denoising', 'diode', 'eigenvalue', 'electromagnetic', 'encryption',
  'entropy', 'ethernet', 'firmware', 'fourier', 'frequency', 'genomics', 'gigabyte', 'gigahertz',
  'heuristic', 'heuristics', 'hertz', 'http', 'https', 'impedance', 'inductance', 'inference',
  'isotope', 'joule', 'kelvin', 'kilowatt', 'kinetic', 'latency', 'linear', 'logarithm', 'macro',
  'megabyte', 'megahertz', 'metadata', 'microcontroller', 'middleware', 'millisecond', 'modality',
  'nanometer', 'nanotechnology', 'neutron', 'newton', 'oauth', 'ohms', 'oscillator', 'packet',
  'parameter', 'payload', 'permittivity', 'photon', 'photonics', 'pixel', 'pixels', 'polymer',
  'protocol', 'proton', 'quantization', 'quantum', 'qubit', 'recursion', 'regex', 'resistor',
  'runtime', 'scalar', 'semiconductor', 'serializer', 'silicon', 'spectrum', 'telemetry',
  'tensor', 'terabyte', 'thermodynamics', 'tokenizer', 'topology', 'transistor', 'unicode',
  'vector', 'voltage', 'wavelength', 'waveform', 'websocket', 'webhooks',
]);

const VALID_SINGLE_CHARS = new Set(['a', 'A', 'I', 'ο', 'Ο', 'η', 'Η', 'ή', 'Ή']);

const HAS_LETTER_RE = /\p{L}/u;
const HAS_DIGIT_RE = /\d/;
const HAS_LOWER_RE = /\p{Ll}/u;
const HAS_UPPER_RE = /\p{Lu}/u;
const CAMEL_CASE_RE = /\p{Ll}\p{Lu}/u;
const SURNAME_SUFFIX_RE = /^(?:[A-Z][a-z]+(?:opoulos|opoulou|akis|aki|idis|idou|adis|oglou|ellis|akos|son|berg|stein|ski|vich|ov)|[Α-ΩΆ-Ώ][α-ωά-ώΐΰ]+(?:όπουλος|οπούλου|άκης|ίδης|ίδου|άδης|όγλου|έλλης))$/u;

function isWordUppercaseAcronym(word) {
  return word.length >= 2 && HAS_UPPER_RE.test(word) && !HAS_LOWER_RE.test(word);
}

function isProtectedWord(rawWord) {
  if (!rawWord) return false;
  const trimmed = rawWord.trim();
  if (!trimmed) return false;
  if (trimmed.length === 1) return !VALID_SINGLE_CHARS.has(trimmed);
  if (isWordUppercaseAcronym(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  if (PROTECTED_VOCAB.has(lower) || PROTECTED_ENTITIES.has(lower)) return true;
  if (SURNAME_SUFFIX_RE.test(trimmed)) return true;
  if (trimmed.includes(' ')) {
    const words = trimmed.split(/\s+/).filter(Boolean);
    if (words.length >= 2 && words.every((w) => isProtectedWord(w))) return true;
  }
  // Sub-tokens (e.g. hyphenated expressions like "justify-content")
  if (trimmed.includes('-')) {
    const parts = trimmed.split('-').filter(Boolean);
    if (parts.length >= 2 && parts.every((p) => PROTECTED_VOCAB.has(p.toLowerCase()) || PROTECTED_ENTITIES.has(p.toLowerCase()))) {
      return true;
    }
  }
  return false;
}

function isMidSentenceProperName(fullText, origOffset, word) {
  if (!word || word.includes(' ') || word.length < 3) return false;
  if (!/^[\p{Lu}][\p{Ll}'-]{2,}$/u.test(word)) return false;
  const before = fullText.slice(Math.max(0, origOffset - 24), origOffset);
  if (!before.trim()) return false; // Start of document or paragraph
  if (/[.!?…:\n]\s*$/.test(before)) return false; // Start of sentence
  return true;
}

// --- Greeklish Detection (runs locally BEFORE API call) ---
const GREEKLISH_MARKERS_RE = /\b(?:kalimera|kalispera|kalinixta|kalinyxta|efxaristo|efharisto|eyxaristo|euxaristo|euxaristw|parakalo|parakalw|geia|yia|ti\s+kaneis|ti\s+kanis|kala\s+eimai|eimai|ime|einai|ine|exw|exo|exeis|exis|thelo|thelw|8elw|mporo|mporw|boro|ksero|xerw|3erw|prepei|tipota|tpt|polu|poly|poios|poia|giati|signomi|syggnomi|avrio|ayrio|simera|shmera|xtes|twra|tora|paidia|pedia|fagito|kafes|katholou|wraia|oraia|pame|fygame|xronia|polla|douleia|doulia|spiti|agapi|filia|kati|meta|prin|apo|gia|ston|stin|sthn|sth|sto|sta|mou|sou|mas|sas|oxi|nai)\b/gi;
const GREEKLISH_PHONETIC_RE = /\b[a-z]*(?:ou|ei|ai|oi|ps|ks|th|ch|kh|nx|x|w)[a-z]*(?:[w]|8|3|4)[a-z]*\b|\b[a-z]*(?:8|3|4)[a-z]+\b/gi;

export function detectGreeklish(text) {
  if (!text || text.length < 4) return { isGreeklish: false, matches: [] };
  const sample = text.slice(0, 6000);
  const found = new Set();
  for (const m of sample.matchAll(GREEKLISH_MARKERS_RE)) {
    found.add(m[0].toLowerCase());
  }
  for (const m of sample.matchAll(GREEKLISH_PHONETIC_RE)) {
    const w = m[0].toLowerCase();
    if (!/\d+px|\d+em|v\d|utf8|mp3|mp4|h264|base64|3d|4k|x86|x64/.test(w)) {
      found.add(w);
    }
  }
  const matches = [...found];
  return {
    isGreeklish: matches.length >= 2,
    matches: matches.slice(0, 6),
  };
}

// --- Local Pre-Filtering Engine (Protected Contexts & Non-Linguistic Tokens) ---
const ZONE_PATTERNS = [
  /<style\b[^>]*>[\s\S]*?<\/style>/gi,
  /<script\b[^>]*>[\s\S]*?<\/script>/gi,
  /<!--[\s\S]*?-->/g,
  /```[\s\S]*?```/g,
  /\/\*[\s\S]*?\*\//g,
  /(?:^|(?<=\s))\/\/[^\n]*/gm,
  /<\/?[A-Za-z!/?][^>\n]{0,280}>/g,
  /<[A-Za-z0-9_:=./"'-]{1,80}>/g,
  /&(?:[A-Za-z]{2,12}|#\d{1,6}|#x[0-9a-fA-F]{1,6});/g,
  /`[^`\n]{1,240}`/g,
  /\[[^\]\n]{1,240}\]/g,
  /"[^"\n]{0,240}"/g,
  /“[^”\n]{0,240}”/g,
  /«[^»\n]{0,240}»/g,
  /(?<![\p{L}\p{N}])'[^'\n]{1,240}'(?![\p{L}\p{N}])/gu,
  /\{[^{}\n]*"[^"\n]*"\s*:[^{}\n]*\}/g,
  /\b[a-z]+(?:-[a-z]+)*\s*:\s*[^;\n]{1,60};/g,
];

const INLINE_TECH_PATTERNS = [
  // Emails
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  // URLs, www domains, common TLD domains, and IPs (without swallowing following prose)
  /https?:\/\/[^\s<>"'`()[\]]+[^\s<>"'`()[\].,;:!?]/gi,
  /\bwww\.[^\s<>"'`()[\]]+[^\s<>"'`()[\].,;:!?]/gi,
  /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g,
  /\b(?:[A-Za-z0-9-]+\.)+(?:com|org|net|edu|gov|io|co|uk|gr|eu|de|fr|it|es|info|biz|me|tv|app|dev|ai|blog|shop|online|site|xyz|tech|cloud)\b(?:\/[^\s<>"'`()[\].,;:!?]*)?/gi,
  // Filenames & extensions
  /(?:^|(?<=[\s(/]))\.[A-Za-z0-9]{1,6}\b/g,
  /\b[A-Za-z0-9_-]+\.(?:html?|jsx?|tsx?|css|scss|less|json|xml|svg|png|jpe?g|gif|webp|bmp|ico|pdf|zip|rar|7z|tar|gz|txt|md|csv|rtf|docx?|xlsx?|pptx?|mp[34]|wav|ogg|webm|exe|dll|bat|sh|py|php|sql|env|ya?ml|ini|cfg|log|woff2?|ttf|wasm)\b/gi,
  // Function calls & dotted JS paths
  /\b[A-Za-z_$][A-Za-z0-9_$.]*\([^()\n]{0,60}\)/g,
  /\b[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)+\b/g,
  // PHP/Shell vars, CSS selectors, Hex colors
  /\$[A-Za-z_][A-Za-z0-9_]*/g,
  /(?:^|(?<=[\s(,;{]))[.#][A-Za-z_-][A-Za-z0-9_-]*/g,
  /#[0-9a-fA-F]{3,8}\b/g,
  // Version numbers, serials, product codes, CSS units, dates, currency
  /\bv?\d+(?:\.\d+){1,4}(?:-[A-Za-z0-9.]+)?\b/g,
  /\b[A-Z0-9]{2,}(?:-[A-Z0-9]{1,})+\b/g,
  /\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|pt|pc|cm|mm|in|deg|rad|ms|s|%|kb|mb|gb|tb|hz|khz|mhz|ghz)\b/gi,
  /\b\d{1,4}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g,
  /[€$£¥]\s?\d+(?:[.,]\d+)?/g,
  // Markdown tokens
  /\*\*|__|~~|(?:^|(?<=\s))#{1,6}(?=\s)/gm,
];

const ROMAN_NUMERAL_RE = /^(?:I{2,3}|IV|VI{1,3}|IX|XI{1,3}|XIV|XV|XVI{1,3}|XIX|XX|XXX|XL|LX{0,3}|XC)$/;

function mergeIntervals(intervals) {
  if (!intervals.length) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    const last = out[out.length - 1];
    if (s <= last[1]) {
      if (e > last[1]) last[1] = e;
    } else {
      out.push([s, e]);
    }
  }
  return out;
}

function shouldSkipWordToken(tok) {
  if (!tok) return true;
  if (!HAS_LETTER_RE.test(tok)) return true; // punctuation/digits/symbols only
  if (tok.length === 1) return !VALID_SINGLE_CHARS.has(tok);
  if (HAS_DIGIT_RE.test(tok)) return true; // mixed alphanumeric (user123, john2026)
  if (tok.includes('_')) return true; // snake_case / SCREAMING_SNAKE_CASE
  if (CAMEL_CASE_RE.test(tok)) return true; // camelCase / PascalCase
  if (isWordUppercaseAcronym(tok)) return true; // ALL UPPERCASE acronyms/constants
  if (ROMAN_NUMERAL_RE.test(tok)) return true;
  if (tok.includes('-')) {
    const parts = tok.split('-').filter(Boolean);
    if (parts.length >= 3) return true;
    if (parts.length === 2 && (PROTECTED_VOCAB.has(parts[0].toLowerCase()) || PROTECTED_VOCAB.has(parts[1].toLowerCase()))) {
      return true;
    }
  }
  const lower = tok.toLowerCase();
  if (PRE_SKIP_TECH_WORDS.has(lower) || PROTECTED_ENTITIES.has(lower)) return true;
  return false;
}

export function buildFilteredPayload(text, { ignoreSet = null, useLocalSpell = false } = {}) {
  const zoneMatches = [];
  for (const re of ZONE_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length > 0) zoneMatches.push([m.index, m.index + m[0].length]);
    }
  }
  const zones = mergeIntervals(zoneMatches);

  const tokenMatches = [...zones];
  const insideZones = (s, e) => {
    for (const [zs, ze] of zones) {
      if (e <= zs) break;
      if (s < ze && e > zs) return true;
    }
    return false;
  };

  for (const re of INLINE_TECH_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const s = m.index;
      const e = s + m[0].length;
      if (e > s && !insideZones(s, e)) tokenMatches.push([s, e]);
    }
  }

  const preMerged = mergeIntervals(tokenMatches);

  // Word-level scan over unmasked slices (includes ignore.json filtering before API call)
  const wordRe = /[^\s.,;:!?()[\]{}"'«»“”<>\/\\|+=*~^`@…—–•·\u00A0]+/g;
  let cursor = 0;
  let ignoredSkippedCount = 0;
  const checkSliceForTokens = (start, end) => {
    if (end <= start) return;
    const sub = text.slice(start, end);
    wordRe.lastIndex = 0;
    let m;
    while ((m = wordRe.exec(sub)) !== null) {
      const tok = m[0];
      const ignored = ignoreSet?.has(tok);
      if (ignored) ignoredSkippedCount += 1;
      if (ignored || shouldSkipWordToken(tok)) {
        tokenMatches.push([start + m.index, start + m.index + tok.length]);
      }
    }
  };
  for (const [zs, ze] of preMerged) {
    checkSliceForTokens(cursor, zs);
    cursor = ze;
  }
  checkSliceForTokens(cursor, text.length);

  const baseSkips = mergeIntervals(tokenMatches);

  // Compute unmasked prose slices so spell.json runs BEFORE building remote API text
  const unmaskedSegments = [];
  let uCursor = 0;
  for (const [ss, se] of baseSkips) {
    if (ss > uCursor) unmaskedSegments.push({ origStart: uCursor, origEnd: ss });
    uCursor = Math.max(uCursor, se);
  }
  if (uCursor < text.length) {
    unmaskedSegments.push({ origStart: uCursor, origEnd: text.length });
  }

  const { localMatches, coveredSpans } = useLocalSpell
    ? findLocalSpellMatches(text, unmaskedSegments, ignoreSet)
    : { localMatches: [], coveredSpans: [] };

  const skips = coveredSpans.length ? mergeIntervals([...baseSkips, ...coveredSpans]) : baseSkips;

  let apiText = '';
  const segments = [];
  const gapOffsets = [];
  let pos = 0;

  const appendKept = (origStart, origEnd, hadGapBefore) => {
    if (origEnd <= origStart) return;
    let s = origStart;
    if (hadGapBefore) {
      gapOffsets.push(apiText.length);
      if (apiText.length > 0 && /\s$/.test(apiText)) {
        while (s < origEnd && (text[s] === ' ' || text[s] === '\t')) s += 1;
      } else if (apiText.length > 0 && !/\s$/.test(apiText) && !/^\s/.test(text[s])) {
        apiText += ' ';
      }
    }
    if (s >= origEnd) return;
    const slice = text.slice(s, origEnd);
    const cleanStart = apiText.length;
    apiText += slice;
    segments.push({ origStart: s, origEnd, cleanStart, cleanEnd: apiText.length });
  };

  for (let i = 0; i < skips.length; i++) {
    const [ss, se] = skips[i];
    appendKept(pos, ss, i > 0);
    pos = se;
  }
  appendKept(pos, text.length, skips.length > 0);

  return {
    apiText,
    segments,
    gapOffsets,
    skippedIntervals: skips.length,
    ignoredSkippedCount,
    localMatches,
    coveredSpans,
  };
}

function mapCleanMatchToOriginal(segments, gapOffsets, origText, cleanText, cleanOffset, cleanLength, issueType) {
  const cleanEnd = cleanOffset + cleanLength;
  const seg = segments.find((s) => cleanOffset >= s.cleanStart && cleanEnd <= s.cleanEnd);
  if (!seg) return null;

  const origOffset = seg.origStart + (cleanOffset - seg.cleanStart);
  const origWord = origText.slice(origOffset, origOffset + cleanLength);
  const cleanWord = cleanText.slice(cleanOffset, cleanEnd);
  if (!origWord || origWord !== cleanWord) return null;

  // Suppress false grammar/whitespace warnings caused right beside masked code/URLs
  const nearGap = gapOffsets.some((g) => Math.abs(g - cleanOffset) <= 2 || Math.abs(g - cleanEnd) <= 2);
  if (nearGap && issueType !== 'misspelling') return null;

  // Post-filter protected keywords & entity awareness
  if (isProtectedWord(origWord)) return null;
  if (issueType === 'misspelling' && isMidSentenceProperName(origText, origOffset, origWord)) {
    return null;
  }

  return { origOffset, word: origWord };
}

// --- LRU Caches & Sentence-Level Smart Dispatch ---
function lruGet(map, key) {
  if (!map.has(key)) return null;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}

function lruSet(map, key, val, limit) {
  if (map.has(key)) map.delete(key);
  else if (map.size >= limit) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
  map.set(key, val);
}

function splitApiTextIntoUnits(apiText) {
  const units = [];
  const pushBounded = (start, end) => {
    let p = start;
    while (p < end) {
      // Trim outer whitespace so identical sentences share exact cache keys
      while (p < end && /\s/.test(apiText[p])) p += 1;
      let q = end;
      while (q > p && /\s/.test(apiText[q - 1])) q -= 1;
      if (p >= q) break;

      if (q - p <= MAX_CHUNK_CHARS) {
        units.push({ apiStart: p, text: apiText.slice(p, q) });
        break;
      }
      let cut = apiText.lastIndexOf(' ', p + MAX_CHUNK_CHARS);
      if (cut <= p + 400) cut = p + MAX_CHUNK_CHARS;
      units.push({ apiStart: p, text: apiText.slice(p, cut) });
      p = cut;
    }
  };

  let cur = 0;
  const sepRe = /(?:\n+|(?<=[.!?…])\s+)/g;
  let m;
  while ((m = sepRe.exec(apiText)) !== null) {
    if (m.index > cur) pushBounded(cur, m.index);
    cur = m.index + m[0].length;
  }
  if (cur < apiText.length) pushBounded(cur, apiText.length);
  return units;
}

function packUnitsIntoChunks(uniqueUnits) {
  const chunks = [];
  let curItems = [];
  let curText = '';
  let truncated = false;

  for (const unit of uniqueUnits) {
    const sep = curText ? '\n' : '';
    if (curText && curText.length + sep.length + unit.text.length > MAX_CHUNK_CHARS) {
      chunks.push({ text: curText, items: curItems });
      if (chunks.length >= MAX_CHUNKS) {
        truncated = true;
        curItems = [];
        curText = '';
        break;
      }
      curItems = [];
      curText = '';
    }
    const chunkStart = curText ? curText.length + 1 : 0;
    curText = curText ? `${curText}\n${unit.text}` : unit.text;
    curItems.push({ ...unit, chunkStart, chunkEnd: curText.length });
  }
  if (curText && chunks.length < MAX_CHUNKS) {
    chunks.push({ text: curText, items: curItems });
  }
  return { chunks, truncated };
}

async function checkChunk(chunkText, language, externalSignal) {
  const cacheKey = `${language}::${chunkText}`;
  const hit = lruGet(chunkCache, cacheKey);
  if (hit) return hit;

  if (Date.now() < rateLimitedUntil) {
    throw new Error('Spell check rate limit cooldown (wait a few seconds).');
  }

  // Deduplicate concurrent identical requests
  const existingPromise = inflightChunks.get(cacheKey);
  if (existingPromise) {
    return existingPromise;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const onExtAbort = () => ctrl.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    externalSignal.addEventListener('abort', onExtAbort, { once: true });
  }

  const reqPromise = (async () => {
    try {
      const body = new URLSearchParams({
        text: chunkText,
        language: language || 'auto',
        enabledOnly: 'false',
      });

      const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: body.toString(),
        signal: ctrl.signal,
      });

      if (!res.ok) {
        if (res.status === 429) {
          rateLimitedUntil = Date.now() + 8000;
          throw new Error('Spell check rate limit reached. Please wait a few seconds and try again.');
        }
        throw new Error(`Spell check service returned HTTP ${res.status}.`);
      }

      const data = await res.json();
      const detectedLang =
        data?.language?.detectedLanguage?.name ||
        data?.language?.name ||
        language;

      const matches = (data?.matches || [])
        .filter((m) => Number.isInteger(m?.offset) && Number.isInteger(m?.length) && m.length > 0)
        .map((m) => ({
          offset: m.offset,
          length: m.length,
          message: m.shortMessage || m.message || 'Possible spelling or grammar issue',
          suggestions: (m.replacements || [])
            .slice(0, 6)
            .map((r) => r?.value)
            .filter((v) => typeof v === 'string' && v.length > 0),
          issueType: m.rule?.issueType || 'misspelling',
        }));

      const out = { matches, detectedLang };
      lruSet(chunkCache, cacheKey, out, CHUNK_CACHE_LIMIT);
      return out;
    } catch (err) {
      if (err?.name === 'AbortError') {
        if (externalSignal?.aborted) throw err;
        throw new Error('Spell check request timed out. Check your internet connection.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExtAbort);
      inflightChunks.delete(cacheKey);
    }
  })();

  inflightChunks.set(cacheKey, reqPromise);
  return reqPromise;
}

function overlapsSpans(offset, length, spans) {
  if (!spans.length) return false;
  const end = offset + length;
  for (const [s, e] of spans) {
    if (e <= offset) continue;
    if (s >= end) break;
    if (offset < e && end > s) return true;
  }
  return false;
}

const UNIT_WORD_RE = /[\p{L}][\p{L}'-]*/gu;

function isUnitLocallyVerified(unitText, knownSet, ignoreSet) {
  if (!unitText || (!knownSet.size && !ignoreSet.size)) return false;
  UNIT_WORD_RE.lastIndex = 0;
  let m;
  let wordCount = 0;
  while ((m = UNIT_WORD_RE.exec(unitText)) !== null) {
    const w = m[0];
    const lower = w.toLowerCase();
    wordCount += 1;
    if (AMBIGUOUS_GRAMMAR_WORDS.has(lower)) return false;
    if (knownSet.has(lower) || ignoreSet.has(w) || isProtectedWord(w)) continue;
    return false;
  }
  return wordCount > 0;
}

function collectCleanWordsFromUnit(unitText, unitMatches) {
  const clean = [];
  UNIT_WORD_RE.lastIndex = 0;
  let m;
  while ((m = UNIT_WORD_RE.exec(unitText)) !== null) {
    const w = m[0];
    if (w.length < 3) continue;
    const s = m.index;
    const e = s + w.length;
    const flagged = unitMatches.some((um) => s < um.offset + um.length && e > um.offset);
    if (!flagged) clean.push(w);
  }
  return clean;
}

export async function checkSpelling(text, { language = 'auto', signal, bypassGreeklish = false, localOnly = false } = {}) {
  if (!text || !text.trim()) {
    return {
      matches: [],
      detectedLang: language,
      truncated: false,
      skippedIntervals: 0,
      ignoredSkippedCount: 0,
      sourceCounts: { local: 0, api: 0, cachedHits: 0, knownSkipped: 0, apiCalls: 0 },
      greeklish: null,
      apiWarning: '',
    };
  }

  ensureSentenceCacheLoaded();

  const safeLang = SPELL_LANGUAGES.some((l) => l.id === language) ? language : 'auto';
  const ignoreSet = buildIgnoreSet();
  const knownTargets = buildKnownTargetsSet();
  const knownSet = buildKnownSet();

  // Step 1: Run local ignore.json + spell.json + pre-filters BEFORE any remote API call
  const {
    apiText,
    segments,
    gapOffsets,
    skippedIntervals,
    ignoredSkippedCount,
    localMatches,
    coveredSpans,
  } = buildFilteredPayload(text, { ignoreSet, useLocalSpell: true });

  // If everything was resolved locally (ignore.json / spell.json / pre-filter), skip API completely
  if (!apiText.trim()) {
    return {
      matches: localMatches,
      detectedLang: localMatches.length
        ? 'Local Dictionaries (spell.json / ignore.json)'
        : 'Filtered locally (no prose words)',
      truncated: false,
      skippedIntervals,
      ignoredSkippedCount,
      sourceCounts: { local: localMatches.length, api: 0, cachedHits: 0, knownSkipped: 0, apiCalls: 0 },
      greeklish: null,
      apiWarning: '',
    };
  }

  if (!bypassGreeklish) {
    const grk = detectGreeklish(apiText);
    if (grk.isGreeklish) {
      return {
        matches: localMatches,
        detectedLang: safeLang,
        truncated: false,
        skippedIntervals,
        ignoredSkippedCount,
        sourceCounts: { local: localMatches.length, api: 0, cachedHits: 0, knownSkipped: 0, apiCalls: 0 },
        greeklish: grk,
        apiWarning: '',
      };
    }
  }

  // Step 2: Partition into sentence/line units & resolve from sentenceCache or known.json BEFORE API
  const units = splitApiTextIntoUnits(apiText);
  const rawCleanMatches = [];
  const uncachedByKey = new Map();
  let detectedLang = safeLang;
  let cachedHits = 0;
  let knownSkipped = 0;

  for (const unit of units) {
    const cacheKey = `${safeLang}::${unit.text}`;
    const hit = lruGet(sentenceCache, cacheKey);
    if (hit) {
      cachedHits += 1;
      if (hit.detectedLang) detectedLang = hit.detectedLang;
      for (const m of hit.matches) {
        rawCleanMatches.push({ ...m, cleanOffset: unit.apiStart + m.offset });
      }
      continue;
    }

    if (isUnitLocallyVerified(unit.text, knownSet, ignoreSet)) {
      knownSkipped += 1;
      continue;
    }

    if (localOnly) continue;

    let bucket = uncachedByKey.get(cacheKey);
    if (!bucket) {
      bucket = { cacheKey, text: unit.text, occurrences: [] };
      uncachedByKey.set(cacheKey, bucket);
    }
    bucket.occurrences.push(unit.apiStart);
  }

  const { chunks, truncated } = localOnly
    ? { chunks: [], truncated: false }
    : packUnitsIntoChunks([...uncachedByKey.values()]);
  let apiCalls = 0;
  let apiWarning = '';
  const learnedCleanWords = [];

  try {
    for (const ch of chunks) {
      if (!ch.text.trim()) continue;
      apiCalls += 1;
      const res = await checkChunk(ch.text, safeLang, signal);
      if (res.detectedLang) detectedLang = res.detectedLang;

      const byItem = new Map(ch.items.map((it) => [it, []]));
      for (const m of res.matches) {
        const mEnd = m.offset + m.length;
        const owner = ch.items.find((it) => m.offset >= it.chunkStart && mEnd <= it.chunkEnd);
        if (!owner) continue;
        byItem.get(owner).push({
          offset: m.offset - owner.chunkStart,
          length: m.length,
          message: m.message,
          suggestions: m.suggestions,
          issueType: m.issueType,
        });
      }

      for (const [owner, unitMatches] of byItem.entries()) {
        lruSet(sentenceCache, owner.cacheKey, {
          matches: unitMatches,
          detectedLang: res.detectedLang || safeLang,
        }, SENTENCE_CACHE_LIMIT);
        learnedCleanWords.push(...collectCleanWordsFromUnit(owner.text, unitMatches));
        for (const apiStart of owner.occurrences) {
          for (const um of unitMatches) {
            rawCleanMatches.push({ ...um, cleanOffset: apiStart + um.offset });
          }
        }
      }
    }
  } catch (err) {
    if (err?.name === 'AbortError' && signal?.aborted) throw err;
    if (localMatches.length > 0 || cachedHits > 0 || knownSkipped > 0) {
      apiWarning = err?.message || 'Remote spell service unavailable; showing local/cached matches.';
      detectedLang = localMatches.length ? 'Local / Cached' : detectedLang;
    } else {
      throw err;
    }
  }

  if (apiCalls > 0) {
    persistSentenceCache();
    if (learnedCleanWords.length) learnKnownWords(learnedCleanWords);
  }

  const apiMatches = [];
  for (const m of rawCleanMatches) {
    const mapped = mapCleanMatchToOriginal(
      segments,
      gapOffsets,
      text,
      apiText,
      m.cleanOffset,
      m.length,
      m.issueType,
    );
    if (!mapped) continue;
    if (ignoreSet.has(mapped.word)) continue;
    if (m.issueType === 'misspelling' && knownTargets.has(mapped.word.toLowerCase())) continue;
    if (overlapsSpans(mapped.origOffset, m.length, coveredSpans)) continue;
    apiMatches.push({
      offset: mapped.origOffset,
      length: m.length,
      word: mapped.word,
      message: m.message,
      suggestions: m.suggestions,
      issueType: m.issueType,
      source: 'api',
    });
  }

  const merged = [...localMatches, ...apiMatches].sort((a, b) => a.offset - b.offset);
  const savedCount = cachedHits + knownSkipped;

  return {
    matches: merged,
    detectedLang: apiCalls === 0 && (savedCount > 0 || localMatches.length > 0)
      ? `${detectedLang === safeLang ? 'Local & Cached' : detectedLang} (0 API)`
      : detectedLang,
    truncated,
    skippedIntervals,
    ignoredSkippedCount,
    sourceCounts: { local: localMatches.length, api: apiMatches.length, cachedHits, knownSkipped, apiCalls },
    greeklish: null,
    apiWarning,
  };
}
