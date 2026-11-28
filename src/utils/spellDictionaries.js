import * as fs from '../os/fs.js';

const SPELL_LS_KEY = 'win95.spell.dict.v1';
const IGNORE_LS_KEY = 'win95.spell.ignore.v1';
const KNOWN_LS_KEY = 'win95.spell.known.v1';
const LEGACY_IGNORE_LS_KEY = 'win95_spell_ignore_v1';

const MAX_IGNORE_WORDS = 800;
const MAX_KNOWN_WORDS = 3000;

const WORD_SCAN_RE = /[\p{L}][\p{L}'-]*/gu;
const PURE_WORD_RE = /^[\p{L}][\p{L}'-]*$/u;
const HAS_UPPER_START_RE = /^\p{Lu}/u;
const HAS_LOWER_START_RE = /^\p{Ll}/u;
const HAS_LOWER_RE = /\p{Ll}/u;
const HAS_UPPER_RE = /\p{Lu}/u;
const SIMPLE_TITLE_RE = /^\p{Lu}[\p{Ll}'-]+$/u;

// Words that frequently trigger context-dependent grammar/homophone checks (do not auto-skip via known.json)
export const AMBIGUOUS_GRAMMAR_WORDS = new Set([
  'their', 'there', "they're", 'your', "you're", 'its', "it's", 'then', 'than',
  'were', 'where', "we're", 'affect', 'effect', 'lose', 'loose', 'too', 'two',
  'hear', 'here', 'weather', 'whether', 'accept', 'except', 'advice', 'advise',
  'brake', 'break', 'buy', 'bye', 'complement', 'compliment', 'desert', 'dessert',
  'stationary', 'stationery', 'principal', 'principle', 'passed', 'past', 'peace',
  'piece', 'plain', 'plane', 'right', 'write', 'role', 'roll', 'sight', 'site',
  'steal', 'steel', 'tail', 'tale', 'weak', 'week', "who's", 'whose', 'our', 'are',
  'form', 'from', 'was', 'has', 'have', 'had', 'does', 'did', 'goes', 'went',
  // Common Greek context/homophone forms
  'ότι', 'οτι', 'πως', 'πώς', 'που', 'πού', 'μια', 'μία', 'στη', 'στην', 'στο', 'στον',
]);

// Fast in-memory caches to avoid repeated JSON.parse calls
let _spellCache = null;
let _ignoreCache = null;
let _knownCache = null;

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    if (e.key === SPELL_LS_KEY) _spellCache = null;
    if (e.key === IGNORE_LS_KEY || e.key === LEGACY_IGNORE_LS_KEY) _ignoreCache = null;
    if (e.key === KNOWN_LS_KEY) _knownCache = null;
  });
}

function syncToVirtualDrive(filename, jsonString) {
  try {
    if (!fs.get('win')) return;
    const existing = fs.children('win').find((n) => n.name.toLowerCase() === filename.toLowerCase() && n.type === 'file');
    if (existing) {
      fs.write(existing.id, jsonString, 'application/json');
    } else {
      fs.create({ name: filename, parent: 'win', data: jsonString, mime: 'application/json', unique: false });
    }
  } catch {
    // Ignore if virtual FS isn't initialized (e.g. unit tests)
  }
}

function emptySpellDict() {
  return { version: 2, updatedAt: new Date().toISOString(), corrections: {} };
}

function emptyIgnoreDict() {
  return { version: 2, updatedAt: new Date().toISOString(), words: [] };
}

function emptyKnownDict() {
  return { version: 2, updatedAt: new Date().toISOString(), words: [] };
}

function normalizeSpellDict(raw) {
  const out = emptySpellDict();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const source = raw.corrections && typeof raw.corrections === 'object' ? raw.corrections : raw;
  for (const [k, v] of Object.entries(source)) {
    if (k === 'version' || k === 'updatedAt' || k === 'corrections') continue;
    const cleanKey = String(k || '').trim();
    if (!cleanKey || cleanKey.length > 64) continue;
    if (typeof v === 'string' && v.trim()) {
      out.corrections[cleanKey] = { to: v.trim(), count: 1, updatedAt: Date.now() };
    } else if (v && typeof v === 'object' && typeof v.to === 'string' && v.to.trim()) {
      out.corrections[cleanKey] = {
        to: v.to.trim(),
        count: Math.max(1, Number(v.count) || 1),
        updatedAt: Number(v.updatedAt) || Date.now(),
      };
    }
  }
  if (typeof raw.updatedAt === 'string') out.updatedAt = raw.updatedAt;
  return out;
}

function normalizeWordListDict(raw, limit) {
  const out = emptyIgnoreDict();
  const seen = new Set();
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray(raw.words)
      ? raw.words
      : [];
  for (const item of list) {
    const w = typeof item === 'string' ? item.trim() : '';
    const lower = w.toLowerCase();
    if (w && w.length <= 64 && !seen.has(lower)) {
      seen.add(lower);
      out.words.push(w);
    }
  }
  if (out.words.length > limit) out.words = out.words.slice(-limit);
  if (raw && typeof raw === 'object' && typeof raw.updatedAt === 'string') {
    out.updatedAt = raw.updatedAt;
  }
  return out;
}

export function loadSpellDict() {
  if (_spellCache) return _spellCache;
  try {
    const raw = localStorage.getItem(SPELL_LS_KEY);
    if (raw) {
      _spellCache = normalizeSpellDict(JSON.parse(raw));
      return _spellCache;
    }
  } catch { /* ignore */ }
  _spellCache = emptySpellDict();
  return _spellCache;
}

export function saveSpellDict(dict) {
  const normalized = normalizeSpellDict(dict);
  normalized.updatedAt = new Date().toISOString();
  _spellCache = normalized;
  const json = JSON.stringify(normalized, null, 2);
  try {
    localStorage.setItem(SPELL_LS_KEY, json);
  } catch { /* ignore */ }
  syncToVirtualDrive('spell.json', json);
  return normalized;
}

export function loadIgnoreDict() {
  if (_ignoreCache) return _ignoreCache;
  try {
    const raw = localStorage.getItem(IGNORE_LS_KEY);
    if (raw) {
      _ignoreCache = normalizeWordListDict(JSON.parse(raw), MAX_IGNORE_WORDS);
      return _ignoreCache;
    }
    const legacy = localStorage.getItem(LEGACY_IGNORE_LS_KEY);
    if (legacy) {
      const migrated = normalizeWordListDict(JSON.parse(legacy), MAX_IGNORE_WORDS);
      return saveIgnoreDict(migrated);
    }
  } catch { /* ignore */ }
  _ignoreCache = emptyIgnoreDict();
  return _ignoreCache;
}

export function saveIgnoreDict(dict) {
  const normalized = normalizeWordListDict(dict, MAX_IGNORE_WORDS);
  normalized.updatedAt = new Date().toISOString();
  _ignoreCache = normalized;
  const json = JSON.stringify(normalized, null, 2);
  try {
    localStorage.setItem(IGNORE_LS_KEY, json);
    localStorage.removeItem(LEGACY_IGNORE_LS_KEY);
  } catch { /* ignore */ }
  syncToVirtualDrive('ignore.json', json);
  return normalized;
}

export function loadKnownDict() {
  if (_knownCache) return _knownCache;
  try {
    const raw = localStorage.getItem(KNOWN_LS_KEY);
    if (raw) {
      _knownCache = normalizeWordListDict(JSON.parse(raw), MAX_KNOWN_WORDS);
      return _knownCache;
    }
  } catch { /* ignore */ }
  _knownCache = emptyKnownDict();
  return _knownCache;
}

export function saveKnownDict(dict) {
  const normalized = normalizeWordListDict(dict, MAX_KNOWN_WORDS);
  normalized.updatedAt = new Date().toISOString();
  _knownCache = normalized;
  const json = JSON.stringify(normalized);
  try {
    localStorage.setItem(KNOWN_LS_KEY, json);
  } catch { /* ignore */ }
  syncToVirtualDrive('known.json', JSON.stringify(normalized, null, 2));
  return normalized;
}

export function getDictStats() {
  const s = loadSpellDict();
  const ig = loadIgnoreDict();
  const kn = loadKnownDict();
  return {
    spellCount: Object.keys(s.corrections).length,
    ignoreCount: ig.words.length,
    knownCount: kn.words.length,
  };
}

function isSafeToLearnAsKnown(word, spellDict, ignoreSet) {
  if (!word) return false;
  const clean = word.trim();
  if (clean.length < 3 || clean.length > 48) return false;
  if (!PURE_WORD_RE.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (AMBIGUOUS_GRAMMAR_WORDS.has(lower)) return false;
  if (spellDict?.corrections?.[lower] || spellDict?.corrections?.[clean]) return false;
  if (ignoreSet?.has?.(clean)) return false;
  return true;
}

export function learnKnownWords(words) {
  if (!Array.isArray(words) || !words.length) return loadKnownDict();
  const kn = loadKnownDict();
  const spellDict = loadSpellDict();
  const ignoreSet = buildIgnoreSet();
  const existing = new Set(kn.words.map((w) => w.toLowerCase()));
  let added = false;
  const nextWords = [...kn.words];

  for (const w of words) {
    if (!isSafeToLearnAsKnown(w, spellDict, ignoreSet)) continue;
    const lower = w.trim().toLowerCase();
    if (!existing.has(lower)) {
      existing.add(lower);
      nextWords.push(lower);
      added = true;
    }
  }

  if (!added) return kn;
  return saveKnownDict({ ...kn, words: nextWords.slice(-MAX_KNOWN_WORDS) });
}

export function learnCorrection(wrongWord, correctWord) {
  const from = (wrongWord || '').trim();
  const rawTo = (correctWord || '').trim();
  if (!from || !rawTo || from === rawTo) return loadSpellDict();
  if (from.length > 64 || rawTo.length > 80 || /\s{2,}|\n/.test(from)) return loadSpellDict();

  const to = SIMPLE_TITLE_RE.test(from) && SIMPLE_TITLE_RE.test(rawTo)
    ? rawTo.toLowerCase()
    : rawTo;

  const key = from.toLowerCase();
  const prevDict = loadSpellDict();
  const corrections = { ...prevDict.corrections };
  const prev = corrections[key];
  corrections[key] = {
    to,
    count: (prev?.count || 0) + 1,
    updatedAt: Date.now(),
  };

  // Ensure accepted form isn't stuck in ignore.json or known.json as the wrong spelling
  const ig = loadIgnoreDict();
  if (ig.words.some((w) => w.toLowerCase() === key)) {
    saveIgnoreDict({
      ...ig,
      words: ig.words.filter((w) => w.toLowerCase() !== key),
    });
  }

  const kn = loadKnownDict();
  const filteredKnown = kn.words.filter((w) => w.toLowerCase() !== key);
  if (filteredKnown.length !== kn.words.length) {
    saveKnownDict({ ...kn, words: filteredKnown });
  }

  const saved = saveSpellDict({ ...prevDict, corrections });

  // Also learn the target replacement word into known.json (if single safe word)
  if (!/\s/.test(rawTo)) {
    learnKnownWords([rawTo]);
  }

  return saved;
}

export function learnIgnoredWord(word) {
  const clean = (word || '').trim();
  if (!clean || clean.length > 64) return loadIgnoreDict();

  const ig = loadIgnoreDict();
  const lower = clean.toLowerCase();
  if (!ig.words.some((w) => w.toLowerCase() === lower)) {
    const nextWords = [...ig.words, clean].slice(-MAX_IGNORE_WORDS);
    saveIgnoreDict({ ...ig, words: nextWords });
  }

  // Remove any conflicting learned correction rule for this ignored word
  const dict = loadSpellDict();
  if (dict.corrections[clean] || dict.corrections[lower]) {
    const nextCorr = { ...dict.corrections };
    delete nextCorr[clean];
    delete nextCorr[lower];
    saveSpellDict({ ...dict, corrections: nextCorr });
  }

  return loadIgnoreDict();
}

export function clearSpellDict() {
  return saveSpellDict(emptySpellDict());
}

export function clearIgnoreDict() {
  return saveIgnoreDict(emptyIgnoreDict());
}

export function clearKnownDict() {
  return saveKnownDict(emptyKnownDict());
}

export function buildIgnoreSet() {
  const ig = loadIgnoreDict();
  const exact = new Set(ig.words);
  const lower = new Set(ig.words.map((w) => w.toLowerCase()));
  return {
    has(word) {
      if (!word) return false;
      return exact.has(word) || lower.has(word.toLowerCase());
    },
    size: ig.words.length,
  };
}

export function buildKnownTargetsSet() {
  const dict = loadSpellDict();
  const targets = new Set();
  for (const entry of Object.values(dict.corrections || {})) {
    if (entry?.to) targets.add(entry.to.toLowerCase());
  }
  return targets;
}

export function buildKnownSet() {
  const kn = loadKnownDict();
  const set = new Set(kn.words.map((w) => w.toLowerCase()));
  const dict = loadSpellDict();
  for (const entry of Object.values(dict.corrections || {})) {
    if (entry?.to && !/\s/.test(entry.to)) {
      const lower = entry.to.toLowerCase();
      if (lower.length >= 3 && !AMBIGUOUS_GRAMMAR_WORDS.has(lower)) {
        set.add(lower);
      }
    }
  }
  return set;
}

function applyLearnedCase(matchedWord, learnedTarget) {
  if (!learnedTarget) return '';
  if (matchedWord.toLowerCase() === learnedTarget.toLowerCase()) {
    return learnedTarget;
  }
  if (matchedWord.length >= 2 && HAS_UPPER_RE.test(matchedWord) && !HAS_LOWER_RE.test(matchedWord)) {
    return learnedTarget.toUpperCase();
  }
  if (HAS_UPPER_START_RE.test(matchedWord) && HAS_LOWER_START_RE.test(learnedTarget)) {
    return learnedTarget[0].toUpperCase() + learnedTarget.slice(1);
  }
  return learnedTarget;
}

/**
 * Check prose slices against local spell.json BEFORE any remote API call.
 * Returns exact original-document matches and intervals to omit from remote API text.
 */
export function findLocalSpellMatches(origText, unmaskedSegments, ignoreSet) {
  const dict = loadSpellDict();
  const entries = dict.corrections;
  if (!entries || !Object.keys(entries).length) {
    return { localMatches: [], coveredSpans: [] };
  }

  const localMatches = [];
  const coveredSpans = [];

  for (const seg of unmaskedSegments) {
    const slice = origText.slice(seg.origStart, seg.origEnd);
    WORD_SCAN_RE.lastIndex = 0;
    let m;
    while ((m = WORD_SCAN_RE.exec(slice)) !== null) {
      const w = m[0];
      if (ignoreSet?.has(w)) continue;
      const entry = entries[w] || entries[w.toLowerCase()];
      if (!entry?.to) continue;
      const suggested = applyLearnedCase(w, entry.to);
      if (!suggested || suggested === w) continue;

      const offset = seg.origStart + m.index;
      localMatches.push({
        offset,
        length: w.length,
        word: w,
        message: 'Learned local correction (spell.json)',
        suggestions: [suggested],
        issueType: 'misspelling',
        source: 'spell.json',
      });
      coveredSpans.push([offset, offset + w.length]);
    }
  }

  return { localMatches, coveredSpans };
}

export function exportSpellJson() {
  return JSON.stringify(loadSpellDict(), null, 2);
}

export function exportIgnoreJson() {
  return JSON.stringify(loadIgnoreDict(), null, 2);
}

export function exportCombinedDictJson() {
  return JSON.stringify({
    version: 2,
    app: 'win95-smart-spell-v2',
    exportedAt: new Date().toISOString(),
    spell: loadSpellDict(),
    ignore: loadIgnoreDict(),
    known: loadKnownDict(),
  }, null, 2);
}

export function restoreDictFromJsonText(jsonText, { merge = true } = {}) {
  let parsed;
  try {
    parsed = JSON.parse(String(jsonText || ''));
  } catch {
    throw new Error('Invalid JSON file. Could not parse dictionary data.');
  }

  let restoredSpell = 0;
  let restoredIgnore = 0;
  let restoredKnown = 0;

  const applySpell = (rawSpell) => {
    const incoming = normalizeSpellDict(rawSpell);
    const prev = merge ? loadSpellDict() : emptySpellDict();
    const corrections = { ...prev.corrections };
    for (const [k, v] of Object.entries(incoming.corrections)) {
      corrections[k] = v;
      restoredSpell += 1;
    }
    saveSpellDict({ ...prev, corrections });
  };

  const applyIgnore = (rawIgnore) => {
    const incoming = normalizeWordListDict(rawIgnore, MAX_IGNORE_WORDS);
    const prev = merge ? loadIgnoreDict() : emptyIgnoreDict();
    const words = [...prev.words];
    const seen = new Set(words.map((w) => w.toLowerCase()));
    for (const w of incoming.words) {
      if (!seen.has(w.toLowerCase())) {
        seen.add(w.toLowerCase());
        words.push(w);
      }
      restoredIgnore += 1;
    }
    saveIgnoreDict({ ...prev, words });
  };

  const applyKnown = (rawKnown) => {
    const incoming = normalizeWordListDict(rawKnown, MAX_KNOWN_WORDS);
    const prev = merge ? loadKnownDict() : emptyKnownDict();
    const words = [...prev.words];
    const seen = new Set(words.map((w) => w.toLowerCase()));
    for (const w of incoming.words) {
      const lower = w.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        words.push(lower);
      }
      restoredKnown += 1;
    }
    saveKnownDict({ ...prev, words });
  };

  if (Array.isArray(parsed)) {
    applyIgnore(parsed);
  } else if (parsed && typeof parsed === 'object') {
    const hasBundle = parsed.spell || parsed.ignore || parsed.known;
    if (hasBundle) {
      if (parsed.spell) applySpell(parsed.spell);
      if (parsed.ignore) applyIgnore(parsed.ignore);
      if (parsed.known) applyKnown(parsed.known);
    } else if (Array.isArray(parsed.words)) {
      applyIgnore(parsed);
    } else if (parsed.corrections && typeof parsed.corrections === 'object') {
      applySpell(parsed);
    } else {
      const entries = Object.entries(parsed).filter(([, v]) => typeof v === 'string');
      if (!entries.length) {
        throw new Error('Unrecognized dictionary JSON structure. Expected spell.json, ignore.json, or a backup bundle.');
      }
      applySpell(parsed);
    }
  } else {
    throw new Error('Unsupported JSON dictionary format.');
  }

  return { restoredSpell, restoredIgnore, restoredKnown, ...getDictStats() };
}
