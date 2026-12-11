import { useState, useRef, useEffect, useCallback } from 'react';
import { useOS } from '../os/OS.jsx';
import { MenuBar, StatusBar } from '../os/widgets.jsx';
import Icon from '../os/icons.jsx';
import * as fs from '../os/fs.js';
import { audioCtx } from '../os/sound.js';
import { pickLocalFiles, saveLocalFile } from '../os/localFiles.js';
import { pickLocalDirectory } from '../utils/localFolder.js';
import { mountRemovableFolder } from '../utils/virtualDrives.js';

const EXTS = ['wav', 'mp3', 'ogg', 'm4a', 'flac', 'aac', 'mp4', 'webm', 'mov', 'ogv', 'mkv'];
const VIDEO = ['mp4', 'webm', 'mov', 'ogv', 'mkv'];
const MEDIA_TYPES = [{
  description: 'Audio & Video',
  accept: {
    'audio/*': ['.wav', '.mp3', '.ogg', '.m4a', '.flac', '.aac'],
    'video/*': ['.mp4', '.webm', '.mov', '.ogv', '.mkv'],
  },
}];

const MIME_BY_EXT = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  ogv: 'video/ogg',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  aac: 'audio/aac',
};

const PLAYLIST_KEY = 'win95-mp-playlist';
const EQ_FREQS = [60, 230, 910, 3600, 14000];
const EQ_TYPES = ['lowshelf', 'peaking', 'peaking', 'peaking', 'highshelf'];
const fmt = (t) => (isFinite(t) && t >= 0 ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}` : '0:00');

function inferMime(name, currentMime) {
  const clean = (currentMime || '').toLowerCase().split(';')[0].trim();
  if (clean && clean !== 'application/octet-stream' && clean !== 'text/plain') return currentMime;
  return MIME_BY_EXT[fs.ext(name || '')] || currentMime || 'application/octet-stream';
}

function toPlayableBlob(rawBlob, name, declaredMime) {
  if (!rawBlob) return null;
  const mime = inferMime(name, rawBlob.type || declaredMime);
  if (rawBlob instanceof Blob) {
    if (rawBlob.type && rawBlob.type === mime) return rawBlob;
    return new Blob([rawBlob], { type: mime });
  }
  return new Blob([rawBlob], { type: mime });
}

function diagnoseMediaError(el, cur) {
  const code = el?.error?.code;
  const ext = fs.ext(cur?.name || '').toUpperCase();
  if (code === 2) return `Network error while loading "${cur?.name}".`;
  if (code === 3) return `Playback failed while decoding "${cur?.name}". The file may use an unsupported codec (such as HEVC/H.265 or AC-3) or contain damaged frames.`;
  if (code === 4) {
    if (ext === 'MKV' || ext === 'MOV') {
      return `Cannot play "${cur?.name}" (${ext}). This container or its internal audio/video codec is not supported by your browser.`;
    }
    return `Cannot play "${cur?.name}". The file may be empty, damaged, or encoded with a codec your browser does not support (for example HEVC/H.265 in an MP4).`;
  }
  return `Cannot play "${cur?.name}". The file may be damaged or use a format your browser does not support.`;
}

function readInitialPlaylist(hasStartupProps) {
  const items = [];
  try {
    const saved = JSON.parse(localStorage.getItem(PLAYLIST_KEY) || '[]');
    if (Array.isArray(saved) && saved.length) {
      const seen = new Set();
      for (const id of saved) {
        if (typeof id !== 'string' || seen.has(id)) continue;
        seen.add(id);
        const n = fs.get(id);
        if (n && n.type === 'file' && !n.trashed && EXTS.includes(fs.ext(n.name))) {
          items.push({
            id: `fs:${n.id}`,
            fsId: n.id,
            name: n.name,
            video: VIDEO.includes(fs.ext(n.name)),
          });
        }
      }
    }
  } catch { /* ignore */ }
  return {
    list: items,
    curId: !hasStartupProps && items.length ? items[0].id : null,
  };
}

export default function MediaPlayer({ win, props }) {
  const os = useOS();
  fs.useFS();

  const initial = useRef(null);
  if (!initial.current) {
    initial.current = readInitialPlaylist(Boolean(props.fileId || props.localFile));
  }

  const [list, setList] = useState(initial.current.list);
  const [curId, setCurId] = useState(initial.current.curId);
  const [activeSrc, setActiveSrc] = useState('');
  const [mediaErr, setMediaErr] = useState('');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [vol, setVol] = useState(0.8);
  const [muted, setMuted] = useState(false);
  const [loop, setLoop] = useState(false);
  const [showList, setShowList] = useState(false);
  const [winampSkin, setWinampSkin] = useState(false);
  const [showEq, setShowEq] = useState(false);
  const [eqGains, setEqGains] = useState([0, 0, 0, 0, 0]);
  const [eqPreset, setEqPreset] = useState('Flat');
  const [tools, setTools] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  const v = useRef(null);
  const canvas = useRef(null);
  const analyser = useRef(null);
  const filters = useRef([]);
  const raf = useRef(0);
  const wiredEl = useRef(null);
  const lastLaunchKey = useRef('');

  const idx = curId ? list.findIndex((x) => x.id === curId) : -1;
  const cur = idx >= 0 ? list[idx] : null;

  const loadTools = useCallback(async () => {
    if (tools) return tools;
    const mod = await import('../utils/mediaTools.js');
    setTools(mod);
    return mod;
  }, [tools]);

  useEffect(() => {
    if (showEq && !tools) loadTools();
  }, [showEq, tools, loadTools]);

  const addFsNode = useCallback((n, autoPlay = true) => {
    if (!n || n.type !== 'file' || n.trashed) return;
    const itemId = `fs:${n.id}`;
    const newItem = {
      id: itemId,
      fsId: n.id,
      name: n.name,
      video: VIDEO.includes(fs.ext(n.name)),
    };
    setList((prev) => (prev.some((x) => x.id === itemId) ? prev : [...prev, newItem]));
    if (autoPlay) {
      setMediaErr('');
      setCurId(itemId);
      setReloadTick((t) => t + 1);
    }
  }, []);

  const addLocalFiles = useCallback((items, autoPlay = true) => {
    if (!items?.length) return;
    const built = items.map((entry, k) => {
      const f = entry.file || entry;
      const name = entry.name || f.name || `Track ${k + 1}`;
      const sig = `pc:${name}:${f.size || 0}:${f.lastModified || 0}`;
      return {
        id: sig,
        fsId: null,
        file: f,
        name,
        video: f.type?.startsWith('video/') || VIDEO.includes(fs.ext(name)),
      };
    });

    setList((prev) => {
      const next = [...prev];
      for (const it of built) {
        const existingIdx = next.findIndex((x) => x.id === it.id);
        if (existingIdx >= 0) next[existingIdx] = it;
        else next.push(it);
      }
      return next;
    });

    if (autoPlay && built[0]) {
      setMediaErr('');
      setCurId(built[0].id);
      setReloadTick((t) => t + 1);
    }
  }, []);

  // Persist Drive C: tracks deduplicated to localStorage
  useEffect(() => {
    try {
      const ids = [...new Set(list.map((x) => x.fsId).filter(Boolean))];
      localStorage.setItem(PLAYLIST_KEY, JSON.stringify(ids));
    } catch { /* ignore */ }
  }, [list]);

  // Handle opening via props.fileId / props.localFile safely under React StrictMode
  useEffect(() => {
    const launchKey = `${win.nonce || 0}:${props.fileId || ''}:${props.localFile?.name || ''}:${props.localFile?.size || 0}`;
    if (lastLaunchKey.current === launchKey && (props.fileId || props.localFile)) {
      return;
    }
    if (props.fileId) {
      lastLaunchKey.current = launchKey;
      const n = fs.get(props.fileId);
      if (n) addFsNode(n, true);
    } else if (props.localFile) {
      lastLaunchKey.current = launchKey;
      addLocalFiles([props.localFile], true);
    }
  }, [win.nonce, props.fileId, props.localFile, addFsNode, addLocalFiles]);

  // Sync window title
  useEffect(() => {
    os.setTitle(
      win.id,
      cur
        ? `${cur.name} - ${winampSkin ? 'Winamp 95' : 'WinBox Player'}`
        : (winampSkin ? 'Winamp 95 Skin' : 'WinBox Player')
    );
  }, [cur, win.id, os, winampSkin]);

  // Sync volume & mute
  useEffect(() => {
    if (v.current) {
      v.current.volume = vol;
      v.current.muted = muted;
    }
  }, [vol, muted, activeSrc]);

  const wire = useCallback(() => {
    const el = v.current;
    if (!el || !cur || cur.remoteUrl) return;
    if (wiredEl.current === el && analyser.current) return;
    try {
      const c = audioCtx();
      if (!c) return;
      if (c.state === 'suspended') c.resume().catch(() => {});
      const src = c.createMediaElementSource(el);
      const nodes = EQ_FREQS.map((freq, i) => {
        const b = c.createBiquadFilter();
        b.type = EQ_TYPES[i];
        b.frequency.value = freq;
        b.Q.value = 1.1;
        b.gain.value = eqGains[i] || 0;
        return b;
      });
      for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
      const an = c.createAnalyser();
      an.fftSize = 64;
      src.connect(nodes[0]);
      nodes[nodes.length - 1].connect(an);
      an.connect(c.destination);
      filters.current = nodes;
      analyser.current = an;
      wiredEl.current = el;
    } catch { /* already wired or unsupported */ }
  }, [cur, eqGains]);

  useEffect(() => {
    const c = audioCtx();
    filters.current.forEach((node, i) => {
      try {
        if (c) node.gain.setTargetAtTime(eqGains[i] || 0, c.currentTime, 0.02);
        else node.gain.value = eqGains[i] || 0;
      } catch { /* ignore */ }
    });
  }, [eqGains]);

  // Single authoritative active-track loader & blob URL lifecycle (StrictMode-safe)
  useEffect(() => {
    if (!cur) {
      setActiveSrc('');
      setPlaying(false);
      setTime(0);
      setDur(0);
      setMediaErr('');
      return;
    }

    let cancelled = false;
    let createdBlobUrl = '';

    setTime(0);
    setDur(0);
    setPlaying(false);
    setMediaErr('');

    (async () => {
      try {
        let nextUrl = '';
        if (cur.remoteUrl) {
          nextUrl = cur.remoteUrl;
        } else if (cur.fsId) {
          const n = fs.get(cur.fsId);
          if (!n || n.trashed) {
            throw new Error(`"${cur.name}" is no longer available on Drive C:.`);
          }
          const rawBlob = fs.toBlob(n);
          const blob = toPlayableBlob(rawBlob, n.name, n.mime);
          if (!blob || blob.size === 0) {
            throw new Error(`"${n.name}" is empty (0 bytes) or damaged.`);
          }
          createdBlobUrl = URL.createObjectURL(blob);
          nextUrl = createdBlobUrl;
        } else if (cur.file) {
          const blob = toPlayableBlob(cur.file, cur.name, cur.file.type);
          if (!blob || blob.size === 0) {
            throw new Error(`"${cur.name}" is empty (0 bytes) or unreadable.`);
          }
          createdBlobUrl = URL.createObjectURL(blob);
          nextUrl = createdBlobUrl;
        } else if (cur.getFile) {
          const f = await cur.getFile();
          if (cancelled) return;
          const blob = toPlayableBlob(f, cur.name, f.type);
          if (!blob || blob.size === 0) {
            throw new Error(`"${cur.name}" is empty (0 bytes) or unreadable.`);
          }
          createdBlobUrl = URL.createObjectURL(blob);
          nextUrl = createdBlobUrl;
        }

        if (cancelled) {
          if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
          return;
        }
        setActiveSrc(nextUrl);
      } catch (err) {
        if (cancelled) {
          if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
          return;
        }
        setActiveSrc('');
        setMediaErr(err?.message || `Could not load "${cur.name}".`);
      }
    })();

    return () => {
      cancelled = true;
      if (createdBlobUrl) {
        URL.revokeObjectURL(createdBlobUrl);
      }
    };
  }, [cur?.id, cur?.fsId, cur?.file, cur?.getFile, cur?.remoteUrl, cur?.name, reloadTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Trigger load/play smoothly once activeSrc is committed to <video>
  useEffect(() => {
    const el = v.current;
    if (!el || !activeSrc) return;
    el.volume = vol;
    el.muted = muted;
    el.load();
    const c = audioCtx();
    if (c && c.state === 'running') {
      wire();
    }
    el.play().catch(() => {
      // Autoplay without user gesture may pause silently until ▶ is clicked
    });
  }, [activeSrc]); // eslint-disable-line react-hooks/exhaustive-deps

  // Visualizer loop
  useEffect(() => {
    const draw = () => {
      const cv = canvas.current;
      const an = analyser.current;
      if (cv) {
        const g = cv.getContext('2d');
        const w = cv.width;
        const h = cv.height;
        g.fillStyle = '#000';
        g.fillRect(0, 0, w, h);
        if (an) {
          const d = new Uint8Array(an.frequencyBinCount);
          an.getByteFrequencyData(d);
          const bw = w / d.length;
          d.forEach((val, i) => {
            const bh = (val / 255) * h;
            g.fillStyle = winampSkin
              ? (val > 190 ? '#ff3333' : val > 120 ? '#ffff33' : '#00ff66')
              : `hsl(${120 - (val / 255) * 120},100%,50%)`;
            g.fillRect(i * bw + 1, h - bh, Math.max(1, bw - 2), bh);
          });
        }
      }
      raf.current = requestAnimationFrame(draw);
    };
    raf.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf.current);
  }, [winampSkin, cur?.video]);

  const openFile = async () => {
    const n = await os.fileDialog({ mode: 'open', exts: EXTS, title: 'Open Media (Drive C:)', start: 'media' });
    if (n) addFsNode(n, true);
  };

  const openFromPC = async () => {
    const picked = await pickLocalFiles({
      accept: 'audio/*,video/*,.wav,.mp3,.ogg,.m4a,.flac,.aac,.mp4,.webm,.mov,.ogv,.mkv',
      types: MEDIA_TYPES,
      multiple: true,
    });
    if (picked?.length) addLocalFiles(picked, true);
  };

  const toggle = () => {
    const el = v.current;
    if (!el || !cur) {
      openFile();
      return;
    }
    if (!activeSrc) {
      setMediaErr('');
      setReloadTick((t) => t + 1);
      return;
    }
    const c = audioCtx();
    if (c && c.state === 'suspended') c.resume().catch(() => {});
    wire();
    if (el.paused) {
      el.play().catch((e) => {
        const detail = e?.message || 'Playback was blocked or unsupported.';
        setMediaErr(detail);
        os.msg({ icon: 'error', title: 'WinBox Player', text: `Cannot play "${cur.name}": ${detail}` });
      });
    } else {
      el.pause();
    }
  };

  const stop = () => {
    const el = v.current;
    if (el) {
      el.pause();
      try { el.currentTime = 0; } catch { /* ignore */ }
    }
    setPlaying(false);
    setTime(0);
  };

  const go = (nextIndex) => {
    if (nextIndex >= 0 && nextIndex < list.length) {
      setMediaErr('');
      setCurId(list[nextIndex].id);
    }
  };

  const removeTrack = (idToRemove) => {
    const rmIdx = list.findIndex((x) => x.id === idToRemove);
    if (rmIdx < 0) return;
    const nextList = list.filter((x) => x.id !== idToRemove);
    setList(nextList);
    if (curId === idToRemove) {
      if (!nextList.length) {
        stop();
        setCurId(null);
      } else {
        const nextItem = nextList[Math.min(rmIdx, nextList.length - 1)];
        setCurId(nextItem.id);
      }
    }
  };

  const mountMediaFolder = async () => {
    const res = await pickLocalDirectory({ acceptExts: EXTS });
    if (!res) return;
    if (!res.entries.length) {
      os.msg({ icon: 'info', title: 'Media Folder', text: `No supported audio or video files found inside "${res.name}".` });
      return;
    }
    const drive = mountRemovableFolder(res);
    const added = res.entries.map((en, k) => ({
      id: `zc:${drive.id}:${k}:${en.name}`,
      fsId: null,
      getFile: en.getFile,
      name: en.name,
      driveLabel: drive.letter,
      video: VIDEO.includes(en.ext),
    }));
    setList((prev) => [...prev, ...added]);
    if (added[0]) {
      setMediaErr('');
      setCurId(added[0].id);
    }
  };

  const importM3uText = async (rawText) => {
    const mod = await loadTools();
    const entries = mod.parseM3u(rawText);
    if (!entries.length) {
      os.msg({ icon: 'warning', title: 'Import M3U', text: 'No playable entries found inside this M3U playlist.' });
      return;
    }
    const added = [];
    let skipped = 0;
    for (const ent of entries) {
      if (ent.isUrl) {
        added.push({
          id: `url:${ent.source}`,
          fsId: null,
          remoteUrl: ent.source,
          name: ent.title,
          video: VIDEO.includes(fs.ext(ent.source)),
        });
      } else {
        const node = fs.resolve(ent.source) || fs.search(ent.source.split(/[\\/]/).pop() || '')[0];
        if (node && node.type === 'file') {
          added.push({
            id: `fs:${node.id}`,
            fsId: node.id,
            name: ent.title || node.name,
            video: VIDEO.includes(fs.ext(node.name)),
          });
        } else {
          skipped++;
        }
      }
    }
    if (added.length) {
      setList((prev) => {
        const existing = new Set(prev.map((x) => x.id));
        const uniqueNew = added.filter((x) => !existing.has(x.id));
        return [...prev, ...uniqueNew];
      });
      if (!curId) setCurId(added[0].id);
    }
    os.msg({
      icon: added.length ? 'info' : 'warning',
      title: 'M3U Playlist Imported',
      text: `Added ${added.length} track(s) to playlist.` + (skipped ? `\n${skipped} local reference(s) were not found on Drive C:.` : ''),
    });
  };

  const importM3uFromPC = async () => {
    const picked = await pickLocalFiles({
      accept: '.m3u,.m3u8,audio/x-mpegurl',
      types: [{ description: 'M3U Playlists', accept: { 'audio/x-mpegurl': ['.m3u', '.m3u8'] } }],
    });
    if (picked?.file) await importM3uText(await picked.file.text());
  };

  const exportM3u = async (target = 'pc') => {
    if (!list.length) {
      os.msg({ icon: 'info', title: 'Export M3U', text: 'Add at least one track to the playlist first.' });
      return;
    }
    const mod = await loadTools();
    const m3uText = mod.buildM3u(list, (fsId) => fs.pathOf(fsId));
    if (target === 'c') {
      const name = await os.prompt({ title: 'Save M3U to C:\\', label: 'Playlist filename:', value: 'Playlist.m3u' });
      if (!name) return;
      const finalName = /\.m3u8?$/i.test(name) ? name : `${name}.m3u`;
      fs.create({ name: finalName, parent: 'media', data: m3uText, mime: 'audio/x-mpegurl' });
      os.msg({ icon: 'info', title: 'Export M3U', text: `Saved "${finalName}" to C:\\Windows\\Media.` });
    } else {
      await saveLocalFile({
        data: m3uText,
        name: 'WinBox-Playlist.m3u',
        mime: 'audio/x-mpegurl;charset=utf-8',
        types: [{ description: 'M3U Playlist', accept: { 'audio/x-mpegurl': ['.m3u'] } }],
      });
    }
  };

  const saveCurrentToMediaFolder = async () => {
    if (!cur?.file) return;
    try {
      const n = await fs.importFile(cur.file, 'media');
      const newId = `fs:${n.id}`;
      setList((prev) => prev.map((it) => (it.id === cur.id ? { ...it, id: newId, fsId: n.id, name: n.name } : it)));
      setCurId(newId);
      os.msg({ icon: 'info', title: 'WinBox Player', text: `Saved "${n.name}" to C:\\Windows\\Media for offline replay.` });
    } catch (e) {
      os.msg({ icon: 'error', title: 'WinBox Player', text: e.message });
    }
  };

  const ended = () => {
    const el = v.current;
    if (loop && list.length === 1 && el) {
      el.currentTime = 0;
      el.play().catch(() => {});
    } else if (idx >= 0 && idx < list.length - 1) {
      setCurId(list[idx + 1].id);
    } else if (loop && list.length) {
      setCurId(list[0].id);
    } else {
      setPlaying(false);
    }
  };

  const fullscreen = () => {
    try { v.current?.requestFullscreen?.(); } catch { os.msg({ icon: 'info', text: 'Full screen is not available.' }); }
  };

  const sounds = fs.children('media').filter((n) => n.type === 'file');

  const onDropMedia = async (e) => {
    const files = [...(e.dataTransfer?.files || [])];
    const m3u = files.find((f) => /\.(m3u|m3u8)$/i.test(f.name));
    if (m3u) {
      e.preventDefault();
      await importM3uText(await m3u.text());
      return;
    }
    const mediaFiles = files.filter((f) => EXTS.includes(fs.ext(f.name)) || f.type.startsWith('audio/') || f.type.startsWith('video/'));
    if (!mediaFiles.length) return;
    e.preventDefault();
    addLocalFiles(mediaFiles, true);
  };

  const handleVideoError = (e) => {
    const el = e.currentTarget;
    // Ignore aborted loads or stale events when no active source is set
    if (!cur || !activeSrc || !el?.error || el.error.code === 1) return;
    const msg = diagnoseMediaError(el, cur);
    setPlaying(false);
    setMediaErr(msg);
  };

  const onKeyDown = (e) => {
    if (e.target.closest('input,select,textarea,button')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      toggle();
    } else if (e.code === 'ArrowLeft' && v.current && cur) {
      e.preventDefault();
      v.current.currentTime = Math.max(0, v.current.currentTime - 5);
    } else if (e.code === 'ArrowRight' && v.current && cur) {
      e.preventDefault();
      v.current.currentTime = Math.min(dur || 0, v.current.currentTime + 5);
    } else if (e.key.toLowerCase() === 'm') {
      setMuted((m) => !m);
    }
  };

  const menus = [
    {
      label: '&File',
      items: [
        { label: '&Open (Drive C:)...', onClick: openFile },
        { label: 'Open from &Local PC...', onClick: openFromPC },
        { label: 'Mount PC Media &Folder (Zero-Copy)...', onClick: mountMediaFolder },
        { label: '&Save Current Track to C:\\Media', disabled: !cur?.file || !!cur?.fsId, onClick: saveCurrentToMediaFolder },
        { sep: true },
        { label: '&Import M3U Playlist...', onClick: importM3uFromPC },
        { label: '&Export M3U to PC...', disabled: !list.length, onClick: () => exportM3u('pc') },
        { label: 'Export M3U to C:\\&Media...', disabled: !list.length, onClick: () => exportM3u('c') },
        { label: '&Clear Playlist', disabled: !list.length, onClick: () => { stop(); setList([]); setCurId(null); setMediaErr(''); } },
        { sep: true },
        { label: 'E&xit', onClick: () => os.close(win.id) },
      ],
    },
    {
      label: '&View',
      items: [
        { label: '&Winamp Compact Skin', checked: winampSkin, onClick: () => setWinampSkin((w) => !w) },
        { label: '5-Band &Equalizer', checked: showEq, onClick: () => setShowEq((x) => !x) },
        { label: '&Playlist', checked: showList, onClick: () => setShowList((s) => !s) },
        { sep: true },
        { label: '&Full Screen (video)', disabled: !cur?.video, onClick: fullscreen },
      ],
    },
    {
      label: '&Play',
      items: [
        { label: '&Play/Pause', onClick: toggle },
        { label: '&Stop', onClick: stop },
        { label: '&Repeat', checked: loop, onClick: () => setLoop(!loop) },
        { label: '&Mute', checked: muted, onClick: () => setMuted(!muted) },
      ],
    },
    {
      label: '&Sounds',
      items: sounds.length ? sounds.map((n) => ({ label: n.name, onClick: () => addFsNode(n, true) })) : [{ label: '(none)', disabled: true }],
    },
    {
      label: '&Help',
      items: [
        { label: '&Help Topics', onClick: () => os.open('help') },
        { sep: true },
        {
          label: '&About WinBox Player',
          onClick: () => os.msg({
            icon: 'info',
            title: 'About WinBox Player',
            text: 'WinBox Player\nPlays audio and video files with M3U playlists, 5-Band Equalizer, and Winamp 95 compact skin.',
          }),
        },
      ],
    },
  ];

  const bands = tools?.EQ_BANDS || EQ_FREQS.map((hz) => ({ hz, label: hz >= 1000 ? (hz / 1000).toFixed(1) + 'k' : String(hz) }));
  const presets = tools?.EQ_PRESETS || { Flat: [0, 0, 0, 0, 0] };

  return (
    <div
      className={'app mp ' + (winampSkin ? 'mp-winamp' : '')}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDropMedia}
    >
      <MenuBar menus={menus} />

      <div className={winampSkin ? 'wa-deck' : 'mp-classic'}>
        <div className={winampSkin ? 'wa-lcd' : 'mp-screen'}>
          {winampSkin && (
            <div className="wa-lcd-row">
              <span className="wa-timer">{fmt(time)}</span>
              <div className="wa-meta">
                <div className="wa-title">{cur ? cur.name : 'WINAMP 95 READY — DROP AUDIO OR M3U'}</div>
                <div className="wa-sub">{playing ? 'PLAYING' : 'STOPPED'} · {fmt(dur)} · 44kHz</div>
              </div>
            </div>
          )}
          <video
            ref={v}
            className={winampSkin ? 'wa-video' : 'mp-video'}
            style={{ display: cur?.video && !mediaErr ? 'block' : 'none' }}
            src={activeSrc || undefined}
            playsInline
            preload="metadata"
            onPlay={() => { setPlaying(true); setMediaErr(''); }}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => { setDur(e.currentTarget.duration); setMediaErr(''); }}
            onEnded={ended}
            onError={handleVideoError}
          />
          {(!cur?.video || mediaErr) && (
            <canvas
              ref={canvas}
              width={winampSkin ? 320 : 400}
              height={winampSkin ? 44 : 120}
              className={winampSkin ? 'wa-vis' : 'mp-vis'}
            />
          )}
          {!winampSkin && !cur && (
            <div className="mp-hint">Drop audio, video, or .M3U here, or click PC Open...</div>
          )}
          {mediaErr && (
            <div className="mp-err-overlay">
              <div className="mp-err-text">{mediaErr}</div>
              <div className="btn-row" style={{ justifyContent: 'center', marginTop: 6 }}>
                <button className="btn tool" onClick={() => { setMediaErr(''); setReloadTick((t) => t + 1); }}>Retry</button>
                {cur && <button className="btn tool" onClick={() => removeTrack(cur.id)}>Remove Track</button>}
                <button className="btn tool" onClick={openFromPC}>PC Open...</button>
              </div>
            </div>
          )}
        </div>

        <div className={winampSkin ? 'wa-controls' : 'mp-controls'}>
          <input
            type="range"
            className="mp-seek"
            min="0"
            max={dur || 0}
            step="0.1"
            value={time}
            disabled={!cur || !activeSrc}
            onChange={(e) => {
              if (v.current) v.current.currentTime = +e.target.value;
              setTime(+e.target.value);
            }}
          />
          {winampSkin ? (
            <div className="wa-bar">
              <button className="wa-btn" onClick={() => go(idx - 1)} disabled={idx <= 0} title="Previous">|◀</button>
              <button className="wa-btn" onClick={toggle} title="Play/Pause">{playing ? '||' : '▶'}</button>
              <button className="wa-btn" onClick={stop} disabled={!cur} title="Stop">■</button>
              <button className="wa-btn" onClick={() => go(idx + 1)} disabled={idx >= list.length - 1} title="Next">▶|</button>
              <button className="wa-btn" onClick={openFromPC} title="Open Local Files">Eject</button>
              <input type="range" min="0" max="1" step="0.05" value={vol} onChange={(e) => { setVol(+e.target.value); setMuted(false); }} style={{ width: 58 }} title="Volume" />
              <button className={'wa-btn ' + (loop ? 'on' : '')} onClick={() => setLoop(!loop)} title="Repeat">REP</button>
              <button className={'wa-btn ' + (showEq ? 'on' : '')} onClick={() => setShowEq((x) => !x)} title="5-Band Equalizer">EQ</button>
              <button className={'wa-btn ' + (showList ? 'on' : '')} onClick={() => setShowList((x) => !x)} title="Playlist">PL</button>
              <button className="wa-btn" onClick={() => setWinampSkin(false)} title="Switch to WinBox 95 skin">W95</button>
            </div>
          ) : (
            <div className="mp-row">
              <button className="btn tool" onClick={() => go(idx - 1)} disabled={idx <= 0} title="Previous">|◀</button>
              <button className="btn tool" onClick={toggle} title="Play/Pause" style={{ minWidth: 40 }}>{playing ? '||' : '▶'}</button>
              <button className="btn tool" onClick={stop} disabled={!cur} title="Stop">■</button>
              <button className="btn tool" onClick={() => go(idx + 1)} disabled={idx >= list.length - 1} title="Next">▶|</button>
              <button className={'btn tool ' + (loop ? 'pressed' : '')} onClick={() => setLoop(!loop)} title="Repeat">↻</button>
              <button className="btn tool" onClick={openFromPC} title="Open audio or video from your computer">PC Open...</button>
              <button className={'btn tool ' + (showEq ? 'pressed' : '')} onClick={() => setShowEq((x) => !x)} title="5-Band Equalizer">EQ</button>
              <button className="btn tool" onClick={() => setWinampSkin(true)} title="Switch to Compact Winamp Skin">Winamp</button>
              <span className="mp-time" style={{ fontVariantNumeric: 'tabular-nums' }}>{fmt(time)} / {fmt(dur)}</span>
              <button className={'btn tool ' + (muted ? 'pressed' : '')} onClick={() => setMuted(!muted)} title="Mute"><Icon name={muted ? 'speakerMute' : 'speaker'} size={14} /></button>
              <input type="range" min="0" max="1" step="0.05" value={vol} onChange={(e) => { setVol(+e.target.value); setMuted(false); }} style={{ width: 56 }} title="Volume" />
              {cur?.video && <button className="btn tool" onClick={fullscreen} title="Full screen">[ ]</button>}
            </div>
          )}
        </div>
      </div>

      {showEq && (
        <div className="mp-eq sunken">
          <div className="mp-eq-head">
            <b>Equalizer (5-Band)</b>
            <select
              className="field"
              value={eqPreset}
              onChange={(e) => {
                const name = e.target.value;
                setEqPreset(name);
                if (presets[name]) setEqGains([...presets[name]]);
              }}
            >
              {Object.keys(presets).map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <button className="btn tool" onClick={() => { setEqPreset('Flat'); setEqGains([0, 0, 0, 0, 0]); }}>Reset</button>
          </div>
          <div className="mp-eq-bands">
            {bands.map((b, i) => (
              <label key={b.hz} className="mp-eq-band">
                <span>{eqGains[i] > 0 ? `+${eqGains[i]}` : eqGains[i]}</span>
                <input
                  type="range"
                  min="-12"
                  max="12"
                  step="1"
                  value={eqGains[i]}
                  onChange={(e) => {
                    const next = [...eqGains];
                    next[i] = +e.target.value;
                    setEqGains(next);
                  }}
                />
                <small>{b.label}</small>
              </label>
            ))}
          </div>
        </div>
      )}

      {showList && (
        <div className="field mp-list">
          {list.length === 0 && (
            <div style={{ padding: 6, color: winampSkin ? '#00c050' : '#808080' }}>
              Playlist is empty. Drop media/.M3U files or use File &gt; Open...
            </div>
          )}
          {list.map((it, i) => (
            <div
              key={it.id}
              className={'fd-item ' + (i === idx ? 'sel' : '')}
              onClick={() => { setMediaErr(''); setCurId(it.id); }}
              onDoubleClick={() => { setMediaErr(''); setCurId(it.id); setReloadTick((t) => t + 1); }}
            >
              <Icon name={it.video ? 'video' : 'audio'} size={16} />
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.name}</span>
              <span style={{ color: i === idx ? '#fff' : (winampSkin ? '#00b048' : '#808080'), fontSize: 10 }}>
                {it.fsId ? 'C:\\' : it.remoteUrl ? 'Stream' : it.driveLabel || 'Local PC'}
              </span>
              <button
                type="button"
                className="mp-rm"
                title="Remove from playlist"
                aria-label={`Remove ${it.name}`}
                onClick={(e) => { e.stopPropagation(); removeTrack(it.id); }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <StatusBar>
        <span>{mediaErr ? 'Playback error' : cur ? `${playing ? 'Playing' : 'Paused'}: ${cur.name}` : 'Ready'}</span>
        <span>{list.length} item(s)</span>
      </StatusBar>
    </div>
  );
}
