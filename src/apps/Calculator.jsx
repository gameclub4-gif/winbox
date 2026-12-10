import { useState, useEffect, useCallback, useRef } from 'react';
import { useOS } from '../os/OS.jsx';
import { MenuBar, Dialog } from '../os/widgets.jsx';

const RADIX = { hex: 16, dec: 10, oct: 8, bin: 2 };
const WORD_MASK = { dword: 0xffffffff, word: 0xffff, byte: 0xff };
const WORD_BITS = { dword: 32, word: 16, byte: 8 };

const PREC = {
  or: 1,
  xor: 1,
  and: 2,
  lsh: 3,
  rsh: 3,
  '+': 4,
  '-': 4,
  '*': 5,
  '/': 5,
  mod: 5,
  pow: 6,
  root: 6,
};

function maskWord(n, wordSize) {
  const t = Math.trunc(Number.isFinite(n) ? n : 0);
  if (wordSize === 'byte') return t & 0xff;
  if (wordSize === 'word') return t & 0xffff;
  return t >>> 0;
}

function toSignedWord(u, wordSize) {
  const bits = WORD_BITS[wordSize] || 32;
  const shift = 32 - bits;
  return (u << shift) >> shift;
}

function fmtNum(n, base = 'dec', wordSize = 'dword', fe = false) {
  if (!Number.isFinite(n)) return null;
  if (base !== 'dec') {
    const u = maskWord(n, wordSize);
    return u.toString(RADIX[base]).toUpperCase();
  }
  if (Object.is(n, -0) || n === 0) return fe ? '0.e+0' : '0';
  if (fe) {
    return n.toExponential(10).replace(/(\.\d*?[1-9])0+e/, '$1e').replace(/\.0+e/, '.e');
  }
  let s = parseFloat(n.toPrecision(14)).toString();
  if (s.includes('e')) s = n.toExponential(8).replace(/\.?0+e/, 'e');
  return s;
}

function parseDisp(disp, base, wordSize) {
  if (base === 'dec') {
    const v = parseFloat(disp);
    return Number.isFinite(v) ? v : 0;
  }
  const clean = disp.replace(/[^0-9a-fA-F]/g, '');
  if (!clean) return 0;
  const u = parseInt(clean, RADIX[base]);
  if (!Number.isFinite(u)) return 0;
  return toSignedWord(maskWord(u, wordSize), wordSize);
}

function fact(n) {
  if (n < 0 || n > 170 || !Number.isInteger(n)) return NaN;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function decToDms(degVal) {
  const sign = degVal < 0 ? -1 : 1;
  const abs = Math.abs(degVal);
  const d = Math.floor(abs);
  const minFloat = (abs - d) * 60;
  const m = Math.floor(minFloat);
  const s = (minFloat - m) * 60;
  return sign * (d + m / 100 + s / 10000);
}

function dmsToDec(dmsVal) {
  const sign = dmsVal < 0 ? -1 : 1;
  const abs = Math.abs(dmsVal);
  const d = Math.floor(abs);
  const frac = (abs - d) * 100;
  const m = Math.floor(frac + 1e-11);
  const s = (frac - m) * 100;
  return sign * (d + m / 60 + s / 3600);
}

function applyBinOp(a, op, b, base, wordSize) {
  if (base !== 'dec') {
    const ia = maskWord(a, wordSize);
    const ib = maskWord(b, wordSize);
    const sa = toSignedWord(ia, wordSize);
    const sb = toSignedWord(ib, wordSize);
    switch (op) {
      case '+': return maskWord(sa + sb, wordSize);
      case '-': return maskWord(sa - sb, wordSize);
      case '*': return maskWord(Math.imul(ia, ib), wordSize);
      case '/': return sb === 0 ? NaN : maskWord(Math.trunc(sa / sb), wordSize);
      case 'mod': return sb === 0 ? NaN : maskWord(sa % sb, wordSize);
      case 'pow': return maskWord(Math.pow(sa, sb), wordSize);
      case 'root': return sb === 0 ? NaN : maskWord(Math.pow(sa, 1 / sb), wordSize);
      case 'and': return (ia & ib) & WORD_MASK[wordSize];
      case 'or': return (ia | ib) & WORD_MASK[wordSize];
      case 'xor': return (ia ^ ib) & WORD_MASK[wordSize];
      case 'lsh': return ib >= 32 ? 0 : (ia << ib) & WORD_MASK[wordSize];
      case 'rsh': return ib >= 32 ? 0 : (ia >>> ib) & WORD_MASK[wordSize];
      default: return ia;
    }
  }
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return b === 0 ? NaN : a / b;
    case 'mod': return b === 0 ? NaN : a % b;
    case 'pow': return Math.pow(a, b);
    case 'root': return b === 0 ? NaN : Math.pow(a, 1 / b);
    case 'and': return Math.trunc(a) & Math.trunc(b);
    case 'or': return Math.trunc(a) | Math.trunc(b);
    case 'xor': return Math.trunc(a) ^ Math.trunc(b);
    case 'lsh': return Math.trunc(a) << Math.trunc(b);
    case 'rsh': return Math.trunc(a) >> Math.trunc(b);
    default: return b;
  }
}

const init = {
  disp: '0',
  frames: [[]], // array of pending [{ acc, op }], last frame is active paren scope
  lastRepeat: null, // { op, rhs } for repeated '='
  fresh: true,
  expEntry: false,
  mem: 0,
  hasMem: false,
  err: null,
};

export default function Calculator({ win, active }) {
  const os = useOS();
  const [sci, setSci] = useState(false);
  const [s, setS] = useState(init);
  const [base, setBase] = useState('dec'); // 'hex' | 'dec' | 'oct' | 'bin'
  const [angle, setAngle] = useState('deg'); // 'deg' | 'rad' | 'grad'
  const [wordSize, setWordSize] = useState('dword'); // 'dword' | 'word' | 'byte'
  const [inv, setInv] = useState(false);
  const [hyp, setHyp] = useState(false);
  const [feMode, setFeMode] = useState(false);
  const [stats, setStats] = useState([]);
  const [showStats, setShowStats] = useState(false);
  const [statSel, setStatSel] = useState(0);
  const stRef = useRef({});
  stRef.current = { s, sci, base, angle, wordSize, inv, hyp, feMode, stats };

  const curVal = (st) => parseDisp(st.disp, base, wordSize);

  const upd = useCallback((fn) => {
    setS((p) => (p.err && !fn.allowErr ? p : fn(p)));
  }, []);

  const makeResult = useCallback((p, r, extra = {}) => {
    const f = fmtNum(r, base, wordSize, feMode);
    if (f === null) {
      return {
        ...p,
        err: r === r ? 'Overflow' : (p.frames.at(-1)?.at(-1)?.op === '/' ? 'Cannot divide by zero' : 'Invalid input'),
        fresh: true,
        expEntry: false,
        ...extra,
      };
    }
    return { ...p, disp: f, fresh: true, expEntry: false, ...extra };
  }, [base, wordSize, feMode]);

  const digit = (d) => {
    const dv = parseInt(d, 16);
    if (Number.isNaN(dv) || dv >= RADIX[base]) return;
    upd((p) => {
      if (p.expEntry && !p.fresh && base === 'dec') {
        const ei = p.disp.indexOf('e');
        if (ei >= 0) {
          const mant = p.disp.slice(0, ei);
          const sign = p.disp[ei + 1] === '-' ? '-' : '+';
          const expDigits = p.disp.slice(ei + 2);
          const nextExp = expDigits === '0' ? d : (expDigits.length < 3 ? expDigits + d : expDigits);
          return { ...p, disp: `${mant}e${sign}${nextExp}` };
        }
      }
      const maxLen = base === 'bin' ? WORD_BITS[wordSize] : base === 'oct' ? 11 : base === 'hex' ? 8 : 16;
      if (p.fresh) {
        return { ...p, disp: d, fresh: false, expEntry: false };
      }
      if (p.disp === '0') return { ...p, disp: d };
      if (p.disp === '-0') return { ...p, disp: '-' + d };
      return p.disp.length < maxLen ? { ...p, disp: p.disp + d } : p;
    });
  };

  const dot = () => {
    if (base !== 'dec') return;
    upd((p) => {
      if (p.fresh) return { ...p, disp: '0.', fresh: false, expEntry: false };
      if (p.disp.includes('.') || p.expEntry) return p;
      return { ...p, disp: p.disp + '.' };
    });
  };

  const enterExp = () => {
    if (base !== 'dec') return;
    upd((p) => {
      if (p.fresh) return { ...p, disp: '1.e+0', fresh: false, expEntry: true };
      if (p.disp.includes('e')) return p;
      const baseStr = p.disp.includes('.') ? p.disp : p.disp + '.';
      return { ...p, disp: baseStr + 'e+0', expEntry: true };
    });
  };

  const neg = () => {
    upd((p) => {
      if (p.expEntry && base === 'dec') {
        const ei = p.disp.indexOf('e');
        if (ei >= 0) {
          const sign = p.disp[ei + 1] === '-' ? '+' : '-';
          return { ...p, disp: p.disp.slice(0, ei + 1) + sign + p.disp.slice(ei + 2) };
        }
      }
      if (base !== 'dec') {
        const next = -curVal(p);
        const f = fmtNum(next, base, wordSize, feMode);
        return f === null ? p : { ...p, disp: f };
      }
      if (p.disp === '0' || p.disp === '0.') return p;
      return { ...p, disp: p.disp.startsWith('-') ? p.disp.slice(1) : '-' + p.disp };
    });
  };

  const back = () => {
    upd((p) => {
      if (p.fresh) return p;
      if (p.expEntry && base === 'dec') {
        const ei = p.disp.indexOf('e');
        if (ei >= 0) {
          const expPart = p.disp.slice(ei + 2);
          if (expPart.length > 1) return { ...p, disp: p.disp.slice(0, -1) };
          if (expPart === '0') return { ...p, disp: p.disp.slice(0, ei), expEntry: false };
          return { ...p, disp: p.disp.slice(0, ei + 2) + '0' };
        }
      }
      if (p.disp.length <= 1 || (p.disp.length === 2 && p.disp.startsWith('-'))) {
        return { ...p, disp: '0', fresh: true };
      }
      return { ...p, disp: p.disp.slice(0, -1) };
    });
  };

  const ce = () => setS((p) => ({ ...p, disp: '0', fresh: true, expEntry: false, err: null }));
  ce.allowErr = true;

  const clear = () => setS((p) => ({ ...init, mem: p.mem, hasMem: p.hasMem }));
  clear.allowErr = true;

  const op = (nextOp) => {
    upd((p) => {
      let val = curVal(p);
      const frames = p.frames.map((fr) => [...fr]);
      const chain = frames[frames.length - 1];

      if (p.fresh && chain.length > 0) {
        chain[chain.length - 1] = { ...chain[chain.length - 1], op: nextOp };
        return { ...p, frames, expEntry: false };
      }

      const nextPrec = PREC[nextOp] || 4;
      while (chain.length > 0 && (PREC[chain[chain.length - 1].op] || 4) >= nextPrec) {
        const prev = chain.pop();
        val = applyBinOp(prev.acc, prev.op, val, base, wordSize);
        if (!Number.isFinite(val)) {
          return { ...p, err: Number.isNaN(val) && prev.op === '/' ? 'Cannot divide by zero' : 'Invalid input', fresh: true, expEntry: false };
        }
      }

      chain.push({ acc: val, op: nextOp });
      const f = fmtNum(val, base, wordSize, feMode);
      if (f === null) return { ...p, err: 'Overflow', fresh: true, expEntry: false };
      return { ...p, disp: f, frames, fresh: true, expEntry: false, lastRepeat: null };
    });
    if (inv) setInv(false);
  };

  const openParen = () => {
    upd((p) => {
      if (p.frames.length >= 26) return p;
      return { ...p, frames: [...p.frames, []], fresh: true, expEntry: false };
    });
  };

  const closeParen = () => {
    upd((p) => {
      if (p.frames.length <= 1) return p;
      const frames = p.frames.map((fr) => [...fr]);
      const chain = frames.pop();
      let val = curVal(p);
      while (chain.length > 0) {
        const prev = chain.pop();
        val = applyBinOp(prev.acc, prev.op, val, base, wordSize);
        if (!Number.isFinite(val)) {
          return { ...p, err: Number.isNaN(val) && prev.op === '/' ? 'Cannot divide by zero' : 'Invalid input', fresh: true, expEntry: false };
        }
      }
      return makeResult(p, val, { frames });
    });
  };

  const eq = () => {
    upd((p) => {
      const frames = p.frames.map((fr) => [...fr]);
      let val = curVal(p);
      const hasPending = frames.some((fr) => fr.length > 0) || frames.length > 1;

      if (!hasPending) {
        if (!p.lastRepeat) return { ...p, fresh: true, expEntry: false };
        const res = applyBinOp(val, p.lastRepeat.op, p.lastRepeat.rhs, base, wordSize);
        return makeResult(p, res, { frames: [[]], lastRepeat: p.lastRepeat });
      }

      let lastOpUsed = null;
      let lastRhsUsed = val;
      while (frames.length > 0) {
        const chain = frames.pop();
        while (chain.length > 0) {
          const prev = chain.pop();
          if (!lastOpUsed) {
            lastOpUsed = prev.op;
            lastRhsUsed = val;
          }
          val = applyBinOp(prev.acc, prev.op, val, base, wordSize);
          if (!Number.isFinite(val)) {
            return { ...p, err: Number.isNaN(val) && prev.op === '/' ? 'Cannot divide by zero' : 'Invalid input', fresh: true, expEntry: false, frames: [[]] };
          }
        }
      }

      return makeResult(p, val, {
        frames: [[]],
        lastRepeat: lastOpUsed ? { op: lastOpUsed, rhs: lastRhsUsed } : null,
      });
    });
  };

  const un = (fn, clearInvAfter = true) => {
    upd((p) => makeResult(p, fn(curVal(p))));
    if (clearInvAfter && inv) setInv(false);
  };

  const toRad = (x) => (angle === 'deg' ? (x * Math.PI) / 180 : angle === 'grad' ? (x * Math.PI) / 200 : x);
  const fromRad = (x) => (angle === 'deg' ? (x * 180) / Math.PI : angle === 'grad' ? (x * 200) / Math.PI : x);

  const pct = () => {
    upd((p) => {
      const top = p.frames[p.frames.length - 1];
      const baseAcc = top.length > 0 ? top[top.length - 1].acc : null;
      return makeResult(p, baseAcc !== null ? (baseAcc * curVal(p)) / 100 : 0);
    });
  };

  const mem = (k) => {
    setS((p) => {
      const v = p.err ? 0 : curVal(p);
      if (k === 'MC') return { ...p, mem: 0, hasMem: false };
      if (k === 'MR') {
        if (!p.hasMem) return p;
        const f = fmtNum(p.mem, base, wordSize, feMode);
        return f === null ? p : { ...p, disp: f, fresh: true, expEntry: false, err: null };
      }
      if (k === 'MS') return { ...p, mem: v, hasMem: true, fresh: true, expEntry: false };
      return { ...p, mem: p.mem + v, hasMem: true, fresh: true, expEntry: false };
    });
  };

  const switchBase = (nextBase) => {
    if (nextBase === base) return;
    const numeric = s.err ? 0 : parseDisp(s.disp, base, wordSize);
    const f = fmtNum(numeric, nextBase, wordSize, feMode);
    setBase(nextBase);
    setS((p) => ({ ...p, disp: f ?? '0', fresh: true, expEntry: false, err: null }));
  };

  const switchWordSize = (nextWord) => {
    if (nextWord === wordSize) return;
    const numeric = s.err ? 0 : parseDisp(s.disp, base, wordSize);
    const f = fmtNum(numeric, base, nextWord, feMode);
    setWordSize(nextWord);
    setS((p) => ({ ...p, disp: f ?? '0', fresh: true, expEntry: false }));
  };

  const toggleFe = () => {
    const nextFe = !feMode;
    setFeMode(nextFe);
    if (base === 'dec' && !s.err) {
      const v = curVal(s);
      const f = fmtNum(v, 'dec', wordSize, nextFe);
      if (f !== null) setS((p) => ({ ...p, disp: f, fresh: true, expEntry: false }));
    }
  };

  const trigFn = (kind) => {
    if (base !== 'dec') return;
    un((x) => {
      if (hyp) {
        if (kind === 'sin') return inv ? Math.asinh(x) : Math.sinh(x);
        if (kind === 'cos') return inv ? Math.acosh(x) : Math.cosh(x);
        return inv ? Math.atanh(x) : Math.tanh(x);
      }
      if (kind === 'sin') return inv ? fromRad(Math.asin(x)) : Math.sin(toRad(x));
      if (kind === 'cos') return inv ? fromRad(Math.acos(x)) : Math.cos(toRad(x));
      return inv ? fromRad(Math.atan(x)) : Math.tan(toRad(x));
    });
    if (hyp) setHyp(false);
  };

  const addStatData = () => {
    if (s.err) return;
    const v = curVal(s);
    setStats((prev) => {
      const next = [...prev, v];
      setStatSel(next.length - 1);
      return next;
    });
    setS((p) => ({ ...p, fresh: true }));
  };

  const evalStat = (mode) => {
    if (!stats.length) return;
    const n = stats.length;
    const sum = stats.reduce((a, b) => a + b, 0);
    const sumSq = stats.reduce((a, b) => a + b * b, 0);
    let res = 0;
    if (mode === 'sum') res = inv ? sumSq : sum;
    else if (mode === 'ave') res = inv ? sumSq / n : sum / n;
    else if (mode === 's') {
      const mean = sum / n;
      const varSum = stats.reduce((a, b) => a + (b - mean) * (b - mean), 0);
      const denom = inv ? n : n - 1;
      res = denom <= 0 ? NaN : Math.sqrt(varSum / denom);
    }
    upd((p) => makeResult(p, res));
    if (inv) setInv(false);
  };

  const switchMode = (m) => {
    setSci(m);
    if (!m) {
      setShowStats(false);
      if (base !== 'dec') switchBase('dec');
      setFeMode(false);
      setInv(false);
      setHyp(false);
    }
    os.resize(win.id, { w: m ? 556 : 264, h: m ? 328 : 268 });
  };

  useEffect(() => {
    os.setTitle(win.id, sci ? 'Calculator (Scientific)' : 'Calculator');
  }, [sci, win.id, os]);

  const handleKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const lk = e.key.toLowerCase();
        if (lk === 'c') {
          e.preventDefault();
          navigator.clipboard?.writeText(s.disp).catch(() => {});
        } else if (lk === 'v') {
          e.preventDefault();
          navigator.clipboard?.readText().then((txt) => {
            const parsed = parseDisp(txt.trim(), base, wordSize);
            const f = fmtNum(parsed, base, wordSize, feMode);
            if (f !== null && txt.trim()) upd((p) => ({ ...p, disp: f, fresh: true, err: null }));
          }).catch(() => {});
        } else if (lk === 'l') { e.preventDefault(); mem('MC'); }
        else if (lk === 'r') { e.preventDefault(); mem('MR'); }
        else if (lk === 'm') { e.preventDefault(); mem('MS'); }
        else if (lk === 'p') { e.preventDefault(); mem('M+'); }
      }
      return;
    }

    const k = e.key;
    const lk = k.toLowerCase();
    if (/^[0-9]$/.test(k)) { digit(k); return; }
    if (sci && base === 'hex' && /^[a-f]$/.test(lk)) { digit(lk.toUpperCase()); return; }
    if (k === '.' || k === ',') { dot(); return; }
    if (['+', '-', '*', '/'].includes(k)) { e.preventDefault(); op(k); return; }
    if (k === 'Enter' || k === '=') { e.preventDefault(); eq(); return; }
    if (k === 'Backspace') { e.preventDefault(); back(); return; }
    if (k === 'Escape') { clear(); return; }
    if (k === 'Delete') { ce(); return; }
    if (k === '%') { sci ? op('mod') : pct(); return; }
    if (k === '@') { sci ? un((x) => x * x) : un(Math.sqrt); return; }
    if (lk === 'r') { un((x) => 1 / x); return; }

    if (!sci) return;
    if (k === '(') openParen();
    else if (k === ')') closeParen();
    else if (k === '&') op('and');
    else if (k === '|') op('or');
    else if (k === '^') op('xor');
    else if (k === '~') un((x) => ~Math.trunc(x));
    else if (k === '<') op(inv ? 'rsh' : 'lsh');
    else if (k === '#') un((x) => (inv ? Math.cbrt(x) : x * x * x));
    else if (k === '!') un(fact);
    else if (lk === 'y') op(inv ? 'root' : 'pow');
    else if (lk === 's') trigFn('sin');
    else if (lk === 'o') trigFn('cos');
    else if (lk === 't') trigFn('tan');
    else if (lk === 'l') un((x) => (inv ? Math.pow(10, x) : Math.log10(x)));
    else if (lk === 'n') un((x) => (inv ? Math.exp(x) : Math.log(x)));
    else if (lk === 'm') un((x) => (inv ? dmsToDec(x) : decToDms(x)));
    else if (lk === 'x') enterExp();
    else if (lk === 'v') toggleFe();
    else if (lk === 'p') upd((p) => ({ ...p, disp: fmtNum(inv ? 2 * Math.PI : Math.PI, base, wordSize, feMode), fresh: true, expEntry: false }));
    else if (lk === 'i') setInv((v) => !v);
    else if (lk === 'h') setHyp((v) => !v);
    else if (k === 'F5') { e.preventDefault(); switchBase('hex'); }
    else if (k === 'F6') { e.preventDefault(); switchBase('dec'); }
    else if (k === 'F7') { e.preventDefault(); switchBase('oct'); }
    else if (k === 'F8') { e.preventDefault(); switchBase('bin'); }
    else if (k === 'F2' && base === 'dec') { e.preventDefault(); setAngle('deg'); }
    else if (k === 'F3' && base === 'dec') { e.preventDefault(); setAngle('rad'); }
    else if (k === 'F4' && base === 'dec') { e.preventDefault(); setAngle('grad'); }
  };

  useEffect(() => {
    if (!active) return;
    const h = (e) => {
      if (e.target.closest?.('input[type="text"],textarea')) return;
      handleKey(e);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const B = ({ l, f, c = 'n', disabled = false, title }) => (
    <button
      type="button"
      className={'btn cb ' + c}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={f}
      title={title}
    >
      {l}
    </button>
  );

  const dispText = s.err
    ? s.err
    : base === 'dec' && !s.disp.includes('.') && !s.disp.includes('e')
      ? s.disp + '.'
      : s.disp;

  const parenDepth = Math.max(0, s.frames.length - 1);
  const topChain = s.frames[s.frames.length - 1] || [];
  const pendingHint = topChain.length
    ? `${topChain[topChain.length - 1].acc} ${topChain[topChain.length - 1].op}`
    : '';
  const isDec = base === 'dec';
  const maxDigitBase = RADIX[base];

  const dispCompact = dispText.length > 24 ? 'xs' : dispText.length > 16 ? 'sm' : '';

  if (!sci) {
    return (
      <div className="app calc">
        <MenuBar menus={[
          { label: '&Edit', items: [
            { label: '&Copy', shortcut: 'Ctrl+C', onClick: () => navigator.clipboard?.writeText(s.disp).catch(() => {}) },
            { label: '&Paste', shortcut: 'Ctrl+V', onClick: async () => { try { const t = parseFloat(await navigator.clipboard.readText()); if (!isNaN(t)) upd((p) => ({ ...p, disp: fmtNum(t, 'dec', wordSize, feMode), fresh: true })); } catch { /* blocked */ } } },
          ] },
          { label: '&View', items: [
            { label: 'S&tandard', radio: true, checked: true, onClick: () => switchMode(false) },
            { label: 'S&cientific', radio: true, checked: false, onClick: () => switchMode(true) },
          ] },
          { label: '&Help', items: [
            { label: '&Help Topics', onClick: () => os.open('help') },
            { label: '&About Calculator', onClick: () => os.msg({ icon: 'info', title: 'About Calculator', text: 'Calculator\nWinBox 95 Scientific & Standard Calculator\nSupports Hex/Dec/Oct/Bin, Deg/Rad/Grad, Inv/Hyp, Parentheses, Bitwise Ops, and Statistics.' }) },
          ] },
        ]} />
        <div className="calc-body">
          <div className={`field calc-disp ${dispCompact}`}>{dispText}</div>
          <div className="calc-row">
            <div className="calc-m sunken">{s.hasMem ? 'M' : ''}</div>
            <B l="Back" c="r" f={back} />
            <B l="CE" c="r" f={ce} />
            <B l="C" c="r" f={clear} />
          </div>
          <div className="calc-grid">
            <B l="MC" c="r" f={() => mem('MC')} /><B l="7" f={() => digit('7')} /><B l="8" f={() => digit('8')} /><B l="9" f={() => digit('9')} /><B l="/" c="r" f={() => op('/')} /><B l="sqrt" c="b" f={() => un(Math.sqrt)} />
            <B l="MR" c="r" f={() => mem('MR')} /><B l="4" f={() => digit('4')} /><B l="5" f={() => digit('5')} /><B l="6" f={() => digit('6')} /><B l="*" c="r" f={() => op('*')} /><B l="%" c="b" f={pct} />
            <B l="MS" c="r" f={() => mem('MS')} /><B l="1" f={() => digit('1')} /><B l="2" f={() => digit('2')} /><B l="3" f={() => digit('3')} /><B l="-" c="r" f={() => op('-')} /><B l="1/x" c="b" f={() => un((x) => 1 / x)} />
            <B l="M+" c="r" f={() => mem('M+')} /><B l="0" f={() => digit('0')} /><B l="+/-" f={neg} /><B l="." f={dot} /><B l="+" c="r" f={() => op('+')} /><B l="=" c="r" f={eq} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app calc calc-sci-mode">
      <MenuBar menus={[
        { label: '&Edit', items: [
          { label: '&Copy', shortcut: 'Ctrl+C', onClick: () => navigator.clipboard?.writeText(s.disp).catch(() => {}) },
          { label: '&Paste', shortcut: 'Ctrl+V', onClick: async () => { try { const txt = (await navigator.clipboard.readText()).trim(); const t = parseDisp(txt, base, wordSize); const f = fmtNum(t, base, wordSize, feMode); if (txt && f !== null) upd((p) => ({ ...p, disp: f, fresh: true })); } catch { /* blocked */ } } },
        ] },
        { label: '&View', items: [
          { label: 'S&tandard', radio: true, checked: false, onClick: () => switchMode(false) },
          { label: 'S&cientific', radio: true, checked: true, onClick: () => switchMode(true) },
          { sep: true },
          { label: '&Hex', radio: true, checked: base === 'hex', shortcut: 'F5', onClick: () => switchBase('hex') },
          { label: '&Dec', radio: true, checked: base === 'dec', shortcut: 'F6', onClick: () => switchBase('dec') },
          { label: '&Oct', radio: true, checked: base === 'oct', shortcut: 'F7', onClick: () => switchBase('oct') },
          { label: '&Bin', radio: true, checked: base === 'bin', shortcut: 'F8', onClick: () => switchBase('bin') },
        ] },
        { label: '&Help', items: [
          { label: '&Help Topics', onClick: () => os.open('help') },
          { label: '&About Calculator', onClick: () => os.msg({ icon: 'info', title: 'About Calculator', text: 'Calculator (Scientific)\nWinBox 95 Scientific Calculator\nFull Hex/Dec/Oct/Bin, Deg/Rad/Grad, Inv/Hyp trig, parentheses, bitwise operations, and Statistics Box.' }) },
        ] },
      ]} />

      <div className="calc-body calc-sci-body">
        <div className="calc-sci-topdisp">
          <div className="calc-sci-hint" title={pendingHint ? `Pending: ${pendingHint}` : undefined}>
            {pendingHint}
          </div>
          <div className={`field calc-disp ${dispCompact}`}>{dispText}</div>
        </div>

        <div className="calc-sci-modes">
          <div className="calc-grp sunken-grp" role="radiogroup" aria-label="Number Base">
            {[
              ['hex', 'Hex'],
              ['dec', 'Dec'],
              ['oct', 'Oct'],
              ['bin', 'Bin'],
            ].map(([id, lbl]) => (
              <label key={id} className="calc-rad">
                <input type="radio" name={`calc-base-${win.id}`} checked={base === id} onChange={() => switchBase(id)} />
                <span>{lbl}</span>
              </label>
            ))}
          </div>

          <div className="calc-grp sunken-grp" role="radiogroup" aria-label={isDec ? 'Angle Unit' : 'Word Size'}>
            {isDec
              ? [
                ['deg', 'Deg'],
                ['rad', 'Rad'],
                ['grad', 'Grad'],
              ].map(([id, lbl]) => (
                <label key={id} className="calc-rad">
                  <input type="radio" name={`calc-ang-${win.id}`} checked={angle === id} onChange={() => setAngle(id)} />
                  <span>{lbl}</span>
                </label>
              ))
              : [
                ['dword', 'Dword'],
                ['word', 'Word'],
                ['byte', 'Byte'],
              ].map(([id, lbl]) => (
                <label key={id} className="calc-rad">
                  <input type="radio" name={`calc-ws-${win.id}`} checked={wordSize === id} onChange={() => switchWordSize(id)} />
                  <span>{lbl}</span>
                </label>
              ))}
          </div>
        </div>

        <div className="calc-sci-subbar">
          <div className="calc-grp calc-flags">
            <label className="calc-chk">
              <input type="checkbox" checked={inv} onChange={(e) => setInv(e.target.checked)} />
              <span>Inv</span>
            </label>
            <label className="calc-chk">
              <input type="checkbox" checked={hyp} onChange={(e) => setHyp(e.target.checked)} />
              <span>Hyp</span>
            </label>
          </div>
          <div className="calc-ind-pair">
            <div className="calc-ind sunken" title="Open parentheses level">{parenDepth > 0 ? `( ${parenDepth > 1 ? parenDepth : ''}`.trim() : ''}</div>
            <div className="calc-ind sunken" title="Memory indicator">{s.hasMem ? 'M' : ''}</div>
          </div>
          <div className="calc-clr-row">
            <B l="Back" c="r" f={back} title="Backspace" />
            <B l="CE" c="r" f={ce} title="Clear Entry (Delete)" />
            <B l="C" c="r" f={clear} title="Clear All (Esc)" />
          </div>
        </div>

        <div className="calc-sci-cols">
          <div className="calc-sci-left">
            <B l="Sta" c="b" f={() => setShowStats((v) => !v)} title="Open/Close Statistics Box" />
            <B l={feMode ? 'F-E*' : 'F-E'} c="p" disabled={!isDec} f={toggleFe} title="Scientific Notation Toggle (V)" />
            <B l="(" c="p" f={openParen} title="Open Parenthesis" />
            <B l=")" c="p" f={closeParen} title="Close Parenthesis" />
            <B l="MC" c="r" f={() => mem('MC')} title="Memory Clear (Ctrl+L)" />

            <B l="Ave" c="b" disabled={!stats.length} f={() => evalStat('ave')} title={inv ? 'Mean of Squares' : 'Average (Mean)'} />
            <B l="dms" c="p" disabled={!isDec} f={() => un((x) => (inv ? dmsToDec(x) : decToDms(x)))} title={inv ? 'DMS to Decimal' : 'Decimal to Deg.MinSec'} />
            <B l="Exp" c="p" disabled={!isDec} f={enterExp} title="Scientific Exponent (X)" />
            <B l={inv ? 'e^x' : 'ln'} c="p" disabled={!isDec} f={() => un((x) => (inv ? Math.exp(x) : Math.log(x)))} title="Natural Log / e^x (N)" />
            <B l="MR" c="r" f={() => mem('MR')} title="Memory Recall (Ctrl+R)" />

            <B l="Sum" c="b" disabled={!stats.length} f={() => evalStat('sum')} title={inv ? 'Sum of Squares' : 'Sum'} />
            <B l={hyp ? (inv ? 'asinh' : 'sinh') : (inv ? 'asin' : 'sin')} c="p" disabled={!isDec} f={() => trigFn('sin')} title="Sine (S)" />
            <B l={inv ? 'x^1/y' : 'x^y'} c="p" f={() => op(inv ? 'root' : 'pow')} title="Power / Root (Y)" />
            <B l={inv ? '10^x' : 'log'} c="p" disabled={!isDec} f={() => un((x) => (inv ? Math.pow(10, x) : Math.log10(x)))} title="Log10 / 10^x (L)" />
            <B l="MS" c="r" f={() => mem('MS')} title="Memory Store (Ctrl+M)" />

            <B l="s" c="b" disabled={!stats.length} f={() => evalStat('s')} title={inv ? 'Population Std Dev' : 'Sample Std Dev'} />
            <B l={hyp ? (inv ? 'acosh' : 'cosh') : (inv ? 'acos' : 'cos')} c="p" disabled={!isDec} f={() => trigFn('cos')} title="Cosine (O)" />
            <B l={inv ? 'cbrt' : 'x^3'} c="p" f={() => un((x) => (inv ? Math.cbrt(x) : x * x * x))} title="Cube / Cube Root (#)" />
            <B l="n!" c="p" f={() => un(fact)} title="Factorial (!)" />
            <B l="M+" c="r" f={() => mem('M+')} title="Memory Add (Ctrl+P)" />

            <B l="Dat" c="b" f={addStatData} title={`Add number to Statistics list (${stats.length} items)`} />
            <B l={hyp ? (inv ? 'atanh' : 'tanh') : (inv ? 'atan' : 'tan')} c="p" disabled={!isDec} f={() => trigFn('tan')} title="Tangent (T)" />
            <B l={inv ? 'sqrt' : 'x^2'} c="p" f={() => un((x) => (inv ? Math.sqrt(x) : x * x))} title="Square / Square Root (@)" />
            <B l="1/x" c="p" f={() => un((x) => 1 / x)} title="Reciprocal (R)" />
            <B l={inv ? '2PI' : 'PI'} c="n" disabled={!isDec} f={() => { upd((p) => ({ ...p, disp: fmtNum(inv ? 2 * Math.PI : Math.PI, base, wordSize, feMode), fresh: true, expEntry: false })); if (inv) setInv(false); }} title="Pi (P)" />
          </div>

          <div className="calc-sci-right">
            <B l="7" disabled={7 >= maxDigitBase} f={() => digit('7')} />
            <B l="8" disabled={8 >= maxDigitBase} f={() => digit('8')} />
            <B l="9" disabled={9 >= maxDigitBase} f={() => digit('9')} />
            <B l="/" c="r" f={() => op('/')} />
            <B l="Mod" c="r" f={() => op('mod')} title="Remainder (%)" />
            <B l="And" c="r" f={() => op('and')} title="Bitwise AND (&)" />

            <B l="4" disabled={4 >= maxDigitBase} f={() => digit('4')} />
            <B l="5" disabled={5 >= maxDigitBase} f={() => digit('5')} />
            <B l="6" disabled={6 >= maxDigitBase} f={() => digit('6')} />
            <B l="*" c="r" f={() => op('*')} />
            <B l="Or" c="r" f={() => op('or')} title="Bitwise OR (|)" />
            <B l="Xor" c="r" f={() => op('xor')} title="Bitwise XOR (^)" />

            <B l="1" disabled={1 >= maxDigitBase} f={() => digit('1')} />
            <B l="2" disabled={2 >= maxDigitBase} f={() => digit('2')} />
            <B l="3" disabled={3 >= maxDigitBase} f={() => digit('3')} />
            <B l="-" c="r" f={() => op('-')} />
            <B l={inv ? 'Rsh' : 'Lsh'} c="r" f={() => op(inv ? 'rsh' : 'lsh')} title="Left / Right Shift (<)" />
            <B l="Not" c="r" f={() => un((x) => ~Math.trunc(x))} title="Bitwise NOT (~)" />

            <B l="0" f={() => digit('0')} />
            <B l="+/-" f={neg} title="Change Sign" />
            <B l="." disabled={!isDec} f={dot} title="Decimal Point" />
            <B l="+" c="r" f={() => op('+')} />
            <B l="=" c="r" f={eq} />
            <B l={inv ? 'Frac' : 'Int'} c="r" disabled={!isDec} f={() => un((x) => (inv ? x - Math.trunc(x) : Math.trunc(x)))} title={inv ? 'Fractional Part' : 'Integer Part'} />

            <B l="A" disabled={base !== 'hex'} f={() => digit('A')} />
            <B l="B" disabled={base !== 'hex'} f={() => digit('B')} />
            <B l="C" disabled={base !== 'hex'} f={() => digit('C')} />
            <B l="D" disabled={base !== 'hex'} f={() => digit('D')} />
            <B l="E" disabled={base !== 'hex'} f={() => digit('E')} />
            <B l="F" disabled={base !== 'hex'} f={() => digit('F')} />
          </div>
        </div>
      </div>

      {showStats && (
        <Dialog title="Statistics Box" modeless onClose={() => setShowStats(false)} width={220}>
          <div className="calc-stat-dlg">
            <select
              className="field calc-stat-list"
              size={6}
              value={statSel}
              onChange={(e) => setStatSel(Number(e.target.value))}
            >
              {stats.length ? (
                stats.map((v, idx) => (
                  <option key={idx} value={idx}>{fmtNum(v, base, wordSize, feMode) ?? String(v)}</option>
                ))
              ) : (
                <option disabled value={0}>(Empty — click Dat to add)</option>
              )}
            </select>
            <div className="calc-stat-btns">
              <button type="button" className="btn" onClick={() => setShowStats(false)}>RET</button>
              <button
                type="button"
                className="btn"
                disabled={!stats.length}
                onClick={() => {
                  const v = stats[statSel];
                  if (v !== undefined) {
                    const f = fmtNum(v, base, wordSize, feMode);
                    if (f !== null) setS((p) => ({ ...p, disp: f, fresh: true, err: null }));
                  }
                }}
              >
                LOAD
              </button>
              <button
                type="button"
                className="btn"
                disabled={!stats.length}
                onClick={() => {
                  setStats((prev) => {
                    const next = prev.filter((_, idx) => idx !== statSel);
                    setStatSel(Math.max(0, Math.min(statSel, next.length - 1)));
                    return next;
                  });
                }}
              >
                CD
              </button>
              <button type="button" className="btn" disabled={!stats.length} onClick={() => { setStats([]); setStatSel(0); }}>CAD</button>
            </div>
            <div className="calc-stat-count">n = {stats.length}</div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
