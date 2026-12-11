import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import Icon, { iconForFile } from './icons.jsx';
import * as fs from './fs.js';
import { useOS } from './OS.jsx';

const label = (s) => {
  const i = s.indexOf('&');
  if (i < 0 || i === s.length - 1) return s;
  return <>{s.slice(0, i)}<u>{s[i + 1]}</u>{s.slice(i + 2)}</>;
};

function SubmenuBox({ items, onClose, subAlign }) {
  const ref = useRef();
  const [st, setSt] = useState(() => (
    subAlign === 'left'
      ? { left: 'auto', right: '100%', top: -4 }
      : { left: '100%', right: 'auto', top: -4 }
  ));

  useLayoutEffect(() => {
    const el = ref.current;
    const item = el?.parentElement;
    if (!el || !item) return;
    const ir = item.getBoundingClientRect();
    const sr = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let goLeft = subAlign === 'left';
    if (!goLeft && ir.right + sr.width > vw - 4 && ir.left - sr.width >= 4) goLeft = true;
    if (goLeft && ir.left - sr.width < 4 && ir.right + sr.width <= vw - 4) goLeft = false;

    let topOffset = -4;
    const maxBottom = vh - 34;
    if (ir.top + topOffset + sr.height > maxBottom) {
      topOffset -= (ir.top + topOffset + sr.height - maxBottom);
    }
    if (ir.top + topOffset < 4) {
      topOffset = 4 - ir.top;
    }

    if (goLeft) {
      const clampShift = Math.max(0, sr.width - (ir.left - 4));
      setSt({ left: 'auto', right: '100%', top: topOffset, marginRight: clampShift ? -clampShift : 0 });
    } else {
      const overflowR = Math.max(0, ir.right + sr.width - (vw - 4));
      setSt({ left: '100%', right: 'auto', top: topOffset, marginLeft: overflowR ? -overflowR : 0 });
    }
  }, [items, subAlign]);

  return (
    <div ref={ref} className="submenu" style={st}>
      <MenuList items={items} onClose={onClose} />
    </div>
  );
}

export function MenuList({ items, onClose, className = '', large }) {
  const [open, setOpen] = useState(-1);
  return (
    <div className={'menu ' + className} onContextMenu={(e) => e.preventDefault()}>
      {items.filter(Boolean).map((it, i) =>
        it.sep ? <div key={i} className="menu-sep" /> : (
          <div
            key={i}
            className={`menu-item ${it.disabled ? 'dis' : ''} ${open === i ? 'hot' : ''} ${it.bold ? 'bold' : ''}`}
            onMouseEnter={() => setOpen(it.sub && !it.disabled ? i : -1)}
            onClick={(e) => {
              e.stopPropagation();
              if (it.disabled) return;
              if (it.sub) { setOpen(i); return; }
              onClose && onClose();
              it.onClick && it.onClick();
            }}
          >
            <span className="mi-check">{it.checked ? (it.radio ? '●' : '✓') : ''}</span>
            {it.icon && <Icon name={it.icon} size={large ? 32 : 16} />}
            <span className="mi-label">{label(it.label)}</span>
            {it.shortcut && <span className="mi-sc">{it.shortcut}</span>}
            {it.sub && <span className="mi-arrow">▶</span>}
            {it.sub && open === i && <SubmenuBox items={it.sub} onClose={onClose} subAlign={it.subAlign} />}
          </div>
        ))}
    </div>
  );
}

export function MenuBar({ menus }) {
  const [open, setOpen] = useState(-1);
  const ref = useRef();
  useEffect(() => {
    if (open < 0) return;
    const h = (e) => { if (!ref.current?.contains(e.target)) setOpen(-1); };
    document.addEventListener('pointerdown', h, true);
    return () => document.removeEventListener('pointerdown', h, true);
  }, [open]);
  return (
    <div className="menubar" ref={ref}>
      {menus.map((m, i) => (
        <div key={i} className={'mb-item ' + (open === i ? 'on' : '')} onClick={() => setOpen(open === i ? -1 : i)} onMouseEnter={() => open >= 0 && setOpen(i)}>
          {label(m.label)}
          {open === i && <div className="mb-drop"><MenuList items={typeof m.items === 'function' ? m.items() : m.items} onClose={() => setOpen(-1)} /></div>}
        </div>
      ))}
    </div>
  );
}

export function ContextMenu({ menu, onClose }) {
  const ref = useRef();
  const [pos, setPos] = useState({ x: menu.x, y: menu.y });
  useLayoutEffect(() => {
    const r = ref.current.getBoundingClientRect();
    setPos({ x: Math.max(0, Math.min(menu.x, innerWidth - r.width - 2)), y: Math.max(0, Math.min(menu.y, innerHeight - r.height - 32)) });
  }, [menu]);
  useEffect(() => {
    const h = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    const k = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', h, true);
    document.addEventListener('keydown', k);
    window.addEventListener('blur', onClose);
    return () => { document.removeEventListener('pointerdown', h, true); document.removeEventListener('keydown', k); window.removeEventListener('blur', onClose); };
  }, [onClose]);
  return <div className="ctx raised" ref={ref} style={{ left: pos.x, top: pos.y }}><MenuList items={menu.items} onClose={onClose} /></div>;
}

export function Dialog({ title, icon, onClose, children, width = 340, className = '', modeless = false, initialPos = null }) {
  const [pos, setPos] = useState(() => {
    if (!modeless) return null;
    if (initialPos && typeof initialPos.left === 'number' && typeof initialPos.top === 'number') {
      return initialPos;
    }
    const vw = typeof window !== 'undefined' ? window.innerWidth : 960;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
    return {
      left: Math.max(8, Math.min(vw - width - 18, vw - 16)),
      top: Math.max(8, Math.min(44, Math.max(8, vh - 360))),
    };
  });
  const dlgRef = useRef(null);

  useEffect(() => {
    if (!modeless) return;
    const clamp = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = dlgRef.current?.getBoundingClientRect();
      const dw = rect?.width || width;
      const dh = rect?.height || 260;
      setPos((p) => {
        if (!p) return p;
        const left = Math.max(4, Math.min(p.left, Math.max(4, vw - dw - 4)));
        const top = Math.max(4, Math.min(p.top, Math.max(4, vh - Math.min(dh, 120) - 34)));
        return left === p.left && top === p.top ? p : { left, top };
      });
    };
    clamp();
    window.addEventListener('resize', clamp);
    return () => window.removeEventListener('resize', clamp);
  }, [modeless, width]);

  const startDrag = (e) => {
    if (!modeless || e.button !== 0 || e.target.closest('.tb-btn')) return;
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    const startLeft = pos?.left ?? 16;
    const startTop = pos?.top ?? 44;
    const rect = dlgRef.current?.getBoundingClientRect();
    const dw = rect?.width || width;
    const mv = (ev) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const left = Math.max(4, Math.min(startLeft + (ev.clientX - sx), Math.max(4, vw - dw - 4)));
      const top = Math.max(4, Math.min(startTop + (ev.clientY - sy), Math.max(4, vh - 60)));
      setPos({ left, top });
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };

  if (modeless) {
    return (
      <div
        ref={dlgRef}
        className={'window active dialog wp-modeless ' + className}
        style={{ width, maxWidth: 'calc(100vw - 16px)', left: pos?.left ?? 16, top: pos?.top ?? 44 }}
        role="dialog"
        aria-modal="false"
        aria-label={title}
        onContextMenu={(e) => e.stopPropagation()}
      >
        <div className="titlebar" style={{ cursor: 'move' }} onPointerDown={startDrag}>
          {icon && <Icon name={icon} size={16} />}
          <span className="title-text">{title}</span>
          {onClose && <button className="tb-btn close" onClick={onClose} aria-label="Close"><svg width="8" height="7" viewBox="0 0 8 7"><path d="M0 0h2l2 2 2-2h2L5 3.500 8 7H6L4 5 2 7H0l3-3.500z" /></svg></button>}
        </div>
        <div className="dlg-body">{children}</div>
      </div>
    );
  }

  return (
    <div className="shield" onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <div className={'window active dialog ' + className} style={{ width }} role="dialog" aria-label={title}>
        <div className="titlebar">
          {icon && <Icon name={icon} size={16} />}
          <span className="title-text">{title}</span>
          {onClose && <button className="tb-btn close" onClick={onClose} aria-label="Close"><svg width="8" height="7" viewBox="0 0 8 7"><path d="M0 0h2l2 2 2-2h2L5 3.500 8 7H6L4 5 2 7H0l3-3.500z" /></svg></button>}
        </div>
        <div className="dlg-body">{children}</div>
      </div>
    </div>
  );
}

export function MsgBox({ opts, onDone }) {
  const buttons = opts.buttons || ['OK'];
  const ref = useRef();
  useEffect(() => { ref.current?.focus(); }, []);
  const cancel = buttons.includes('Cancel') ? 'Cancel' : buttons.includes('No') ? 'No' : buttons[buttons.length - 1];
  return (
    <Dialog title={opts.title || 'WinBox 95'} onClose={() => onDone(cancel)} width={opts.width || 340}>
      <div tabIndex={-1} ref={ref} style={{ outline: 'none' }} onKeyDown={(e) => { if (e.key === 'Escape') onDone(cancel); if (e.key === 'Enter' && e.target === ref.current) onDone(buttons[0]); }}>
        <div className="msg-row">
          {opts.icon && <Icon name={opts.icon} size={32} />}
          <div className="msg-text">{opts.text}</div>
        </div>
        <div className="btn-row">
          {buttons.map((b, i) => <button key={b} className={'btn ' + (i === 0 ? 'default' : '')} onClick={() => onDone(b)}>{b}</button>)}
        </div>
      </div>
    </Dialog>
  );
}

export function PromptBox({ opts, onDone }) {
  const [v, setV] = useState(opts.value || '');
  const ref = useRef();
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  return (
    <Dialog title={opts.title || 'WinBox 95'} onClose={() => onDone(null)} width={opts.width || 360}>
      <form onSubmit={(e) => { e.preventDefault(); onDone(v); }}>
        <div className="msg-text" style={{ marginBottom: 8 }}>{opts.label}</div>
        <input ref={ref} className="field" style={{ width: '100%' }} value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onDone(null)} />
        <div className="btn-row"><button className="btn default" type="submit">OK</button><button type="button" className="btn" onClick={() => onDone(null)}>Cancel</button></div>
      </form>
    </Dialog>
  );
}

export function FileDialog({ opts, onDone }) {
  const os = useOS();
  fs.useFS();
  const { mode = 'open', exts = null, name: initName = '', title, start = 'docs', allowLocal = false, formats = null, qualities = null, defaultQuality = 90 } = opts;
  const initExt = (() => {
    const e = fs.ext(initName);
    if (formats?.length) {
      const hit = formats.find((f) => f.ext === e);
      return hit ? hit.ext : formats[0].ext;
    }
    return e || exts?.[0] || '';
  })();
  const [cwd, setCwd] = useState(fs.get(start) ? start : fs.ROOT);
  const [inLocal, setInLocal] = useState(false);
  const [name, setName] = useState(initName);
  const [sel, setSel] = useState(null);
  const [fmtExt, setFmtExt] = useState(initExt);
  const [quality, setQuality] = useState(defaultQuality);
  const fileInput = useRef();
  const allowedExts = formats?.length ? formats.map((f) => f.ext) : exts;
  const items = fs.children(cwd).filter((n) => n.type === 'folder' || !allowedExts || allowedExts.includes(fs.ext(n.name)));
  const cur = fs.get(cwd);

  const applyExtToName = (rawName, nextExt) => {
    if (!nextExt) return rawName;
    const trimmed = rawName.trim();
    if (!trimmed) return `untitled.${nextExt}`;
    const hasKnown = allowedExts?.includes(fs.ext(trimmed));
    if (hasKnown) return trimmed.replace(/\.[^.]+$/, '.' + nextExt);
    return trimmed.includes('.') ? trimmed.replace(/\.[^.]+$/, '.' + nextExt) : `${trimmed}.${nextExt}`;
  };

  const onFormatChange = (nextExt) => {
    setFmtExt(nextExt);
    setName((prev) => applyExtToName(prev, nextExt));
  };

  const accept = async (n, forceLocal = false) => {
    if (mode === 'open') { if (n) onDone(n); return; }
    let nm = name.trim();
    if (!nm) return;
    let activeExt = fmtExt;
    const typedExt = fs.ext(nm);
    if (formats?.length) {
      if (!typedExt) {
        nm += '.' + activeExt;
      } else if (typedExt !== activeExt) {
        const matched = formats.find((f) => f.ext === typedExt);
        if (matched) activeExt = matched.ext;
        else nm = nm + '.' + activeExt;
      }
    } else if (exts && !typedExt) {
      nm += '.' + exts[0];
      activeExt = exts[0];
    }

    if (forceLocal || inLocal || sel === '__local__') {
      onDone({ local: true, parent: cwd, name: nm, ext: activeExt || fs.ext(nm), quality });
      return;
    }

    const existing = fs.children(cwd).find((c) => c.name.toLowerCase() === nm.toLowerCase());
    if (existing?.type === 'folder') { setCwd(existing.id); setName(''); return; }
    if (existing) {
      const r = await os.msg({ title: 'Save As', icon: 'warning', text: `${nm} already exists.\nDo you want to replace it?`, buttons: ['Yes', 'No'] });
      if (r !== 'Yes') return;
    }
    onDone({ local: false, parent: cwd, name: nm, existing, ext: activeExt || fs.ext(nm), quality });
  };

  const click = (n) => {
    setSel(n.id);
    if (n.type === 'file') {
      setName(n.name);
      const e = fs.ext(n.name);
      if (formats?.some((f) => f.ext === e)) setFmtExt(e);
    }
  };
  const dbl = (n) => {
    if (n.type === 'folder') { setCwd(n.id); setSel(null); }
    else if (mode === 'open') accept(n);
    else accept();
  };
  const onOpen = () => {
    if (mode === 'open') {
      const n = fs.get(sel);
      if (n?.type === 'folder') return setCwd(n.id);
      const byName = fs.children(cwd).find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
      if (n || byName) accept(n?.type === 'file' ? n : byName);
    } else {
      accept(null, inLocal || sel === '__local__');
    }
  };
  const upload = async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try { const n = await fs.importFile(f, cwd); setSel(n.id); setName(n.name); } catch (err) { os.msg({ icon: 'error', text: err.message }); }
  };
  const newFolder = async () => {
    const nm = await os.prompt({ title: 'New Folder', label: 'Folder name:', value: 'New Folder' });
    if (nm) try { fs.create({ name: nm, parent: cwd, type: 'folder' }); } catch (err) { os.msg({ icon: 'error', text: err.message }); }
  };

  const qualityNote = (() => {
    const e = (fmtExt || '').toLowerCase();
    if (e === 'bmp') return 'Uncompressed 24-bit BMP';
    if (e === 'gif') return quality >= 95 ? '256-color GIF + dither' : `${quality >= 85 ? 192 : quality >= 75 ? 128 : 64}-color GIF LZW`;
    if (e === 'png') return quality === 100 ? 'Lossless RGBA PNG' : 'Indexed palette PNG';
    if (e === 'jpg' || e === 'jpeg' || e === 'webp') return `${quality}% compression`;
    return `${quality}%`;
  })();

  return (
    <Dialog title={title || (mode === 'open' ? 'Open' : 'Save As')} onClose={() => onDone(null)} width={450} className="file-dlg">
      <div className="fd-row">
        <label>{mode === 'open' ? 'Look in:' : 'Save in:'}</label>
        <input className="field" readOnly value={inLocal ? 'Local (Download directly to your device)' : fs.pathOf(cwd)} style={{ flex: 1 }} />
        <button
          className="btn sq"
          title={inLocal ? 'Back to Drive C:' : 'Up one level'}
          disabled={!inLocal && !cur?.parent}
          onClick={() => { if (inLocal) { setInLocal(false); setSel(null); } else { setCwd(cur.parent); setSel(null); } }}
        >⬑</button>
        <button className="btn sq" title="Create new folder" disabled={inLocal} onClick={newFolder}>✚</button>
      </div>
      <div className="field fd-list" tabIndex={0}>
        {inLocal ? (
          <>
            <div className="fd-item" onClick={() => { setInLocal(false); setSel(null); }}>
              <Icon name="drive" size={16} /><span>← Back to Drive C: ({fs.pathOf(cwd)})</span>
            </div>
            <div className="fd-item sel">
              <Icon name="computer" size={16} /><span>Local — Save downloads directly to your PC</span>
            </div>
          </>
        ) : (
          <>
            {mode === 'save' && allowLocal && (
              <div
                className={'fd-item ' + (sel === '__local__' ? 'sel' : '')}
                onClick={() => setSel('__local__')}
                onDoubleClick={() => { setInLocal(true); setSel(null); }}
              >
                <Icon name="computer" size={16} /><span><b>Local</b> (Download to device)</span>
              </div>
            )}
            {items.length === 0 && !(mode === 'save' && allowLocal) && <div style={{ padding: 6, color: '#808080' }}>(This folder is empty)</div>}
            {items.map((n) => (
              <div key={n.id} className={'fd-item ' + (sel === n.id ? 'sel' : '')} onClick={() => click(n)} onDoubleClick={() => dbl(n)}>
                <Icon name={iconForFile(n)} size={16} /><span>{n.name}</span>
              </div>
            ))}
          </>
        )}
      </div>
      <div className="fd-row"><label style={{ width: 78 }}>File name:</label>
        <input className="field" style={{ flex: 1 }} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onOpen()} autoFocus />
        <button className="btn" style={{ width: 74 }} onClick={onOpen}>{mode === 'open' ? 'Open' : 'Save'}</button>
      </div>
      <div className="fd-row"><label style={{ width: 78 }}>{mode === 'open' ? 'Files of type:' : 'Save as type:'}</label>
        {formats?.length ? (
          <select className="field" style={{ flex: 1 }} value={fmtExt} onChange={(e) => onFormatChange(e.target.value)}>
            {formats.map((f) => <option key={f.ext} value={f.ext}>{f.label}</option>)}
          </select>
        ) : (
          <input className="field" readOnly style={{ flex: 1 }} value={exts ? exts.map((e) => '*.' + e).join(', ') : 'All Files (*.*)'} />
        )}
        <button className="btn" style={{ width: 74 }} onClick={() => onDone(null)}>Cancel</button>
      </div>
      {mode === 'save' && qualities?.length > 0 && (
        <div className="fd-row">
          <label style={{ width: 78 }}>Quality:</label>
          <select className="field" style={{ width: 88 }} value={quality} onChange={(e) => setQuality(Number(e.target.value))}>
            {qualities.map((q) => <option key={q} value={q}>{q}%</option>)}
          </select>
          <span style={{ color: '#505050', fontSize: 10 }}>{qualityNote}</span>
        </div>
      )}
      {mode === 'open' && (
        <div className="fd-row">
          <button className="btn" onClick={() => fileInput.current.click()}>Import from computer...</button>
          <input ref={fileInput} type="file" hidden onChange={upload} accept={allowedExts ? allowedExts.map((e) => '.' + e).join(',') : undefined} />
        </div>
      )}
    </Dialog>
  );
}

export function Tabs({ tabs, value, onChange, children }) {
  return (
    <div className="tabs">
      <div className="tab-strip">
        {tabs.map((t) => <button key={t.id} className={'tab ' + (value === t.id ? 'on' : '')} onClick={() => onChange(t.id)}>{t.label}</button>)}
      </div>
      <div className="tab-page raised">{children}</div>
    </div>
  );
}

export const StatusBar = ({ children }) => <div className="statusbar">{children}</div>;
