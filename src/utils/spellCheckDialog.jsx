import { useState, useEffect, useRef, useCallback } from 'react';
import { Dialog } from '../os/widgets.jsx';
import { saveLocalFile, pickLocalFiles } from '../os/localFiles.js';

const DEFAULT_SPELL_LANGUAGES = [
  { id: 'auto', label: 'Auto Detect' },
  { id: 'en-GB', label: 'English (UK)' },
  { id: 'en-US', label: 'English (US)' },
  { id: 'el', label: 'Ελληνικά (GR)' },
];

let _modsPromise = null;
function loadSpellModules() {
  if (!_modsPromise) {
    _modsPromise = Promise.all([
      import('./spellCheck.js'),
      import('./spellDictionaries.js'),
    ]).then(([spellMod, dictMod]) => ({ spellMod, dictMod }));
  }
  return _modsPromise;
}

export default function SpellCheckDialog({
  scopeMode,
  getScopeText,
  onHighlightSpan,
  onReplaceSpan,
  onDictChange,
  onClose,
}) {
  const [lang, setLang] = useState('auto');
  const [languages, setLanguages] = useState(DEFAULT_SPELL_LANGUAGES);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [apiWarning, setApiWarning] = useState('');
  const [greeklishWarn, setGreeklishWarn] = useState(null);
  const [detectedLang, setDetectedLang] = useState('');
  const [skippedCount, setSkippedCount] = useState(0);
  const [sourceCounts, setSourceCounts] = useState({ local: 0, api: 0, cachedHits: 0, knownSkipped: 0, apiCalls: 0 });
  const [truncated, setTruncated] = useState(false);
  const [issues, setIssues] = useState([]);
  const [changeTo, setChangeTo] = useState('');
  const [checkedCount, setCheckedCount] = useState(0);
  const [dictStats, setDictStats] = useState({ spellCount: 0, ignoreCount: 0, knownCount: 0 });
  const [showDictPanel, setShowDictPanel] = useState(false);
  const [mergeRestore, setMergeRestore] = useState(true);
  const [dictFeedback, setDictFeedback] = useState(null);
  const abortRef = useRef(null);
  const modsRef = useRef(null);

  const cur = issues[0] || null;

  const ensureMods = useCallback(async () => {
    if (modsRef.current) return modsRef.current;
    const loaded = await loadSpellModules();
    modsRef.current = loaded;
    if (loaded.spellMod?.SPELL_LANGUAGES?.length) {
      setLanguages(loaded.spellMod.SPELL_LANGUAGES);
    }
    setDictStats(loaded.dictMod.getDictStats());
    return loaded;
  }, []);

  const refreshDictStats = useCallback(() => {
    const dictMod = modsRef.current?.dictMod;
    if (dictMod) setDictStats(dictMod.getDictStats());
  }, []);

  const syncIssueSelection = useCallback((nextIssues) => {
    const head = nextIssues[0];
    if (head) {
      setChangeTo(head.suggestions[0] || head.word);
      onHighlightSpan(head.offset, head.length);
    } else {
      setChangeTo('');
    }
  }, [onHighlightSpan]);

  const runCheck = useCallback(async (targetLang, bypassGreeklish = false) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const text = getScopeText();
    setCheckedCount(text.length);
    setLoading(true);
    setError('');
    setApiWarning('');
    setGreeklishWarn(null);
    setIssues([]);

    try {
      const { spellMod } = await ensureMods();
      if (ctrl.signal.aborted) return;

      const res = await spellMod.checkSpelling(text, {
        language: targetLang,
        signal: ctrl.signal,
        bypassGreeklish,
      });
      if (ctrl.signal.aborted) return;

      setSkippedCount(res.skippedIntervals || 0);
      setSourceCounts(res.sourceCounts || { local: 0, api: 0, cachedHits: 0, knownSkipped: 0, apiCalls: 0 });
      setApiWarning(res.apiWarning || '');
      refreshDictStats();

      if (res.greeklish) {
        setGreeklishWarn(res.greeklish);
        setLoading(false);
        return;
      }

      setDetectedLang(res.detectedLang || '');
      setTruncated(!!res.truncated);
      setIssues(res.matches);
      setLoading(false);
      syncIssueSelection(res.matches);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setLoading(false);
      setError(e?.message || 'Could not reach the spell check service.');
    }
  }, [ensureMods, getScopeText, syncIssueSelection]);

  useEffect(() => {
    runCheck(lang, false);
    return () => abortRef.current?.abort();
  }, [lang, runCheck]);

  const skipOnce = () => {
    if (!cur) return;
    const next = issues.slice(1);
    setIssues(next);
    syncIssueSelection(next);
  };

  const ignoreAndLearn = async () => {
    if (!cur) return;
    const { dictMod } = await ensureMods();
    dictMod.learnIgnoredWord(cur.word);
    refreshDictStats();
    onDictChange?.();
    const targetLower = cur.word.toLowerCase();
    const next = issues.slice(1).filter((m) => m.word.toLowerCase() !== targetLower);
    setIssues(next);
    syncIssueSelection(next);
  };

  const isSpanCurrent = (m) => {
    if (!m) return false;
    const text = getScopeText();
    return text.slice(m.offset, m.offset + m.length) === m.word;
  };

  const acceptOnce = async () => {
    if (!cur) return;
    if (!isSpanCurrent(cur)) {
      setApiWarning('Document was edited — refreshed issues cleanly.');
      runCheck(lang, !!greeklishWarn);
      return;
    }
    const replacement = changeTo;
    const diff = replacement.length - cur.length;
    const curEnd = cur.offset + cur.length;
    onReplaceSpan(cur.offset, cur.length, replacement);
    const { dictMod } = await ensureMods();
    dictMod.learnCorrection(cur.word, replacement);
    refreshDictStats();
    onDictChange?.();
    const next = issues.slice(1).map((m) => (
      m.offset >= curEnd ? { ...m, offset: m.offset + diff } : m
    ));
    setIssues(next);
    syncIssueSelection(next);
  };

  const acceptAll = async () => {
    if (!cur) return;
    const replacement = changeTo;
    const targetWord = cur.word;
    const matching = issues.filter((m) => m.word === targetWord);
    if (matching.some((m) => !isSpanCurrent(m))) {
      setApiWarning('Document was edited — refreshed issues cleanly.');
      runCheck(lang, !!greeklishWarn);
      return;
    }
    let remaining = issues.filter((m) => m.word !== targetWord);

    const sorted = [...matching].sort((a, b) => b.offset - a.offset);
    for (const m of sorted) {
      const diff = replacement.length - m.length;
      const mEnd = m.offset + m.length;
      onReplaceSpan(m.offset, m.length, replacement);
      remaining = remaining.map((r) => (
        r.offset >= mEnd ? { ...r, offset: r.offset + diff } : r
      ));
    }

    const { dictMod } = await ensureMods();
    dictMod.learnCorrection(targetWord, replacement);
    refreshDictStats();
    onDictChange?.();
    setIssues(remaining);
    syncIssueSelection(remaining);
  };

  const localFixable = issues.filter((m) => m.source === 'spell.json' && m.suggestions?.[0]);

  const fixAllLocal = () => {
    if (!localFixable.length) return;
    if (localFixable.some((m) => !isSpanCurrent(m))) {
      setApiWarning('Document was edited — refreshed issues cleanly.');
      runCheck(lang, !!greeklishWarn);
      return;
    }
    const localSet = new Set(localFixable);
    let remaining = issues.filter((m) => !localSet.has(m));
    const sorted = [...localFixable].sort((a, b) => b.offset - a.offset);

    for (const m of sorted) {
      const rep = m.suggestions[0];
      const diff = rep.length - m.length;
      const mEnd = m.offset + m.length;
      onReplaceSpan(m.offset, m.length, rep);
      remaining = remaining.map((r) => (
        r.offset >= mEnd ? { ...r, offset: r.offset + diff } : r
      ));
    }

    setIssues(remaining);
    syncIssueSelection(remaining);
  };

  const handleBackup = async (kind) => {
    try {
      const { dictMod } = await ensureMods();
      let data;
      let name;
      if (kind === 'spell') {
        data = dictMod.exportSpellJson();
        name = 'spell.json';
      } else if (kind === 'ignore') {
        data = dictMod.exportIgnoreJson();
        name = 'ignore.json';
      } else {
        data = dictMod.exportCombinedDictJson();
        name = 'win95-spell-dictionaries.json';
      }
      const saved = await saveLocalFile({
        data,
        name,
        mime: 'application/json',
        types: [{ description: 'JSON Dictionary', accept: { 'application/json': ['.json'] } }],
        forceDialog: true,
      });
      if (saved) {
        setDictFeedback({ type: 'ok', text: `Saved ${saved.name || name} (also synced in C:\\Windows).` });
      }
    } catch (e) {
      setDictFeedback({ type: 'err', text: e?.message || 'Could not export JSON dictionary.' });
    }
  };

  const handleRestore = async () => {
    try {
      const picked = await pickLocalFiles({
        accept: '.json,application/json',
        types: [{ description: 'JSON Dictionary', accept: { 'application/json': ['.json'] } }],
      });
      if (!picked?.file) return;
      const text = await picked.file.text();
      const { spellMod, dictMod } = await ensureMods();
      const res = dictMod.restoreDictFromJsonText(text, { merge: mergeRestore });
      spellMod.clearSpellCaches();
      refreshDictStats();
      onDictChange?.();
      setDictFeedback({
        type: 'ok',
        text: `Restored ${res.restoredSpell} spell, ${res.restoredIgnore} ignore & ${res.restoredKnown || 0} known (${mergeRestore ? 'merged' : 'replaced'}).`,
      });
      runCheck(lang, !!greeklishWarn);
    } catch (e) {
      setDictFeedback({ type: 'err', text: e?.message || 'Failed to restore JSON dictionary.' });
    }
  };

  const handleClearSpell = async () => {
    const { spellMod, dictMod } = await ensureMods();
    dictMod.clearSpellDict();
    spellMod.clearSpellCaches();
    refreshDictStats();
    onDictChange?.();
    setDictFeedback({ type: 'ok', text: 'Cleared learned corrections in spell.json.' });
    runCheck(lang, !!greeklishWarn);
  };

  const handleClearIgnore = async () => {
    const { spellMod, dictMod } = await ensureMods();
    dictMod.clearIgnoreDict();
    spellMod.clearSpellCaches();
    refreshDictStats();
    onDictChange?.();
    setDictFeedback({ type: 'ok', text: 'Cleared ignored words in ignore.json.' });
    runCheck(lang, !!greeklishWarn);
  };

  const handleClearKnown = async () => {
    const { spellMod, dictMod } = await ensureMods();
    dictMod.clearKnownDict();
    spellMod.clearSpellCaches();
    refreshDictStats();
    onDictChange?.();
    setDictFeedback({ type: 'ok', text: 'Cleared learned vocabulary & sentence cache.' });
    runCheck(lang, !!greeklishWarn);
  };

  const closeCleanly = () => {
    abortRef.current?.abort();
    onClose();
  };

  const savedApiUnits = (sourceCounts.cachedHits || 0) + (sourceCounts.knownSkipped || 0);

  return (
    <Dialog title="Spelling and grammar v2" modeless onClose={closeCleanly} width={472}>
      <div
        className="wp-spell-dlg"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            closeCleanly();
          }
        }}
      >
        <div className="wp-spell-top">
          <span className="wp-spell-scope">
            Scope: <b>{scopeMode === 'selection' ? 'Selection' : 'Document'}</b> ({checkedCount} ch)
            {skippedCount > 0 ? ` • ${skippedCount} filtered` : ''}
          </span>
          <div className="wp-spell-lang">
            <select
              className="field"
              aria-label="Spell Check Language"
              value={lang}
              onChange={(e) => setLang(e.target.value)}
              disabled={loading}
            >
              {languages.map((l) => (
                <option key={l.id} value={l.id}>{l.label}</option>
              ))}
            </select>
            <button
              type="button"
              className="btn"
              style={{ minWidth: 56 }}
              disabled={loading}
              onClick={() => runCheck(lang, false)}
            >
              Recheck
            </button>
          </div>
        </div>

        <div className="wp-spell-dictbar">
          <span className="wp-spell-dictcounts" title="Learned local dictionaries reduce API calls over time">
            Local: <b>spell</b> ({dictStats.spellCount}) · <b>ignore</b> ({dictStats.ignoreCount}) · <b>known</b> ({dictStats.knownCount || 0})
          </span>
          <button
            type="button"
            className={`btn${showDictPanel ? ' pressed' : ''}`}
            style={{ minWidth: 112, height: 21 }}
            onClick={() => setShowDictPanel((v) => !v)}
          >
            {showDictPanel ? 'Hide Backup/JSON' : 'Backup / Restore...'}
          </button>
        </div>

        {showDictPanel && (
          <div className="wp-spell-dict-panel sunken">
            <div className="wp-spell-dict-row">
              <button type="button" className="btn" onClick={() => handleBackup('spell')}>
                Backup spell.json
              </button>
              <button type="button" className="btn" onClick={() => handleBackup('ignore')}>
                Backup ignore.json
              </button>
              <button type="button" className="btn" onClick={() => handleBackup('bundle')}>
                Backup All (.json)
              </button>
            </div>
            <div className="wp-spell-dict-row">
              <button type="button" className="btn default" onClick={handleRestore}>
                Restore JSON...
              </button>
              <label className="wp-spell-merge-chk">
                <input
                  type="checkbox"
                  checked={mergeRestore}
                  onChange={(e) => setMergeRestore(e.target.checked)}
                />
                Merge with existing
              </label>
              <button
                type="button"
                className="btn"
                disabled={dictStats.spellCount === 0}
                onClick={handleClearSpell}
                title="Clear learned rules in spell.json"
              >
                Clear spell
              </button>
              <button
                type="button"
                className="btn"
                disabled={dictStats.ignoreCount === 0}
                onClick={handleClearIgnore}
                title="Clear learned words in ignore.json"
              >
                Clear ignore
              </button>
              <button
                type="button"
                className="btn"
                disabled={!dictStats.knownCount}
                onClick={handleClearKnown}
                title="Clear learned valid words & sentence cache"
              >
                Clear known
              </button>
            </div>
            {dictFeedback && (
              <div className={`wp-spell-dict-msg ${dictFeedback.type === 'err' ? 'is-err' : 'is-ok'}`}>
                {dictFeedback.text}
              </div>
            )}
          </div>
        )}

        {apiWarning && (
          <div className="wp-spell-dict-msg is-warn">
            {apiWarning}
          </div>
        )}

        {loading ? (
          <div className="wp-spell-state sunken">
            <b>Checking {scopeMode === 'selection' ? 'selected text' : 'document'}...</b>
            <span>Resolving spell.json, ignore.json &amp; known vocabulary locally before calling API.</span>
          </div>
        ) : greeklishWarn ? (
          <div className="wp-spell-state sunken wp-spell-warn">
            <b>Greeklish detected before API check</b>
            <span>
              Found Greek written in Latin characters ({greeklishWarn.matches.join(', ')}).
              Spell check works best on native Greek (Ελληνικά) or English text.
            </span>
            <div className="btn-row" style={{ justifyContent: 'flex-end', marginTop: 8, gap: 6 }}>
              <button type="button" className="btn default" onClick={() => runCheck(lang, true)}>
                Check Anyway
              </button>
              <button type="button" className="btn" onClick={closeCleanly}>Close</button>
            </div>
          </div>
        ) : error ? (
          <div className="wp-spell-state sunken wp-spell-err">
            <b>Spell check unavailable</b>
            <span>{error}</span>
            <div className="btn-row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
              <button type="button" className="btn default" onClick={() => runCheck(lang, true)}>Retry</button>
              <button type="button" className="btn" onClick={closeCleanly}>Close</button>
            </div>
          </div>
        ) : !cur ? (
          <div className="wp-spell-state sunken">
            <b>Spelling and grammar v2 check complete.</b>
            <span>
              No issues found{detectedLang ? ` (${detectedLang})` : ''}.
              {savedApiUnits > 0 ? ` Saved ${savedApiUnits} local/cached unit${savedApiUnits > 1 ? 's' : ''}.` : ''}
              {truncated ? ' (Checked first 6 chunks.)' : ''}
            </span>
            <div className="btn-row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
              <button type="button" className="btn default" onClick={closeCleanly}>OK</button>
            </div>
          </div>
        ) : (
          <div className="wp-spell-main">
            <div className="wp-spell-left">
              <div className="wp-spell-meta">
                <span className="wp-spell-meta-head">
                  <span>
                    Issue 1 of {issues.length}{detectedLang ? ` • ${detectedLang}` : ''}
                    {sourceCounts.apiCalls === 0 ? ' • 0 API calls' : ''}
                  </span>
                  <span className={`wp-spell-src ${cur.source === 'spell.json' ? 'is-local' : 'is-api'}`}>
                    {cur.source === 'spell.json' ? 'spell.json' : 'API'}
                  </span>
                </span>
                <span className="wp-spell-msg" title={cur.message}>{cur.message}</span>
              </div>

              <label className="wp-spell-lbl">Not in dictionary / Flagged (click to locate in doc):</label>
              <input
                className="field wp-spell-flagged"
                readOnly
                value={cur.word}
                title="Click to highlight & locate this word in the document"
                onClick={() => {
                  if (isSpanCurrent(cur)) onHighlightSpan(cur.offset, cur.length);
                }}
              />

              <label className="wp-spell-lbl" htmlFor="wp-spell-change">Change to:</label>
              <input
                id="wp-spell-change"
                className="field"
                value={changeTo}
                onChange={(e) => setChangeTo(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && changeTo) {
                    e.preventDefault();
                    acceptOnce();
                  }
                }}
              />

              <label className="wp-spell-lbl">Suggestions:</label>
              <select
                className="field wp-spell-list"
                size={4}
                value={changeTo}
                onChange={(e) => setChangeTo(e.target.value)}
                onDoubleClick={acceptOnce}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && changeTo) {
                    e.preventDefault();
                    acceptOnce();
                  }
                }}
              >
                {cur.suggestions.length ? (
                  cur.suggestions.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))
                ) : (
                  <option disabled value="">(No suggestions — type above)</option>
                )}
              </select>
            </div>

            <div className="wp-spell-btns">
              <button
                type="button"
                className="btn default"
                disabled={!changeTo}
                title="Apply correction and auto-learn in spell.json"
                onClick={acceptOnce}
              >
                Accept
              </button>
              <button
                type="button"
                className="btn"
                disabled={!changeTo}
                title="Apply to all matching words and auto-learn in spell.json"
                onClick={acceptAll}
              >
                Accept All
              </button>
              {localFixable.length > 1 && (
                <button
                  type="button"
                  className="btn"
                  title="Apply all learned spell.json corrections in one click"
                  onClick={fixAllLocal}
                >
                  Fix Local ({localFixable.length})
                </button>
              )}
              <button
                type="button"
                className="btn"
                title="Ignore word and auto-save to ignore.json"
                onClick={ignoreAndLearn}
              >
                Ignore
              </button>
              <button
                type="button"
                className="btn"
                title="Skip this single occurrence without saving to ignore.json"
                onClick={skipOnce}
              >
                Skip Once
              </button>
              <button type="button" className="btn" onClick={closeCleanly}>Close</button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
