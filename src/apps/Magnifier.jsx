import { useState, useRef, useEffect, useCallback } from 'react';
import { useOS } from '../os/OS.jsx';
import { StatusBar } from '../os/widgets.jsx';

const ZOOMS = [2, 3, 4, 6, 8, 12];
const svgCache = new WeakMap();
const bgImgCache = new Map();

function rgbHex(r, g, b) {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function getSvgImage(svgEl, onLoad) {
  const cached = svgCache.get(svgEl);
  const xml = new XMLSerializer().serializeToString(svgEl);
  if (cached && cached.xml === xml) return cached.img;
  const img = new Image();
  img.onload = onLoad;
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
  svgCache.set(svgEl, { xml, img });
  return img;
}

function getBgImage(url, onLoad) {
  if (bgImgCache.has(url)) return bgImgCache.get(url);
  const img = new Image();
  img.onload = onLoad;
  img.src = url;
  bgImgCache.set(url, img);
  return img;
}

function rectsHit(r, sx, sy, sw, sh) {
  return r.width > 0 && r.height > 0 && r.right >= sx && r.left <= sx + sw && r.bottom >= sy && r.top <= sy + sh;
}

export default function Magnifier({ win }) {
  const os = useOS();
  const [zoom, setZoom] = useState(4);
  const [grid, setGrid] = useState(true);
  const [invert, setInvert] = useState(false);
  const [crosshair, setCrosshair] = useState(true);
  const [frozen, setFrozen] = useState(false);
  const [info, setInfo] = useState({ mode: 'Desktop', x: 0, y: 0, hex: '#008080' });

  const hostRef = useRef(null);
  const canvasRef = useRef(null);
  const sizeRef = useRef({ w: 296, h: 170 });
  const ptrRef = useRef({ x: Math.round(window.innerWidth / 2), y: Math.round(window.innerHeight / 2) });
  const rafRef = useRef(0);
  const rangeRef = useRef(typeof document !== 'undefined' ? document.createRange() : null);

  const renderLens = useCallback(() => {
    rafRef.current = 0;
    const outCv = canvasRef.current;
    if (!outCv) return;
    const outW = outCv.width;
    const outH = outCv.height;
    if (!outW || !outH) return;

    const g = outCv.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingEnabled = false;

    const tx = ptrRef.current.x;
    const ty = ptrRef.current.y;
    const z = zoom;

    const scheduleRepaint = () => {
      if (!rafRef.current) rafRef.current = requestAnimationFrame(renderLens);
    };

    // 1. Check if pointer is over a WinBox Paint canvas (even underneath Magnifier)
    const isSelfEl = (el) => !el || !!el.closest?.('[data-magnifier-root="1"]') || (el.classList?.contains('window') && !!el.querySelector?.('[data-magnifier-root="1"]'));
    const stack = document.elementsFromPoint(tx, ty).filter((el) => !isSelfEl(el));
    const paintCv = stack.find((el) => el.classList?.contains('paint-canvas'))
      || [...document.querySelectorAll('.paint-canvas')].find((el) => {
        const r = el.getBoundingClientRect();
        return tx >= r.left && tx <= r.right && ty >= r.top && ty <= r.bottom;
      });

    let nextMode = 'Desktop';
    let dispX = Math.round(tx);
    let dispY = Math.round(ty);
    let hex = '#000000';
    let srcOffX = 0;
    let srcOffY = 0;

    if (paintCv) {
      nextMode = 'WinBox Paint';
      const r = paintCv.getBoundingClientRect();
      const natX = ((tx - r.left) * paintCv.width) / Math.max(1, r.width);
      const natY = ((ty - r.top) * paintCv.height) / Math.max(1, r.height);
      const px = Math.max(0, Math.min(paintCv.width - 1, Math.floor(natX)));
      const py = Math.max(0, Math.min(paintCv.height - 1, Math.floor(natY)));
      dispX = px;
      dispY = py;

      const sw = outW / z;
      const sh = outH / z;
      const sx = px + 0.5 - sw / 2;
      const sy = py + 0.5 - sh / 2;
      srcOffX = sx - Math.floor(sx);
      srcOffY = sy - Math.floor(sy);

      g.fillStyle = '#808080';
      g.fillRect(0, 0, outW, outH);
      g.drawImage(paintCv, sx, sy, sw, sh, 0, 0, outW, outH);

      // Include floating selection layer in Paint if present
      const stage = paintCv.closest('.paint-stage');
      const selLayer = stage?.querySelector('.paint-sel-layer');
      if (selLayer) {
        const sr = selLayer.getBoundingClientRect();
        const selLeftNat = ((sr.left - r.left) * paintCv.width) / Math.max(1, r.width);
        const selTopNat = ((sr.top - r.top) * paintCv.height) / Math.max(1, r.height);
        const selWNat = (sr.width * paintCv.width) / Math.max(1, r.width);
        const selHNat = (sr.height * paintCv.height) / Math.max(1, r.height);
        g.drawImage(
          selLayer,
          0, 0, selLayer.width, selLayer.height,
          (selLeftNat - sx) * z, (selTopNat - sy) * z, selWNat * z, selHNat * z,
        );
      }

      try {
        const pCtx = paintCv.getContext('2d', { willReadFrequently: true });
        const d = pCtx.getImageData(px, py, 1, 1).data;
        hex = rgbHex(d[0], d[1], d[2]);
      } catch { /* ignore */ }
    } else {
      // 2. Fast viewport-culled live Desktop & Window compositor
      const sw = outW / z;
      const sh = outH / z;
      const sx = tx - sw / 2;
      const sy = ty - sh / 2;

      const desk = document.querySelector('.desktop');
      const deskCs = desk ? getComputedStyle(desk) : null;
      g.fillStyle = deskCs?.backgroundColor || '#008080';
      g.fillRect(0, 0, outW, outH);

      // Draw Desktop wallpaper or pattern if an image url exists
      const bgImgCss = deskCs?.backgroundImage || '';
      const urlMatch = bgImgCss.match(/url\(["']?([^"')]+)["']?\)/);
      if (urlMatch && desk) {
        const img = getBgImage(urlMatch[1], scheduleRepaint);
        if (img.complete && img.naturalWidth > 0) {
          const dr = desk.getBoundingClientRect();
          const scaleX = dr.width / img.naturalWidth;
          const scaleY = dr.height / img.naturalHeight;
          const scale = deskCs.backgroundSize === 'cover' ? Math.max(scaleX, scaleY) : 1;
          const dw = img.naturalWidth * scale;
          const dh = img.naturalHeight * scale;
          const ox = dr.left + (dr.width - dw) / 2;
          const oy = dr.top + (dr.height - dh) / 2;
          g.save();
          g.imageSmoothingEnabled = true;
          g.drawImage(img, (ox - sx) * z, (oy - sy) * z, dw * z, dh * z);
          g.restore();
          g.imageSmoothingEnabled = false;
        }
      }

      const mapX = (vx) => (vx - sx) * z;
      const mapY = (vy) => (vy - sy) * z;

      const drawNode = (el) => {
        if (!el || el.nodeType !== 1 || isSelfEl(el)) return;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return;
        const r = el.getBoundingClientRect();
        if (!rectsHit(r, sx, sy, sw, sh)) return;

        const dx = mapX(r.left);
        const dy = mapY(r.top);
        const dw = r.width * z;
        const dh = r.height * z;

        // Background fill
        if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') {
          g.fillStyle = cs.backgroundColor;
          g.fillRect(dx, dy, dw, dh);
        }

        // Borders
        const bt = parseFloat(cs.borderTopWidth) || 0;
        const bl = parseFloat(cs.borderLeftWidth) || 0;
        const br = parseFloat(cs.borderRightWidth) || 0;
        const bb = parseFloat(cs.borderBottomWidth) || 0;
        if (bt > 0) { g.fillStyle = cs.borderTopColor; g.fillRect(dx, dy, dw, Math.max(1, bt * z)); }
        if (bl > 0) { g.fillStyle = cs.borderLeftColor; g.fillRect(dx, dy, Math.max(1, bl * z), dh); }
        if (br > 0) { g.fillStyle = cs.borderRightColor; g.fillRect(dx + dw - Math.max(1, br * z), dy, Math.max(1, br * z), dh); }
        if (bb > 0) { g.fillStyle = cs.borderBottomColor; g.fillRect(dx, dy + dh - Math.max(1, bb * z), dw, Math.max(1, bb * z)); }

        // Media / Canvas / SVG
        const tag = el.tagName;
        if (tag === 'CANVAS') {
          try { g.drawImage(el, dx, dy, dw, dh); } catch { /* ignore */ }
          return;
        }
        if (tag === 'IMG') {
          if (el.complete && el.naturalWidth > 0) {
            try { g.drawImage(el, dx, dy, dw, dh); } catch { /* ignore */ }
          }
          return;
        }
        if (tag === 'SVG' || tag === 'svg') {
          const simg = getSvgImage(el, scheduleRepaint);
          if (simg.complete && simg.naturalWidth > 0) {
            g.drawImage(simg, dx, dy, dw, dh);
          }
          return;
        }
        if ((tag === 'INPUT' || tag === 'TEXTAREA') && el.value) {
          g.fillStyle = cs.color || '#000';
          g.font = `${cs.fontWeight} ${parseFloat(cs.fontSize) * z}px ${cs.fontFamily}`;
          g.textBaseline = 'middle';
          g.fillText(el.value, dx + 4 * z, dy + dh / 2);
        }

        // Child nodes (Text & Elements)
        for (let node = el.firstChild; node; node = node.nextSibling) {
          if (node.nodeType === 3) {
            const txt = node.nodeValue;
            if (!txt || !txt.trim() || !rangeRef.current) continue;
            rangeRef.current.selectNodeContents(node);
            const tr = rangeRef.current.getBoundingClientRect();
            if (!rectsHit(tr, sx, sy, sw, sh)) continue;
            const fsPx = Math.max(6, (parseFloat(cs.fontSize) || 11) * z);
            g.fillStyle = cs.color || '#000';
            g.font = `${cs.fontStyle} ${cs.fontWeight} ${fsPx}px ${cs.fontFamily}`;
            g.textBaseline = 'top';
            g.fillText(txt.trim(), mapX(tr.left), mapY(tr.top));
          } else if (node.nodeType === 1) {
            drawNode(node);
          }
        }
      };

      // Paint desktop icons first, then windows sorted by z-index, then taskbar/menus
      const icons = document.querySelectorAll('.desktop > .dicon');
      icons.forEach(drawNode);

      const windows = [...document.querySelectorAll('.desktop > .window')].sort(
        (a, b) => Number(a.style.zIndex || 0) - Number(b.style.zIndex || 0),
      );
      windows.forEach(drawNode);

      const topLayers = document.querySelectorAll('.taskbar, .start-menu, .ctx-menu, .dialog-wrap');
      topLayers.forEach(drawNode);

      // Detect active window name under pointer for status bar
      const hitWin = stack.find((el) => el.closest?.('.window'))?.closest?.('.window');
      const winTitle = hitWin?.querySelector('.title-text')?.textContent;
      if (winTitle) nextMode = winTitle.slice(0, 26);
      else if (stack.some((el) => el.closest?.('.taskbar'))) nextMode = 'Taskbar';

      try {
        const px = g.getImageData(Math.floor(outW / 2), Math.floor(outH / 2), 1, 1).data;
        hex = rgbHex(px[0], px[1], px[2]);
      } catch { /* ignore */ }
    }

    if (invert) {
      g.save();
      g.globalCompositeOperation = 'difference';
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, outW, outH);
      g.restore();
    }

    // Crisp pixel grid at high zoom
    if (grid && z >= 4) {
      g.strokeStyle = 'rgba(128, 128, 128, 0.35)';
      g.lineWidth = 1;
      g.beginPath();
      const ox = ((-srcOffX * z) % z + z) % z;
      const oy = ((-srcOffY * z) % z + z) % z;
      for (let x = ox; x < outW; x += z) {
        g.moveTo(Math.floor(x) + 0.5, 0);
        g.lineTo(Math.floor(x) + 0.5, outH);
      }
      for (let y = oy; y < outH; y += z) {
        g.moveTo(0, Math.floor(y) + 0.5);
        g.lineTo(outW, Math.floor(y) + 0.5);
      }
      g.stroke();
    }

    if (crosshair) {
      const cx = Math.floor(outW / 2) + 0.5;
      const cy = Math.floor(outH / 2) + 0.5;
      g.strokeStyle = 'rgba(255, 40, 40, 0.85)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(cx - 10, cy);
      g.lineTo(cx + 10, cy);
      g.moveTo(cx, cy - 10);
      g.lineTo(cx, cy + 10);
      g.stroke();
    }

    setInfo((prev) => (prev.mode === nextMode && prev.x === dispX && prev.y === dispY && prev.hex === hex ? prev : { mode: nextMode, x: dispX, y: dispY, hex }));
  }, [zoom, grid, invert, crosshair]);

  const schedule = useCallback(() => {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(renderLens);
  }, [renderLens]);

  // Keep canvas sized cleanly to window container
  useEffect(() => {
    const el = hostRef.current;
    const cv = canvasRef.current;
    if (!el || !cv) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r) return;
      const w = Math.max(80, Math.floor(r.width));
      const h = Math.max(60, Math.floor(r.height));
      if (sizeRef.current.w !== w || sizeRef.current.h !== h) {
        sizeRef.current = { w, h };
        cv.width = w;
        cv.height = h;
        schedule();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [schedule]);

  // Global pointer tracking for Desktop & Paint
  useEffect(() => {
    const onMove = (e) => {
      if (frozen) return;
      if (e.target?.closest?.('[data-magnifier-root="1"]')) return;
      ptrRef.current = { x: e.clientX, y: e.clientY };
      schedule();
    };
    const onPaintActivity = () => { if (!frozen) schedule(); };
    const onKey = (e) => {
      if (e.code === 'Space' && document.activeElement?.closest?.('[data-magnifier-root="1"]')) {
        e.preventDefault();
        setFrozen((f) => !f);
      }
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onPaintActivity, { passive: true });
    window.addEventListener('pointerup', onPaintActivity, { passive: true });
    window.addEventListener('keydown', onKey);
    schedule();
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onPaintActivity);
      window.removeEventListener('pointerup', onPaintActivity);
      window.removeEventListener('keydown', onKey);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [frozen, schedule]);

  useEffect(() => {
    os.setTitle(win.id, `Magnifier (${zoom}x)${frozen ? ' [Frozen]' : ''}`, 'magnifier');
  }, [zoom, frozen, win.id, os]);

  const copyHex = () => {
    navigator.clipboard?.writeText(info.hex).catch(() => {});
  };

  return (
    <div className="app mag-app" data-magnifier-root="1" tabIndex={-1}>
      <div className="toolbar mag-bar">
        <label className="mag-lbl">Zoom:</label>
        <select
          className="field mag-sel"
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          title="Magnification level"
        >
          {ZOOMS.map((z) => (
            <option key={z} value={z}>{z}x</option>
          ))}
        </select>
        <button type="button" className={'btn tool ' + (grid ? 'pressed' : '')} onClick={() => setGrid((v) => !v)} title="Pixel grid (4x+)">Grid</button>
        <button type="button" className={'btn tool ' + (invert ? 'pressed' : '')} onClick={() => setInvert((v) => !v)} title="Invert colors">Inv</button>
        <button type="button" className={'btn tool ' + (crosshair ? 'pressed' : '')} onClick={() => setCrosshair((v) => !v)} title="Center crosshair">+</button>
        <button type="button" className={'btn tool ' + (frozen ? 'pressed' : '')} onClick={() => setFrozen((v) => !v)} title="Freeze lens (Space)">{frozen ? 'Frozen' : 'Freeze'}</button>
        <button type="button" className="btn tool" onClick={() => os.open('paint')} title="Open WinBox Paint" style={{ marginLeft: 'auto' }}>Paint</button>
      </div>

      <div ref={hostRef} className="field mag-view">
        <canvas ref={canvasRef} width={296} height={170} className="mag-canvas" />
      </div>

      <StatusBar>
        <span>{info.mode}</span>
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{info.x}, {info.y}</span>
        <span className="mag-hex" onClick={copyHex} title="Click to copy HEX color">
          <span className="mag-swatch" style={{ background: info.hex }} />
          {info.hex}
        </span>
      </StatusBar>
    </div>
  );
}
