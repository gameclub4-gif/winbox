import { useState, useRef, useEffect, useCallback } from 'react';

export const VOICE_LANGUAGES = [
  { id: 'auto', label: 'Auto (GB + GR)' },
  { id: 'en-GB', label: 'English (UK)' },
  { id: 'el-GR', label: 'Ελληνικά (GR)' },
];

const HAS_GREEK_RE = /[\u0370-\u03FF\u1F00-\u1FFF]/;
const MULTI_LATIN_RE = /[A-Za-z]{2,}(?:\s+[A-Za-z]{2,})+/;
const HAS_LATIN_WORD_RE = /[A-Za-z]{3,}/;

export function isSpeechSupported() {
  if (typeof window === 'undefined') return false;
  return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function formatDictatedChunk(rawTranscript, charBefore = '') {
  const clean = (rawTranscript || '').trim();
  if (!clean) return '';
  const needsSpace =
    !!charBefore &&
    !/[\s([{"'<]/.test(charBefore) &&
    !/^[.,!?;:)\]}»]/.test(clean);
  return (needsSpace ? ' ' : '') + clean;
}

function getSpeechCtor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function inferInitialAutoLang(contextText = '') {
  const sample = (contextText || '').slice(-120);
  if (HAS_GREEK_RE.test(sample)) return 'el-GR';
  if (HAS_LATIN_WORD_RE.test(sample)) return 'en-GB';
  // On empty document: el-GR recognizes Greek natively AND Latin/English words,
  // whereas en-GB mangles Greek speech into English words.
  return 'el-GR';
}

export function useVoiceDictation({ onResult, onError, getContextText } = {}) {
  const [listening, setListening] = useState(false);
  const [lang, setLang] = useState('auto');
  const [activeLang, setActiveLang] = useState('el-GR');
  const [interim, setInterim] = useState('');

  const recRef = useRef(null);
  const wantsRef = useRef(false);
  const langRef = useRef('auto');
  const autoSubLangRef = useRef('el-GR');
  const sessionIdRef = useRef(0);
  const finalizedIdxRef = useRef(-1);
  const abortRetryRef = useRef(0);
  const restartTimerRef = useRef(null);

  const onResultRef = useRef(onResult);
  const onErrorRef = useRef(onError);
  const getContextRef = useRef(getContextText);
  onResultRef.current = onResult;
  onErrorRef.current = onError;
  getContextRef.current = getContextText;
  langRef.current = lang;

  const clearRestartTimer = () => {
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  };

  const destroyRecognizer = useCallback(() => {
    clearRestartTimer();
    sessionIdRef.current += 1;
    const rec = recRef.current;
    recRef.current = null;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.abort ? rec.abort() : rec.stop();
      } catch { /* ignore */ }
    }
  }, []);

  const spawnRecognizer = useCallback((requestedMode, explicitAutoLang = null) => {
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      wantsRef.current = false;
      setListening(false);
      onErrorRef.current?.('Voice dictation is not supported in this browser. Use Chrome, Edge, or Safari.');
      return;
    }

    destroyRecognizer();
    const mySession = ++sessionIdRef.current;
    finalizedIdxRef.current = -1;

    let targetLang = requestedMode;
    if (!targetLang || targetLang === 'auto') {
      targetLang = explicitAutoLang || inferInitialAutoLang(getContextRef.current?.() || '');
      autoSubLangRef.current = targetLang;
    } else if (targetLang !== 'en-GB' && targetLang !== 'el-GR') {
      targetLang = 'en-GB';
    }
    setActiveLang(targetLang);

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.lang = targetLang;

    rec.onresult = (event) => {
      if (mySession !== sessionIdRef.current || !wantsRef.current) return;
      let finalChunk = '';
      let interimChunk = '';
      let lowestFinalConf = 1;
      const startIdx = Math.max(0, event.resultIndex || 0);

      for (let i = startIdx; i < event.results.length; i++) {
        const res = event.results[i];
        const alt = res?.[0];
        const t = alt?.transcript || '';
        if (res.isFinal) {
          if (i <= finalizedIdxRef.current) continue;
          finalizedIdxRef.current = i;
          finalChunk += t;
          if (typeof alt?.confidence === 'number' && alt.confidence > 0) {
            lowestFinalConf = Math.min(lowestFinalConf, alt.confidence);
          }
        } else {
          interimChunk += t;
        }
      }

      abortRetryRef.current = 0;
      setInterim(interimChunk.trim());

      const cleanedFinal = finalChunk.trim();
      if (cleanedFinal) {
        onResultRef.current?.(finalChunk);

        // Adaptive bilingual switch in Auto (GB + GR) mode between sentences
        if (langRef.current === 'auto') {
          const cur = autoSubLangRef.current;
          if (cur === 'el-GR' && MULTI_LATIN_RE.test(cleanedFinal) && !HAS_GREEK_RE.test(cleanedFinal)) {
            autoSubLangRef.current = 'en-GB';
            setActiveLang('en-GB');
            clearRestartTimer();
            restartTimerRef.current = setTimeout(() => {
              if (wantsRef.current && langRef.current === 'auto') {
                spawnRecognizer('auto', 'en-GB');
              }
            }, 180);
          } else if (cur === 'en-GB' && (lowestFinalConf < 0.72 || HAS_GREEK_RE.test(getContextRef.current?.() || ''))) {
            autoSubLangRef.current = 'el-GR';
            setActiveLang('el-GR');
            clearRestartTimer();
            restartTimerRef.current = setTimeout(() => {
              if (wantsRef.current && langRef.current === 'auto') {
                spawnRecognizer('auto', 'el-GR');
              }
            }, 180);
          }
        }
      }
    };

    rec.onerror = (event) => {
      if (mySession !== sessionIdRef.current) return;
      const code = event?.error || '';
      if (code === 'no-speech') return;
      if (code === 'aborted') {
        abortRetryRef.current += 1;
        if (abortRetryRef.current <= 4) return;
      }
      wantsRef.current = false;
      setListening(false);
      setInterim('');
      const msgMap = {
        'not-allowed': 'Microphone permission was denied. Allow microphone access in your browser to use dictation.',
        'service-not-allowed': 'Speech recognition service is blocked in this browser or context.',
        'audio-capture': 'No microphone was detected. Connect a microphone and try again.',
        network: 'Speech recognition requires an active internet connection in this browser.',
        aborted: 'Microphone recognition was interrupted. Click the microphone button to resume.',
      };
      onErrorRef.current?.(msgMap[code] || `Voice dictation error: ${code || 'unknown'}`);
    };

    rec.onend = () => {
      if (mySession !== sessionIdRef.current) return;
      setInterim('');
      if (recRef.current === rec) recRef.current = null;
      if (wantsRef.current) {
        clearRestartTimer();
        const delay = abortRetryRef.current > 0 ? 380 : 220;
        restartTimerRef.current = setTimeout(() => {
          if (wantsRef.current && mySession === sessionIdRef.current) {
            spawnRecognizer(langRef.current, langRef.current === 'auto' ? autoSubLangRef.current : null);
          }
        }, delay);
      } else {
        setListening(false);
      }
    };

    recRef.current = rec;
    try {
      rec.start();
    } catch (e) {
      wantsRef.current = false;
      setListening(false);
      setInterim('');
      onErrorRef.current?.(e?.message || 'Could not start microphone dictation.');
    }
  }, [destroyRecognizer]);

  const start = useCallback((overrideLang) => {
    const useLang = overrideLang ?? langRef.current;
    abortRetryRef.current = 0;
    wantsRef.current = true;
    setListening(true);
    setInterim('');
    spawnRecognizer(useLang);
  }, [spawnRecognizer]);

  const stop = useCallback(() => {
    wantsRef.current = false;
    abortRetryRef.current = 0;
    setListening(false);
    setInterim('');
    destroyRecognizer();
  }, [destroyRecognizer]);

  const toggle = useCallback(() => {
    if (wantsRef.current) stop();
    else start();
  }, [start, stop]);

  const changeLang = useCallback((nextLang) => {
    const safeLang = VOICE_LANGUAGES.some((l) => l.id === nextLang) ? nextLang : 'auto';
    setLang(safeLang);
    langRef.current = safeLang;
    abortRetryRef.current = 0;
    if (safeLang === 'en-GB' || safeLang === 'el-GR') {
      autoSubLangRef.current = safeLang;
      setActiveLang(safeLang);
    }
    if (wantsRef.current) {
      spawnRecognizer(safeLang);
    }
  }, [spawnRecognizer]);

  useEffect(() => () => {
    wantsRef.current = false;
    destroyRecognizer();
  }, [destroyRecognizer]);

  return {
    listening,
    lang,
    activeLang,
    interim,
    supported: isSpeechSupported(),
    start,
    stop,
    toggle,
    changeLang,
  };
}
