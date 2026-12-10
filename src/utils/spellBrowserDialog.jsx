import { useState, useEffect, useRef } from 'react';

const BROWSER_SPELL_LANGS = [
  { id: 'auto', label: 'Auto (Browser Default)' },
  { id: 'en-US', label: 'English (US)' },
  { id: 'en-GB', label: 'English (UK)' },
  { id: 'el', label: 'Ελληνικά (Greek)' },
  { id: 'fr', label: 'Français (French)' },
  { id: 'de', label: 'Deutsch (German)' },
  { id: 'es', label: 'Español (Spanish)' },
  { id: 'it', label: 'Italiano (Italian)' },
  { id: 'pt', label: 'Português (Portuguese)' },
];

const HELP_PLATFORMS = [
  {
    id: 'chrome',
    label: 'Chrome',
    steps: [
      'Click ⋮ (top-right) → Settings → Languages.',
      'Turn ON Spell check (Basic or Enhanced).',
      'Enable your languages, then right-click underlined words.',
    ],
    tip: 'Right-click in the doc → Spell check to switch language fast.',
  },
  {
    id: 'edge',
    label: 'Edge',
    steps: [
      'Click ⋯ (top-right) → Settings → Languages.',
      'Turn ON Check spelling / Writing assistance (Microsoft Editor or Basic).',
      'Enable your languages, then right-click underlined words.',
    ],
    tip: 'Right-click in the doc → Writing assistance to pick spell language.',
  },
  {
    id: 'firefox',
    label: 'Firefox',
    steps: [
      'Click ☰ (top-right) → Settings → General → Language.',
      'Check "Check your spelling as you type".',
      'Right-click the doc → Languages to add or select dictionaries.',
    ],
    tip: 'Firefox lets you enable multiple dictionaries at once.',
  },
  {
    id: 'android',
    label: 'Android',
    steps: [
      'Open Phone Settings → System → Languages & input → Spell checker.',
      'Turn ON Use spell checker (Gboard / Android Spell Checker).',
      'Tap any red-underlined word in the doc for instant fixes.',
    ],
    tip: 'Gboard also highlights typos on the suggestion strip above keys.',
  },
  {
    id: 'iphone',
    label: 'iPhone',
    steps: [
      'Open iPhone Settings → General → Keyboard.',
      'Turn ON Check Spelling (and Auto-Correction if preferred).',
      'Tap red-underlined words in the doc to apply replacements.',
    ],
    tip: 'Add extra keyboards under Keyboards for multi-language checks.',
  },
];

function detectPlatformTab() {
  if (typeof navigator === 'undefined') return 'chrome';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iphone';
  if (/Android/i.test(ua)) return 'android';
  if (/Edg\//i.test(ua)) return 'edge';
  if (/Firefox\//i.test(ua)) return 'firefox';
  return 'chrome';
}

function PlatformIcon({ id }) {
  if (id === 'chrome' || id === 'edge' || id === 'firefox') {
    return (
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="9" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <path d="M5.5 13.5h5M8 11.5v2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <rect x="4.5" y="1.5" width="7" height="13" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="8" cy="12.2" r="0.8" fill="currentColor" />
    </svg>
  );
}

export default function SpellBrowserDialog({
  enabled,
  onToggle,
  lang,
  onLangChange,
  onFocusDoc,
  onOpenSpellV2,
  onClose,
}) {
  const [tab, setTab] = useState(detectPlatformTab);
  const popRef = useRef(null);
  const [pos, setPos] = useState(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 960;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
    const w = Math.min(346, vw - 16);
    return {
      left: Math.max(8, vw - w - 18),
      top: Math.max(8, Math.min(48, Math.max(8, vh - 510))),
    };
  });

  useEffect(() => {
    const clamp = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = popRef.current?.getBoundingClientRect();
      const pw = rect?.width || 346;
      setPos((p) => {
        const left = Math.max(4, Math.min(p.left, Math.max(4, vw - pw - 4)));
        const top = Math.max(4, Math.min(p.top, Math.max(4, vh - 80)));
        return left === p.left && top === p.top ? p : { left, top };
      });
    };
    clamp();
    window.addEventListener('resize', clamp);
    return () => window.removeEventListener('resize', clamp);
  }, []);

  const startDrag = (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    const sl = pos.left;
    const st = pos.top;
    const pw = popRef.current?.getBoundingClientRect()?.width || 346;
    const mv = (ev) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setPos({
        left: Math.max(4, Math.min(sl + (ev.clientX - sx), Math.max(4, vw - pw - 4))),
        top: Math.max(4, Math.min(st + (ev.clientY - sy), Math.max(4, vh - 60))),
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };

  const activeHelp = HELP_PLATFORMS.find((p) => p.id === tab) || HELP_PLATFORMS[0];

  return (
    <div
      ref={popRef}
      className="wp-bs-dlg"
      style={{ left: pos.left, top: pos.top }}
      role="dialog"
      aria-modal="false"
      aria-label="Spell using browser"
      onContextMenu={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="wp-bs-head" onPointerDown={startDrag}>
        <div className="wp-bs-title-wrap">
          <span className="wp-bs-badge" aria-hidden="true">
            <svg viewBox="0 0 16 16" width="15" height="15">
              <circle cx="8" cy="8" r="6" fill="none" stroke="#fff" strokeWidth="1.25" />
              <ellipse cx="8" cy="8" rx="2.9" ry="6" fill="none" stroke="#fff" strokeWidth="1.1" />
              <path d="M2.5 6.2h11M2.5 9.8h11" stroke="#fff" strokeWidth="1.1" />
            </svg>
          </span>
          <span className="wp-bs-title">Spell using browser</span>
        </div>
        <button
          type="button"
          className="wp-bs-close"
          onClick={onClose}
          title="Close (Esc)"
          aria-label="Close Spell using browser"
        >
          ✕
        </button>
      </div>

      <div className="wp-bs-body">
        <div className="wp-bs-condex" role="status" aria-live="polite">
          <div className="wp-bs-condex-head">
            <span className="wp-bs-condex-dot" aria-hidden="true" />
            <span className="wp-bs-condex-label">CONDEX NOT ACTIVE</span>
          </div>
          <div className="wp-bs-condex-sub">
            Document right-click menu is paused while this panel is open so your browser&apos;s spellcheck menu appears on right-click.
          </div>
        </div>

        <div className="wp-bs-card">
          <div className="wp-bs-toggle-row">
            <div className="wp-bs-toggle-info">
              <div className="wp-bs-toggle-title">
                <span className={'wp-bs-chk ' + (enabled ? 'on' : '')} aria-hidden="true">
                  <svg viewBox="0 0 16 16" width="14" height="14">
                    <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    <path d="M5 8.2l2 2 4-4.2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <span>Enable browser Spell check</span>
              </div>
              <div className="wp-bs-toggle-sub">
                {enabled
                  ? 'Active on editor. Right-click underlined words for fixes.'
                  : 'Paused on editor. Turn ON to show browser underlines.'}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              className={'wp-bs-switch ' + (enabled ? 'on' : '')}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onToggle(!enabled);
                onFocusDoc?.();
              }}
              title={enabled ? 'Disable browser spell check' : 'Enable browser spell check'}
            >
              <span className="wp-bs-knob" />
            </button>
          </div>

          <div className="wp-bs-lang-row">
            <span className="wp-bs-lang-lbl">
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M2 4h7M5.5 2.5V4M3.5 4c.4 2.3 1.7 4 3.5 5M7 4c-.4 2-1.5 3.6-3.5 4.8M9 13.5l2.5-6.5 2.5 6.5M9.8 11.5h3.4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Doc Lang:</span>
            </span>
            <select
              className="wp-bs-select"
              aria-label="Browser Spell Check Document Language"
              value={lang}
              onChange={(e) => {
                onLangChange(e.target.value);
                onFocusDoc?.();
              }}
            >
              {BROWSER_SPELL_LANGS.map((l) => (
                <option key={l.id} value={l.id}>{l.label}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="wp-bs-card">
          <div className="wp-bs-help-head">
            <span className="wp-bs-help-title">
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <circle cx="8" cy="8" r="6.5" fill="none" stroke="#2563eb" strokeWidth="1.3" />
                <path d="M6.4 6.2a1.7 1.7 0 0 1 3.2.5c0 1-1.6 1.3-1.6 2.3M8 11.4v.4" fill="none" stroke="#2563eb" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
              <span>Smart Short Help</span>
            </span>
            <span className="wp-bs-help-sub">Activate in browser</span>
          </div>

          <div className="wp-bs-tabs" role="tablist" aria-label="Browser platforms">
            {HELP_PLATFORMS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={tab === p.id}
                className={'wp-bs-tab ' + (tab === p.id ? 'on' : '')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setTab(p.id)}
              >
                <PlatformIcon id={p.id} />
                <span>{p.label}</span>
              </button>
            ))}
          </div>

          <div className="wp-bs-guide" role="tabpanel">
            <div className="wp-bs-guide-top">
              <span className="wp-bs-guide-name">{activeHelp.label}</span>
              <span className="wp-bs-steps-pill">3 quick steps</span>
            </div>
            <ol className="wp-bs-steps">
              {activeHelp.steps.map((step, i) => (
                <li key={i}>
                  <span className="wp-bs-step-num">{i + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <div className="wp-bs-tip">Tip: {activeHelp.tip}</div>
          </div>
        </div>
      </div>

      <div className="wp-bs-foot">
        <span className="wp-bs-foot-note">Need offline dictionary?</span>
        <div className="wp-bs-foot-actions">
          <button
            type="button"
            className="wp-bs-v2-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onOpenSpellV2}
          >
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <path d="M8 1.5l1.2 3.3 3.3 1.2-3.3 1.2L8 10.5 6.8 7.2 3.5 6l3.3-1.2zM12.5 10l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" fill="#fff" />
            </svg>
            <span>Spell Check v2</span>
          </button>
        </div>
      </div>
    </div>
  );
}
