import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useOS } from '../os/OS.jsx';
import { MenuBar, StatusBar, Dialog } from '../os/widgets.jsx';
import Icon from '../os/icons.jsx';
import * as fs from '../os/fs.js';
import { fmtSize } from '../os/actions.js';
import { pickLocalFiles, saveLocalFile } from '../os/localFiles.js';
import {
  WINZIP_ACCEPT,
  WINZIP_EXTS,
  sanitizeArchivePath,
  isTextFileName,
  isImageFileName,
  guessFileType,
  openArchiveBuffer,
  buildArchiveBuffer,
  strToU8,
  strFromU8,
} from '../utils/winzipEngine.js';

const FAV_KEY = 'winzip_favorites_v1';

function loadFavorites() {
  try {
    const raw = localStorage.getItem(FAV_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

function saveFavorites(list) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(list.slice(0, 30)));
  } catch {
    // Ignore storage quota errors
  }
}

async function nodeToUint8(node) {
  if (!node) return new Uint8Array(0);
  const d = node.data;
  if (d instanceof Uint8Array) return d;
  if (d instanceof ArrayBuffer) return new Uint8Array(d);
  if (d instanceof Blob) return new Uint8Array(await d.arrayBuffer());
  if (typeof d === 'string') return strToU8(d);
  return new Uint8Array(0);
}

async function collectFsItems(nodeIds) {
  const out = [];
  const seen = new Set();

  const walk = async (node, prefixParts) => {
    if (!node || node.trashed || seen.has(node.id)) return;
    seen.add(node.id);
    if (node.type === 'folder') {
      const nextParts = [...prefixParts, node.name];
      const kids = fs.children(node.id);
      for (const k of kids) {
        await walk(k, nextParts);
      }
      return;
    }
    const bytes = await nodeToUint8(node);
    const parts = sanitizeArchivePath([...prefixParts, node.name].join('/')) || [node.name];
    const path = parts.join('/');
    out.push({
      path,
      name: parts[parts.length - 1],
      parts,
      folderPath: parts.slice(0, -1).join('/'),
      size: bytes.length,
      packedSize: bytes.length,
      ratio: 0,
      modified: node.modified || Date.now(),
      type: guessFileType(parts[parts.length - 1]),
      data: bytes,
    });
  };

  for (const id of nodeIds) {
    const n = fs.get(id);
    if (n) await walk(n, []);
  }
  return out;
}

function ensureFolderChain(rootId, parts) {
  let cur = rootId;
  for (const part of parts) {
    const existing = fs.children(cur).find((c) => c.type === 'folder' && c.name.toLowerCase() === part.toLowerCase());
    if (existing) cur = existing.id;
    else cur = fs.create({ name: part, parent: cur, type: 'folder', unique: false }).id;
  }
  return cur;
}

function guessMime(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const map = {
    txt: 'text/plain',
    md: 'text/plain',
    log: 'text/plain',
    ini: 'text/plain',
    bat: 'text/plain',
    json: 'application/json',
    html: 'text/html',
    htm: 'text/html',
    css: 'text/css',
    js: 'text/javascript',
    rtf: 'application/rtf',
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    bmp: 'image/bmp',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    wav: 'audio/wav',
    mp3: 'audio/mpeg',
    zip: 'application/zip',
    gz: 'application/gzip',
  };
  return map[ext] || 'application/octet-stream';
}

function fmtDateShort(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const mm = d.getMonth() + 1;
  const dd = d.getDate();
  const yy = String(d.getFullYear()).slice(-2);
  let h = d.getHours();
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${mm}/${dd}/${yy} ${h}:${m} ${ap}`;
}

function hexPreview(u8, maxBytes = 1024) {
  const slice = u8.subarray(0, maxBytes);
  const lines = [];
  for (let i = 0; i < slice.length; i += 16) {
    const row = slice.subarray(i, i + 16);
    const addr = i.toString(16).padStart(4, '0').toUpperCase();
    const hex = [...row].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ').padEnd(47, ' ');
    const ascii = [...row].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
    lines.push(`${addr}:  ${hex}  ${ascii}`);
  }
  if (u8.length > maxBytes) {
    lines.push(`\n... (${fmtSize(u8.length - maxBytes)} more bytes not shown)`);
  }
  return lines.join('\n');
}

function scanFsArchives() {
  const all = fs.exportAllNodes();
  const out = [];
  for (const n of all) {
    if (n.trashed || n.type !== 'file') continue;
    const ext = fs.ext(n.name);
    if (WINZIP_EXTS.includes(ext) || /\.tar\.gz$/i.test(n.name)) {
      out.push({
        id: `fs:${n.id}`,
        fsNodeId: n.id,
        name: n.name,
        pathLabel: fs.pathOf(n.id),
        size: n.size || 0,
        modified: n.modified,
      });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export default function WinZip({ win, props }) {
  const os = useOS();
  fs.useFS();

  const [archive, setArchive] = useState(null);
  const [entries, setEntries] = useState([]);
  const [sel, setSel] = useState(new Set());
  const [sortCol, setSortCol] = useState('name');
  const [sortAsc, setSortAsc] = useState(true);
  const [level, setLevel] = useState(6);
  const [showPreview, setShowPreview] = useState(false);
  const [previewItem, setPreviewItem] = useState(null);
  const [modal, setModal] = useState(null);
  const [light, setLight] = useState('green');
  const [statusMsg, setStatusMsg] = useState('');
  const [favorites, setFavorites] = useState(loadFavorites);

  const previewUrlRef = useRef(null);
  const lastSelRef = useRef(null);
  const handledPropRef = useRef('');

  const revokePreviewUrl = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }, []);

  useEffect(() => () => revokePreviewUrl(), [revokePreviewUrl]);

  useEffect(() => {
    if (!archive) {
      os.setTitle(win.id, 'WinBox ZIP', 'winzip');
    } else {
      os.setTitle(win.id, `WinBox ZIP - ${archive.name}${archive.dirty ? '*' : ''}`, 'winzip');
    }
  }, [archive, win.id, os]);

  const pinFavorite = useCallback((meta) => {
    setFavorites((prev) => {
      const id = meta.fsNodeId ? `fs:${meta.fsNodeId}` : `local:${meta.name}`;
      const filtered = prev.filter((x) => x.id !== id);
      const next = [
        {
          id,
          name: meta.name,
          fsNodeId: meta.fsNodeId || null,
          pathLabel: meta.pathLabel || meta.name,
          format: meta.format || 'zip',
          addedAt: Date.now(),
        },
        ...filtered,
      ];
      saveFavorites(next);
      return next;
    });
  }, []);

  const loadBuffer = useCallback(
    (name, u8, source = {}) => {
      setLight('amber');
      try {
        const parsed = openArchiveBuffer(name, u8);
        revokePreviewUrl();
        setPreviewItem(null);
        setEntries(parsed.entries);
        setSel(new Set());
        setArchive({
          name,
          format: parsed.format,
          formatLabel: parsed.formatLabel,
          compressedBytes: parsed.compressedBytes,
          fsNodeId: source.fsNodeId || null,
          localHandle: source.localHandle || null,
          dirty: false,
        });
        setLight('green');
        setStatusMsg(`Opened ${name} (${parsed.entries.length} file${parsed.entries.length === 1 ? '' : 's'})`);
        pinFavorite({
          name,
          fsNodeId: source.fsNodeId || null,
          pathLabel: source.fsNodeId ? fs.pathOf(source.fsNodeId) : `Local PC: ${name}`,
          format: parsed.format,
        });
      } catch (err) {
        setLight('red');
        os.msg({ icon: 'error', title: 'WinBox ZIP', text: err.message || `Could not open ${name}.` });
      }
    },
    [os, pinFavorite, revokePreviewUrl],
  );

  const openFsNode = useCallback(
    async (node) => {
      if (!node) return;
      const bytes = await nodeToUint8(node);
      loadBuffer(node.name, bytes, { fsNodeId: node.id });
    },
    [loadBuffer],
  );

  // Open archive or compress files passed from Explorer / OS
  useEffect(() => {
    const key = `${props.fileId || ''}|${(props.addNodeIds || []).join(',')}|${win.nonce || 0}`;
    if (handledPropRef.current === key) return;
    handledPropRef.current = key;

    if (props.fileId) {
      const node = fs.get(props.fileId);
      if (node) openFsNode(node);
    } else if (props.addNodeIds?.length) {
      (async () => {
        const added = await collectFsItems(props.addNodeIds);
        if (!added.length) return;
        const firstNode = fs.get(props.addNodeIds[0]);
        const baseName = firstNode ? firstNode.name.replace(/\.[^.]+$/, '') : 'Archive';
        const archName = `${baseName}.zip`;
        const built = buildArchiveBuffer(added, { format: 'zip', level, archiveName: archName });
        const reparsed = openArchiveBuffer(archName, built.bytes);
        setEntries(reparsed.entries);
        setSel(new Set(reparsed.entries.map((e) => e.path)));
        setArchive({
          name: archName,
          format: 'zip',
          formatLabel: 'WinBox ZIP Archive (.zip)',
          compressedBytes: built.bytes.length,
          fsNodeId: null,
          localHandle: null,
          dirty: true,
        });
        setStatusMsg(`Prepared ${archName} with ${reparsed.entries.length} file(s). Save to C:\\ or Download.`);
      })();
    }
  }, [props.fileId, props.addNodeIds, win.nonce, level, openFsNode]);

  const sortedEntries = useMemo(() => {
    const list = [...entries];
    const dir = sortAsc ? 1 : -1;
    list.sort((a, b) => {
      let cmp = 0;
      if (sortCol === 'name') cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      else if (sortCol === 'type') cmp = a.type.localeCompare(b.type);
      else if (sortCol === 'modified') cmp = (a.modified || 0) - (b.modified || 0);
      else if (sortCol === 'size') cmp = a.size - b.size;
      else if (sortCol === 'ratio') cmp = a.ratio - b.ratio;
      else if (sortCol === 'packed') cmp = a.packedSize - b.packedSize;
      else if (sortCol === 'path') cmp = a.folderPath.localeCompare(b.folderPath);
      if (cmp === 0) cmp = a.path.localeCompare(b.path);
      return cmp * dir;
    });
    return list;
  }, [entries, sortCol, sortAsc]);

  const selectedEntries = useMemo(() => sortedEntries.filter((e) => sel.has(e.path)), [sortedEntries, sel]);
  const totalBytes = useMemo(() => entries.reduce((s, e) => s + e.size, 0), [entries]);
  const selectedBytes = useMemo(() => selectedEntries.reduce((s, e) => s + e.size, 0), [selectedEntries]);

  const toggleSort = (col) => {
    if (sortCol === col) setSortAsc((v) => !v);
    else {
      setSortCol(col);
      setSortAsc(true);
    }
  };

  const recompressStats = useCallback(
    (nextEntries, nextArchive) => {
      const target = nextArchive || archive;
      if (!target) return;
      if (!nextEntries.length) {
        setEntries([]);
        setArchive({ ...target, compressedBytes: 0, dirty: true });
        return;
      }
      setLight('amber');
      try {
        const built = buildArchiveBuffer(nextEntries, {
          format: target.format,
          level,
          archiveName: target.name,
        });
        const effName =
          built.effectiveFormat === 'tgz' && !/\.(tgz|tar\.gz)$/i.test(target.name)
            ? target.name.replace(/\.[^.]+$/, '.tar.gz')
            : target.name;
        const reparsed = openArchiveBuffer(effName, built.bytes);
        setEntries(reparsed.entries);
        setArchive({
          ...target,
          name: effName,
          format: reparsed.format,
          formatLabel: reparsed.formatLabel,
          compressedBytes: built.bytes.length,
          dirty: true,
        });
        setLight('green');
      } catch (err) {
        setLight('red');
        os.msg({ icon: 'error', title: 'WinBox ZIP Compression', text: err.message });
      }
    },
    [archive, level, os],
  );

  const openFromOS = async () => {
    const picked = await os.fileDialog({
      mode: 'open',
      exts: WINZIP_EXTS,
      start: 'docs',
      title: 'Open Archive',
    });
    if (!picked) return;
    await openFsNode(picked);
  };

  const openFromPC = async () => {
    const picked = await pickLocalFiles({ accept: WINZIP_ACCEPT, multiple: false });
    if (!picked?.file) return;
    const u8 = new Uint8Array(await picked.file.arrayBuffer());
    loadBuffer(picked.name, u8, { localHandle: picked.handle || null });
  };

  const saveToFs = async (forceSaveAs = false) => {
    if (!archive) return;
    setLight('amber');
    try {
      const built = buildArchiveBuffer(entries, {
        format: archive.format,
        level,
        archiveName: archive.name,
      });
      const blob = new Blob([built.bytes], { type: built.mime });

      if (!forceSaveAs && archive.fsNodeId && fs.get(archive.fsNodeId)) {
        fs.write(archive.fsNodeId, blob, built.mime);
        setArchive((a) => (a ? { ...a, compressedBytes: built.bytes.length, dirty: false } : a));
        setLight('green');
        setStatusMsg(`Saved ${archive.name} (${fmtSize(built.bytes.length)}) to C:\\`);
        return;
      }

      const formats = [
        { ext: 'zip', label: 'WinBox ZIP Archive (*.zip)' },
        { ext: 'tar.gz', label: 'GZIP Tar Archive (*.tar.gz)' },
        { ext: 'gz', label: 'GZIP Compressed File (*.gz)' },
      ];
      const dlg = await os.fileDialog({
        mode: 'save',
        title: 'Save Archive As',
        name: archive.name,
        start: 'docs',
        allowLocal: true,
        formats,
      });
      if (!dlg) {
        setLight('green');
        return;
      }
      if (dlg.local) {
        const res = await saveLocalFile({
          data: blob,
          name: dlg.name || archive.name,
          mime: built.mime,
          handle: archive.localHandle || null,
        });
        if (res) {
          setArchive((a) => (a ? { ...a, name: res.name, localHandle: res.handle, dirty: false } : a));
          setStatusMsg(`Saved ${res.name} to your computer (${fmtSize(built.bytes.length)})`);
        }
        setLight('green');
        return;
      }

      let savedNode;
      if (dlg.existing) {
        savedNode = fs.write(dlg.existing.id, blob, built.mime);
      } else {
        savedNode = fs.create({ name: dlg.name, parent: dlg.parent, data: blob, mime: built.mime, unique: false });
      }
      setArchive((a) =>
        a ? { ...a, name: savedNode.name, fsNodeId: savedNode.id, compressedBytes: built.bytes.length, dirty: false } : a,
      );
      pinFavorite({
        name: savedNode.name,
        fsNodeId: savedNode.id,
        pathLabel: fs.pathOf(savedNode.id),
        format: archive.format,
      });
      setLight('green');
      setStatusMsg(`Saved ${fs.pathOf(savedNode.id)} (${fmtSize(built.bytes.length)})`);
    } catch (err) {
      setLight('red');
      os.msg({ icon: 'error', title: 'Save Archive', text: err.message });
    }
  };

  const downloadArchiveToPC = async () => {
    if (!archive) return;
    setLight('amber');
    try {
      const built = buildArchiveBuffer(entries, { format: archive.format, level, archiveName: archive.name });
      const res = await saveLocalFile({
        data: built.bytes,
        name: archive.name,
        mime: built.mime,
        handle: archive.localHandle || null,
      });
      if (res) {
        setArchive((a) => (a ? { ...a, localHandle: res.handle || a.localHandle, dirty: false } : a));
        setStatusMsg(`Downloaded ${res.name} (${fmtSize(built.bytes.length)})`);
      }
      setLight('green');
    } catch (err) {
      setLight('red');
      os.msg({ icon: 'error', title: 'WinBox ZIP', text: err.message });
    }
  };

  const appendNewEntries = (incoming) => {
    if (!incoming.length) return;
    const baseArchive = archive || {
      name: 'Archive.zip',
      format: 'zip',
      formatLabel: 'WinBox ZIP Archive (.zip)',
      compressedBytes: 0,
      fsNodeId: null,
      localHandle: null,
      dirty: true,
    };
    const map = new Map(entries.map((e) => [e.path.toLowerCase(), e]));
    for (const item of incoming) {
      map.set(item.path.toLowerCase(), item);
    }
    const merged = [...map.values()];
    recompressStats(merged, baseArchive);
    setSel(new Set(incoming.map((i) => i.path)));
    setStatusMsg(`Added ${incoming.length} file(s) to ${baseArchive.name}`);
  };

  const addFromFs = async () => {
    const picked = await os.fileDialog({ mode: 'open', start: 'docs', title: 'Add File from Drive C:' });
    if (!picked) return;
    const items = await collectFsItems([picked.id]);
    appendNewEntries(items);
  };

  const addFromPC = async () => {
    const picked = await pickLocalFiles({ multiple: true });
    if (!picked?.length) return;
    const added = [];
    for (const item of picked) {
      const u8 = new Uint8Array(await item.file.arrayBuffer());
      const parts = sanitizeArchivePath(item.name) || [item.name];
      const fname = parts[parts.length - 1];
      added.push({
        path: parts.join('/'),
        name: fname,
        parts,
        folderPath: '',
        size: u8.length,
        packedSize: u8.length,
        ratio: 0,
        modified: item.file.lastModified || Date.now(),
        type: guessFileType(fname),
        data: u8,
      });
    }
    appendNewEntries(added);
  };

  const deleteSelected = async () => {
    if (!archive || !selectedEntries.length) return;
    const r = await os.msg({
      icon: 'question',
      title: 'WinBox ZIP - Delete',
      text: `Delete ${selectedEntries.length} selected file(s) from ${archive.name}?`,
      buttons: ['Yes', 'No'],
    });
    if (r !== 'Yes') return;
    const remain = entries.filter((e) => !sel.has(e.path));
    setSel(new Set());
    if (previewItem && sel.has(previewItem.path)) {
      revokePreviewUrl();
      setPreviewItem(null);
    }
    recompressStats(remain, archive);
    setStatusMsg(`Removed ${selectedEntries.length} file(s) from ${archive.name}`);
  };

  const viewEntry = (entry) => {
    const target = entry || selectedEntries[0] || sortedEntries[0];
    if (!target) return;
    revokePreviewUrl();
    setShowPreview(true);
    if (isImageFileName(target.name)) {
      const url = URL.createObjectURL(new Blob([target.data], { type: guessMime(target.name) }));
      previewUrlRef.current = url;
      setPreviewItem({ path: target.path, name: target.name, kind: 'image', url, size: target.size });
    } else if (isTextFileName(target.name)) {
      setPreviewItem({
        path: target.path,
        name: target.name,
        kind: 'text',
        text: strFromU8(target.data.subarray(0, 262144)),
        size: target.size,
      });
    } else {
      setPreviewItem({
        path: target.path,
        name: target.name,
        kind: 'hex',
        text: hexPreview(target.data),
        size: target.size,
      });
    }
    setStatusMsg(`Viewing ${target.path}`);
  };

  const openEntryInApp = async (entry, targetApp) => {
    if (!entry) return;
    const tempRoot = fs.get('temp') ? 'temp' : fs.ROOT;
    const mime = guessMime(entry.name);
    const data = isTextFileName(entry.name) ? strFromU8(entry.data) : new Blob([entry.data], { type: mime });
    const node = fs.create({ name: entry.name, parent: tempRoot, data, mime, unique: true });
    if (targetApp) os.open(targetApp, targetApp === 'acrobat' ? { fsNodeId: node.id } : { fileId: node.id });
    else os.openNode(node);
    setStatusMsg(`Opened ${entry.name} via ${fs.pathOf(node.id)}`);
  };

  const extractEntriesToFs = (targetEntries, destId, { useFolders = true, overwrite = true } = {}) => {
    if (!targetEntries.length) return 0;
    let count = 0;
    for (const e of targetEntries) {
      const folderId = useFolders && e.parts.length > 1 ? ensureFolderChain(destId, e.parts.slice(0, -1)) : destId;
      const mime = guessMime(e.name);
      const data = isTextFileName(e.name) ? strFromU8(e.data) : new Blob([e.data], { type: mime });
      const existing = fs.children(folderId).find((c) => c.type === 'file' && c.name.toLowerCase() === e.name.toLowerCase());
      if (existing) {
        if (overwrite) {
          fs.write(existing.id, data, mime);
          count++;
        }
      } else {
        fs.create({ name: e.name, parent: folderId, data, mime, unique: !overwrite });
        count++;
      }
    }
    return count;
  };

  const downloadEntriesToPC = async (targetEntries) => {
    if (!targetEntries.length) return;
    if (targetEntries.length === 1) {
      const e = targetEntries[0];
      await saveLocalFile({ data: e.data, name: e.name, mime: guessMime(e.name) });
      setStatusMsg(`Downloaded ${e.name} to your computer.`);
      return;
    }
    // Batch multi-file local download
    for (let i = 0; i < Math.min(targetEntries.length, 15); i++) {
      const e = targetEntries[i];
      await saveLocalFile({ data: e.data, name: e.name, mime: guessMime(e.name) });
    }
    if (targetEntries.length > 15) {
      os.msg({
        icon: 'info',
        title: 'WinBox ZIP Extract',
        text: `Downloaded the first 15 files individually to avoid browser popup throttling.\nTip: Extract all ${targetEntries.length} files directly to Drive C:\\ instead.`,
      });
    } else {
      setStatusMsg(`Downloaded ${targetEntries.length} files to your computer.`);
    }
  };

  const checkOutArchive = () => {
    if (!archive || !entries.length) {
      os.msg({ icon: 'info', title: 'WinBox ZIP CheckOut', text: 'Open a non-empty archive first to CheckOut its files.' });
      return;
    }
    const base = archive.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_') || 'WinZipCheckOut';
    const tempParent = fs.get('temp') ? 'temp' : fs.ROOT;
    const outFolderId = ensureFolderChain(tempParent, [base]);
    const count = extractEntriesToFs(entries, outFolderId, { useFolders: true, overwrite: true });
    setStatusMsg(`Checked out ${count} file(s) to ${fs.pathOf(outFolderId)}`);
    os.open('explorer', { folderId: outFolderId });
  };

  const onRowClick = (e, entry) => {
    e.stopPropagation();
    if (e.shiftKey && lastSelRef.current) {
      const a = sortedEntries.findIndex((x) => x.path === lastSelRef.current);
      const b = sortedEntries.findIndex((x) => x.path === entry.path);
      if (a >= 0 && b >= 0) {
        const next = new Set(sortedEntries.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.path));
        setSel(next);
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      setSel((prev) => {
        const next = new Set(prev);
        if (next.has(entry.path)) next.delete(entry.path);
        else next.add(entry.path);
        return next;
      });
    } else {
      setSel(new Set([entry.path]));
    }
    lastSelRef.current = entry.path;
  };

  const onRowContextMenu = (e, entry) => {
    e.preventDefault();
    e.stopPropagation();
    if (!sel.has(entry.path)) setSel(new Set([entry.path]));
    const activeSel = sel.has(entry.path) ? selectedEntries : [entry];
    os.showMenu(e.clientX, e.clientY, [
      { label: '&View Inside WinBox ZIP', bold: true, onClick: () => viewEntry(entry) },
      { label: '&Extract...', onClick: () => setModal({ type: 'extract' }) },
      { label: '&Download to PC', onClick: () => downloadEntriesToPC(activeSel) },
      { sep: true },
      { label: 'Open in Default App', onClick: () => openEntryInApp(entry, null) },
      isTextFileName(entry.name) && { label: 'Open in &WinBox Notes', onClick: () => openEntryInApp(entry, 'notepad') },
      isImageFileName(entry.name) && { label: 'Open in &WinBox Paint', onClick: () => openEntryInApp(entry, 'paint') },
      { sep: true },
      { label: 'De&lete from Archive', onClick: deleteSelected },
    ]);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const fsIdsRaw = e.dataTransfer.getData('text/x-win95');
    if (fsIdsRaw) {
      const ids = fsIdsRaw.split(',').filter(Boolean);
      if (ids.length === 1) {
        const node = fs.get(ids[0]);
        const ext = node?.type === 'file' ? fs.ext(node.name) : '';
        if (node && (WINZIP_EXTS.includes(ext) || /\.tar\.gz$/i.test(node.name))) {
          await openFsNode(node);
          return;
        }
      }
      const items = await collectFsItems(ids);
      appendNewEntries(items);
      return;
    }

    const droppedFiles = [...(e.dataTransfer.files || [])];
    if (!droppedFiles.length) return;
    if (droppedFiles.length === 1) {
      const f = droppedFiles[0];
      const ext = fs.ext(f.name);
      if (WINZIP_EXTS.includes(ext) || /\.tar\.gz$/i.test(f.name)) {
        const u8 = new Uint8Array(await f.arrayBuffer());
        loadBuffer(f.name, u8, {});
        return;
      }
    }
    const added = [];
    for (const f of droppedFiles) {
      const u8 = new Uint8Array(await f.arrayBuffer());
      const parts = sanitizeArchivePath(f.name) || [f.name];
      const fname = parts[parts.length - 1];
      added.push({
        path: parts.join('/'),
        name: fname,
        parts,
        folderPath: '',
        size: u8.length,
        packedSize: u8.length,
        ratio: 0,
        modified: f.lastModified || Date.now(),
        type: guessFileType(fname),
        data: u8,
      });
    }
    appendNewEntries(added);
  };

  const onKeyDown = (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 'n') {
      e.preventDefault();
      setModal({ type: 'new' });
    } else if (e.ctrlKey && k === 'o') {
      e.preventDefault();
      openFromOS();
    } else if (e.ctrlKey && k === 's') {
      e.preventDefault();
      saveToFs(false);
    } else if (e.ctrlKey && k === 'a') {
      e.preventDefault();
      setSel(new Set(sortedEntries.map((x) => x.path)));
    } else if (e.key === 'Delete' && selectedEntries.length) {
      e.preventDefault();
      deleteSelected();
    } else if (e.key === 'Enter' && selectedEntries.length) {
      e.preventDefault();
      viewEntry(selectedEntries[0]);
    }
  };

  const setArchiveFormat = (fmt) => {
    if (!archive) {
      setStatusMsg(`Default format: ${fmt.toUpperCase()}`);
      return;
    }
    const nextName =
      fmt === 'tgz'
        ? archive.name.replace(/\.(zip|gz|gzip|tar|tar\.gz|tgz)$/i, '') + '.tar.gz'
        : fmt === 'gz'
          ? archive.name.replace(/\.(zip|gz|gzip|tar|tar\.gz|tgz)$/i, '') + '.gz'
          : archive.name.replace(/\.(zip|gz|gzip|tar|tar\.gz|tgz)$/i, '') + '.zip';
    recompressStats(entries, { ...archive, format: fmt, name: nextName });
  };

  const menus = [
    {
      label: '&File',
      items: [
        { label: '&New Archive...', shortcut: 'Ctrl+N', onClick: () => setModal({ type: 'new' }) },
        { label: '&Open Archive (C:\\)...', shortcut: 'Ctrl+O', onClick: openFromOS },
        { label: 'Open from &Local PC...', onClick: openFromPC },
        { label: '&Favorites...', onClick: () => setModal({ type: 'favorites' }) },
        { sep: true },
        { label: '&Save Archive to C:\\', shortcut: 'Ctrl+S', disabled: !archive, onClick: () => saveToFs(false) },
        { label: 'Save &As on C:\\...', disabled: !archive, onClick: () => saveToFs(true) },
        { label: '&Download Archive to PC...', disabled: !archive, onClick: downloadArchiveToPC },
        { sep: true },
        {
          label: '&Close Archive',
          disabled: !archive,
          onClick: () => {
            revokePreviewUrl();
            setArchive(null);
            setEntries([]);
            setSel(new Set());
            setPreviewItem(null);
            setStatusMsg('Archive closed.');
          },
        },
        { label: 'E&xit', onClick: () => os.close(win.id) },
      ],
    },
    {
      label: '&Actions',
      items: [
        { label: '&Add Files from C:\\...', onClick: addFromFs },
        { label: 'Add Files from Local &PC...', onClick: addFromPC },
        { sep: true },
        { label: '&Extract...', disabled: !entries.length, onClick: () => setModal({ type: 'extract' }) },
        { label: '&Download Selected to PC', disabled: !selectedEntries.length, onClick: () => downloadEntriesToPC(selectedEntries) },
        { label: '&View Selected', shortcut: 'Enter', disabled: !entries.length, onClick: () => viewEntry() },
        { label: 'Check&Out to Temp & Explore', disabled: !entries.length, onClick: checkOutArchive },
        { sep: true },
        { label: 'Select &All', shortcut: 'Ctrl+A', disabled: !entries.length, onClick: () => setSel(new Set(sortedEntries.map((x) => x.path))) },
        { label: 'De&lete Selected', shortcut: 'Del', disabled: !selectedEntries.length, onClick: deleteSelected },
      ],
    },
    {
      label: '&Options',
      items: [
        {
          label: 'Archive &Format',
          sub: [
            { label: 'WinBox ZIP (.zip — Deflate)', radio: true, checked: !archive || archive.format === 'zip', onClick: () => setArchiveFormat('zip') },
            { label: 'GZIP + TAR (.tar.gz)', radio: true, checked: archive?.format === 'tgz', onClick: () => setArchiveFormat('tgz') },
            { label: 'GZIP Single File (.gz)', radio: true, checked: archive?.format === 'gz', onClick: () => setArchiveFormat('gz') },
          ],
        },
        {
          label: '&Compression Level',
          sub: [
            { label: '0 - Store (No Compression)', radio: true, checked: level === 0, onClick: () => setLevel(0) },
            { label: '1 - Super Fast', radio: true, checked: level === 1, onClick: () => setLevel(1) },
            { label: '6 - Normal (Recommended)', radio: true, checked: level === 6, onClick: () => setLevel(6) },
            { label: '9 - Maximum (Best GZIP/Deflate)', radio: true, checked: level === 9, onClick: () => setLevel(9) },
          ],
        },
        { sep: true },
        { label: 'Show &View Pane', checked: showPreview, onClick: () => setShowPreview((v) => !v) },
        { label: 'WinBox ZIP &Wizard...', onClick: () => setModal({ type: 'wizard' }) },
      ],
    },
    {
      label: '&Help',
      items: [
        {
          label: 'WinBox ZIP &Quick Help',
          onClick: () =>
            os.msg({
              icon: 'info',
              title: 'WinBox ZIP Quick Help',
              width: 420,
              text:
                'WinBox ZIP compresses and extracts .ZIP, .GZ, .TGZ, .TAR.GZ and .TAR archives directly in your browser using fflate (Deflate/GZIP).\n\n' +
                '• Drag & drop archives or files directly onto the WinBox ZIP window.\n' +
                '• Click View to inspect images, text, or binary hex without extracting.\n' +
                '• Use CheckOut to unpack an archive straight to C:\\Windows\\Temp and open it in Explorer.',
            }),
        },
        { sep: true },
        { label: '&About WinBox ZIP...', onClick: () => setModal({ type: 'about', sub: 'main' }) },
      ],
    },
  ];

  const toolbarButtons = [
    { label: 'New', img: '/assets/winzip/f.png', title: 'Create a new ZIP or GZIP archive (Ctrl+N)', onClick: () => setModal({ type: 'new' }) },
    { label: 'Open', img: '/assets/winzip/f1.png', title: 'Open an archive from Drive C: (Ctrl+O)', onClick: openFromOS },
    { label: 'Favorites', img: '/assets/winzip/f2.png', title: 'Open Favorite / C: Drive archives', onClick: () => setModal({ type: 'favorites' }) },
    { label: 'Add', img: '/assets/winzip/f3.png', title: 'Add files from Drive C: or Local PC', onClick: addFromPC },
    { label: 'Extract', img: '/assets/winzip/f4.png', title: 'Extract files to Drive C: or Local PC', disabled: !entries.length, onClick: () => setModal({ type: 'extract' }) },
    { label: 'View', img: '/assets/winzip/f6.png', title: 'Toggle quick file viewer', pressed: showPreview, onClick: () => (selectedEntries.length ? viewEntry(selectedEntries[0]) : setShowPreview((v) => !v)) },
    { label: 'CheckOut', img: '/assets/winzip/f7.png', title: 'Extract to Temp folder & open Explorer', disabled: !entries.length, onClick: checkOutArchive },
    { label: 'Wizard', img: '/assets/winzip/f8.png', title: 'Launch step-by-step WinBox ZIP Wizard', onClick: () => setModal({ type: 'wizard' }) },
  ];

  const colHead = (id, labelText, align = 'left') => (
    <th
      key={id}
      className={`wz-th ${align === 'right' ? 'num' : ''}`}
      onClick={() => toggleSort(id)}
    >
      <span>{labelText}</span>
      {sortCol === id && <span className="wz-sort-arr">{sortAsc ? ' ▲' : ' ▼'}</span>}
    </th>
  );

  return (
    <div
      className="app wz-app"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      <MenuBar menus={menus} />

      <div className="wz-toolbar">
        {toolbarButtons.map((b) => (
          <button
            key={b.label}
            type="button"
            className={`wz-tbtn ${b.pressed ? 'pressed' : ''}`}
            disabled={b.disabled}
            title={b.title}
            onClick={b.onClick}
          >
            <img src={b.img} alt="" draggable={false} />
            <span>{b.label}</span>
          </button>
        ))}

        <div className="wz-tb-right">
          {archive && (
            <>
              <button type="button" className="btn tool" onClick={() => saveToFs(false)} title="Save archive to C:\">
                Save C:\
              </button>
              <button type="button" className="btn tool" onClick={downloadArchiveToPC} title="Download archive to your computer">
                Download
              </button>
            </>
          )}
          <button type="button" className="btn tool" onClick={openFromPC} title="Open .zip / .gz / .tar.gz from your computer">
            PC Open...
          </button>
        </div>
      </div>

      <div className="wz-main">
        <div
          className="field wz-table-wrap"
          onClick={() => setSel(new Set())}
          onContextMenu={(e) => {
            if (e.target.closest('tr[data-entry]')) return;
            e.preventDefault();
            os.showMenu(e.clientX, e.clientY, [
              { label: '&Open Archive (C:\\)...', onClick: openFromOS },
              { label: 'Open from Local &PC...', onClick: openFromPC },
              { sep: true },
              { label: '&Add Files from C:\\...', onClick: addFromFs },
              { label: 'Add Files from Local &PC...', onClick: addFromPC },
              { sep: true },
              { label: 'WinBox ZIP &Wizard...', onClick: () => setModal({ type: 'wizard' }) },
            ]);
          }}
        >
          <table className="wz-table">
            <thead>
              <tr>
                {colHead('name', 'Name')}
                {colHead('type', 'Type')}
                {colHead('modified', 'Modified')}
                {colHead('size', 'Size', 'right')}
                {colHead('ratio', 'Ratio', 'right')}
                {colHead('packed', 'Packed', 'right')}
                {colHead('path', 'Path')}
              </tr>
            </thead>
            <tbody>
              {!archive && (
                <tr>
                  <td colSpan={7} className="wz-empty-cell">
                    <div className="wz-empty">
                      <img src="/assets/winzip/zz.png" alt="" width={42} height={42} />
                      <div>
                        <b>No archive is currently open.</b>
                        <div>
                          Click <b>Open</b>, <b>PC Open...</b>, <b>New</b>, or <b>Wizard</b> — or drag &amp; drop any{' '}
                          <code>.zip</code>, <code>.gz</code>, <code>.tar.gz</code>, or regular files here.
                        </div>
                      </div>
                    </div>
                  </td>
                </tr>
              )}
              {archive && sortedEntries.length === 0 && (
                <tr>
                  <td colSpan={7} className="wz-empty-cell">
                    <div className="wz-empty">
                      <div>Archive <b>{archive.name}</b> is empty. Click <b>Add</b> or drag files here to compress them.</div>
                    </div>
                  </td>
                </tr>
              )}
              {sortedEntries.map((entry) => {
                const isSel = sel.has(entry.path);
                return (
                  <tr
                    key={entry.path}
                    data-entry={entry.path}
                    className={isSel ? 'sel' : ''}
                    onClick={(e) => onRowClick(e, entry)}
                    onDoubleClick={() => viewEntry(entry)}
                    onContextMenu={(e) => onRowContextMenu(e, entry)}
                  >
                    <td className="wz-col-name">
                      <Icon name={isImageFileName(entry.name) ? 'image' : isTextFileName(entry.name) ? 'text' : 'file'} size={15} />
                      <span>{entry.name}</span>
                    </td>
                    <td>{entry.type}</td>
                    <td>{fmtDateShort(entry.modified)}</td>
                    <td className="num">{entry.size.toLocaleString()}</td>
                    <td className="num">{entry.ratio}%</td>
                    <td className="num">{entry.packedSize.toLocaleString()}</td>
                    <td>{entry.folderPath}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {showPreview && (
          <div className="wz-preview raised">
            <div className="wz-preview-head">
              <b>{previewItem ? previewItem.name : 'WinBox ZIP Quick View'}</b>
              {previewItem && (
                <div className="wz-preview-actions">
                  <button
                    type="button"
                    className="btn tool"
                    onClick={() => {
                      const found = entries.find((x) => x.path === previewItem.path);
                      if (found) openEntryInApp(found, null);
                    }}
                  >
                    Open in App
                  </button>
                  <button
                    type="button"
                    className="btn tool"
                    onClick={() => {
                      const found = entries.find((x) => x.path === previewItem.path);
                      if (found) downloadEntriesToPC([found]);
                    }}
                  >
                    Save PC
                  </button>
                  <button type="button" className="btn tool" onClick={() => setShowPreview(false)}>
                    ✕
                  </button>
                </div>
              )}
            </div>
            <div className="field wz-preview-body">
              {!previewItem && <div className="wz-preview-empty">Double-click any file or click View to inspect its contents.</div>}
              {previewItem?.kind === 'image' && <img src={previewItem.url} alt={previewItem.name} className="wz-preview-img" />}
              {previewItem?.kind === 'text' && <pre className="wz-preview-pre">{previewItem.text}</pre>}
              {previewItem?.kind === 'hex' && <pre className="wz-preview-pre wz-hex">{previewItem.text}</pre>}
            </div>
          </div>
        )}
      </div>

      <StatusBar>
        <span>
          Selected {selectedEntries.length} file{selectedEntries.length === 1 ? '' : 's'}, {selectedBytes.toLocaleString()} bytes
        </span>
        <span>
          Total {entries.length} file{entries.length === 1 ? '' : 's'}, {totalBytes.toLocaleString()} bytes
          {statusMsg ? ` — ${statusMsg}` : ''}
        </span>
        <span className="wz-sb-right">
          <span>{archive ? `${archive.format.toUpperCase()} L${level}` : `Deflate L${level}`}</span>
          <span className={`wz-light ${light}`} title="Archive engine status" />
        </span>
      </StatusBar>

      {modal?.type === 'new' && (
        <NewArchiveDialog
          level={level}
          onClose={() => setModal(null)}
          onCreate={(opts) => {
            revokePreviewUrl();
            setPreviewItem(null);
            setEntries([]);
            setSel(new Set());
            setLevel(opts.level);
            let fsNodeId = null;
            if (opts.createOnFs) {
              const built = buildArchiveBuffer([], { format: opts.format, level: opts.level, archiveName: opts.name });
              const node = fs.create({
                name: opts.name,
                parent: opts.parentId,
                data: new Blob([built.bytes], { type: built.mime }),
                mime: built.mime,
                unique: true,
              });
              fsNodeId = node.id;
              pinFavorite({ name: node.name, fsNodeId: node.id, pathLabel: fs.pathOf(node.id), format: opts.format });
            }
            setArchive({
              name: opts.name,
              format: opts.format,
              formatLabel: opts.format === 'tgz' ? 'TAR.GZ Archive' : opts.format === 'gz' ? 'GZIP File' : 'WinBox ZIP Archive (.zip)',
              compressedBytes: 0,
              fsNodeId,
              localHandle: null,
              dirty: !opts.createOnFs,
            });
            setModal(null);
            setStatusMsg(`Created ${opts.name}. Click Add or drag files here.`);
          }}
        />
      )}

      {modal?.type === 'extract' && (
        <ExtractDialog
          archive={archive}
          entries={entries}
          selectedEntries={selectedEntries}
          onClose={() => setModal(null)}
          onExtract={async ({ scope, target, destId, useFolders, overwrite }) => {
            const list = scope === 'selected' && selectedEntries.length ? selectedEntries : entries;
            if (!list.length) return;
            setModal(null);
            if (target === 'pc') {
              await downloadEntriesToPC(list);
              return;
            }
            const count = extractEntriesToFs(list, destId, { useFolders, overwrite });
            setStatusMsg(`Extracted ${count} file(s) to ${fs.pathOf(destId)}`);
            const openExp = await os.msg({
              icon: 'info',
              title: 'WinBox ZIP Extract Complete',
              text: `Extracted ${count} file(s) to:\n${fs.pathOf(destId)}\n\nOpen destination folder in Explorer?`,
              buttons: ['Yes', 'No'],
            });
            if (openExp === 'Yes') os.open('explorer', { folderId: destId });
          }}
        />
      )}

      {modal?.type === 'favorites' && (
        <FavoritesDialog
          favorites={favorites}
          onClose={() => setModal(null)}
          onOpenFs={async (fsId) => {
            setModal(null);
            const node = fs.get(fsId);
            if (node) await openFsNode(node);
          }}
          onOpenPC={async () => {
            setModal(null);
            await openFromPC();
          }}
          onRemove={(id) => {
            setFavorites((prev) => {
              const next = prev.filter((f) => f.id !== id);
              saveFavorites(next);
              return next;
            });
          }}
        />
      )}

      {modal?.type === 'wizard' && (
        <WizardDialog
          os={os}
          level={level}
          onClose={() => setModal(null)}
          onUnzip={async ({ fileNode, localFile, destMode, destId }) => {
            const u8 = localFile
              ? new Uint8Array(await localFile.arrayBuffer())
              : await nodeToUint8(fileNode);
            const name = localFile ? localFile.name : fileNode.name;
            const parsed = openArchiveBuffer(name, u8);
            setModal(null);
            loadBuffer(name, u8, { fsNodeId: fileNode?.id || null });
            if (destMode === 'pc') {
              await downloadEntriesToPC(parsed.entries);
            } else {
              const count = extractEntriesToFs(parsed.entries, destId, { useFolders: true, overwrite: true });
              setStatusMsg(`Wizard unzipped ${count} file(s) to ${fs.pathOf(destId)}`);
              os.open('explorer', { folderId: destId });
            }
          }}
          onCreateArchive={async ({ items, archName, format, destMode, destParent }) => {
            setModal(null);
            const built = buildArchiveBuffer(items, { format, level, archiveName: archName });
            const reparsed = openArchiveBuffer(archName, built.bytes);
            setEntries(reparsed.entries);
            setSel(new Set());
            if (destMode === 'pc') {
              await saveLocalFile({ data: built.bytes, name: archName, mime: built.mime });
              setArchive({
                name: archName,
                format: reparsed.format,
                formatLabel: reparsed.formatLabel,
                compressedBytes: built.bytes.length,
                fsNodeId: null,
                localHandle: null,
                dirty: false,
              });
              setStatusMsg(`Wizard compressed ${reparsed.entries.length} file(s) into ${archName}`);
            } else {
              const node = fs.create({
                name: archName,
                parent: destParent,
                data: new Blob([built.bytes], { type: built.mime }),
                mime: built.mime,
                unique: true,
              });
              setArchive({
                name: node.name,
                format: reparsed.format,
                formatLabel: reparsed.formatLabel,
                compressedBytes: built.bytes.length,
                fsNodeId: node.id,
                localHandle: null,
                dirty: false,
              });
              pinFavorite({ name: node.name, fsNodeId: node.id, pathLabel: fs.pathOf(node.id), format: reparsed.format });
              setStatusMsg(`Wizard saved ${fs.pathOf(node.id)} (${fmtSize(built.bytes.length)})`);
            }
          }}
        />
      )}

      {modal?.type === 'about' && (
        <AboutWinZipDialog
          sub={modal.sub || 'main'}
          onSub={(sub) => setModal({ type: 'about', sub })}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}

function listFoldersForSelect() {
  const out = [];
  const walk = (id, depth) => {
    const n = fs.get(id);
    if (!n || n.trashed) return;
    out.push({ id: n.id, label: `${'  '.repeat(depth)}${id === fs.ROOT ? 'C:\\' : n.name}`, path: fs.pathOf(n.id) });
    for (const c of fs.children(id)) {
      if (c.type === 'folder') walk(c.id, depth + 1);
    }
  };
  walk(fs.ROOT, 0);
  return out;
}

function NewArchiveDialog({ level, onClose, onCreate }) {
  const [name, setName] = useState('Archive.zip');
  const [format, setFormat] = useState('zip');
  const [lvl, setLvl] = useState(level);
  const [parentId, setParentId] = useState('docs');
  const [createOnFs, setCreateOnFs] = useState(true);
  const folders = useMemo(() => listFoldersForSelect(), []);

  const changeFmt = (next) => {
    setFormat(next);
    const stem = name.replace(/\.(zip|tar\.gz|tgz|gz|gzip)$/i, '') || 'Archive';
    setName(next === 'tgz' ? `${stem}.tar.gz` : next === 'gz' ? `${stem}.gz` : `${stem}.zip`);
  };

  return (
    <Dialog title="New Archive" icon="winzip" onClose={onClose} width={400}>
      <form
        className="wz-dlg-form"
        onSubmit={(e) => {
          e.preventDefault();
          const clean = name.trim() || `Archive.${format === 'tgz' ? 'tar.gz' : format}`;
          onCreate({ name: clean, format, level: lvl, parentId, createOnFs });
        }}
      >
        <div className="fd-row">
          <label style={{ width: 92 }}>Archive name:</label>
          <input className="field" style={{ flex: 1 }} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        <div className="fd-row">
          <label style={{ width: 92 }}>Format:</label>
          <select className="field" style={{ flex: 1 }} value={format} onChange={(e) => changeFmt(e.target.value)}>
            <option value="zip">WinBox ZIP Archive (*.zip — Deflate)</option>
            <option value="tgz">GZIP Tar Archive (*.tar.gz)</option>
            <option value="gz">GZIP Single File (*.gz)</option>
          </select>
        </div>
        <div className="fd-row">
          <label style={{ width: 92 }}>Compression:</label>
          <select className="field" style={{ flex: 1 }} value={lvl} onChange={(e) => setLvl(Number(e.target.value))}>
            <option value={0}>0 - Store (Fastest, no compression)</option>
            <option value={1}>1 - Super Fast</option>
            <option value={6}>6 - Normal (Default)</option>
            <option value={9}>9 - Maximum Compression</option>
          </select>
        </div>
        <label className="check" style={{ marginTop: 4 }}>
          <input type="checkbox" checked={createOnFs} onChange={(e) => setCreateOnFs(e.target.checked)} /> Create file on Drive C: immediately
        </label>
        {createOnFs && (
          <div className="fd-row">
            <label style={{ width: 92 }}>Save in:</label>
            <select className="field" style={{ flex: 1 }} value={parentId} onChange={(e) => setParentId(e.target.value)}>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.path}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="btn-row">
          <button type="submit" className="btn default">OK</button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}

function ExtractDialog({ archive, entries, selectedEntries, onClose, onExtract }) {
  const [scope, setScope] = useState(selectedEntries.length ? 'selected' : 'all');
  const [target, setTarget] = useState('fs');
  const [destId, setDestId] = useState('docs');
  const [useFolders, setUseFolders] = useState(true);
  const [overwrite, setOverwrite] = useState(true);
  const folders = useMemo(() => listFoldersForSelect(), []);

  return (
    <Dialog title={`Extract - ${archive?.name || 'Archive'}`} icon="winzip" onClose={onClose} width={430}>
      <div className="wz-dlg-form">
        <fieldset className="grp">
          <legend>Extract destination</legend>
          <label className="radio">
            <input type="radio" name="wz-t" checked={target === 'fs'} onChange={() => setTarget('fs')} /> Drive C: Folder
          </label>
          {target === 'fs' && (
            <select className="field" style={{ width: '100%', margin: '4px 0 6px' }} value={destId} onChange={(e) => setDestId(e.target.value)}>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.path}
                </option>
              ))}
            </select>
          )}
          <label className="radio">
            <input type="radio" name="wz-t" checked={target === 'pc'} onChange={() => setTarget('pc')} /> Download directly to Local PC
          </label>
        </fieldset>

        <div className="wz-extract-cols">
          <fieldset className="grp" style={{ flex: 1 }}>
            <legend>Files</legend>
            <label className="radio">
              <input type="radio" name="wz-s" checked={scope === 'all'} onChange={() => setScope('all')} /> All files ({entries.length})
            </label>
            <label className="radio">
              <input
                type="radio"
                name="wz-s"
                disabled={!selectedEntries.length}
                checked={scope === 'selected'}
                onChange={() => setScope('selected')}
              />{' '}
              Selected files ({selectedEntries.length})
            </label>
          </fieldset>

          <fieldset className="grp" style={{ flex: 1 }}>
            <legend>Options</legend>
            <label className="check">
              <input type="checkbox" checked={useFolders} onChange={(e) => setUseFolders(e.target.checked)} /> Use folder names
            </label>
            <label className="check">
              <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> Overwrite existing files
            </label>
          </fieldset>
        </div>

        <div className="btn-row">
          <button
            type="button"
            className="btn default"
            onClick={() => onExtract({ scope, target, destId, useFolders, overwrite })}
          >
            Extract
          </button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </Dialog>
  );
}

function FavoritesDialog({ favorites, onClose, onOpenFs, onOpenPC, onRemove }) {
  const fsArchives = useMemo(() => scanFsArchives(), []);
  return (
    <Dialog title="WinBox ZIP Favorites & Archives on C:\" icon="winzip" onClose={onClose} width={470}>
      <div className="wz-dlg-form">
        <div className="wz-fav-sec">
          <b>Archives Found on Drive C:\</b>
          <div className="field wz-fav-list">
            {fsArchives.length === 0 && <div className="wz-fav-empty">No .zip, .gz, .tar.gz, or .tar files on C:\ yet.</div>}
            {fsArchives.map((a) => (
              <div key={a.id} className="wz-fav-row" onDoubleClick={() => onOpenFs(a.fsNodeId)}>
                <img src="/assets/winzip/zz.png" alt="" width={16} height={16} />
                <span className="wz-fav-name">{a.pathLabel}</span>
                <span className="wz-fav-size">{fmtSize(a.size)}</span>
                <button type="button" className="btn tool" onClick={() => onOpenFs(a.fsNodeId)}>Open</button>
              </div>
            ))}
          </div>
        </div>

        <div className="wz-fav-sec">
          <b>Recent WinBox ZIP Favorites</b>
          <div className="field wz-fav-list">
            {favorites.length === 0 && <div className="wz-fav-empty">Open or create an archive to pin it here.</div>}
            {favorites.map((f) => {
              const validFs = f.fsNodeId && fs.get(f.fsNodeId) && !fs.get(f.fsNodeId).trashed;
              return (
                <div key={f.id} className="wz-fav-row">
                  <img src="/assets/winzip/f2.png" alt="" width={16} height={16} />
                  <span className="wz-fav-name">{f.pathLabel || f.name}</span>
                  {validFs ? (
                    <button type="button" className="btn tool" onClick={() => onOpenFs(f.fsNodeId)}>Open</button>
                  ) : (
                    <button type="button" className="btn tool" onClick={onOpenPC}>Browse PC...</button>
                  )}
                  <button type="button" className="btn tool" onClick={() => onRemove(f.id)} title="Remove favorite">✕</button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="btn-row">
          <button type="button" className="btn" onClick={onOpenPC}>Browse Local PC...</button>
          <button type="button" className="btn default" onClick={onClose}>Close</button>
        </div>
      </div>
    </Dialog>
  );
}

function WizardDialog({ os, onClose, onUnzip, onCreateArchive }) {
  const [step, setStep] = useState(1);
  const [activity, setActivity] = useState('unzip'); // 'unzip' | 'create'
  const [fileNode, setFileNode] = useState(null);
  const [localFile, setLocalFile] = useState(null);
  const [createItems, setCreateItems] = useState([]);
  const [archName, setArchName] = useState('WizardBundle.zip');
  const [format, setFormat] = useState('zip');
  const [destMode, setDestMode] = useState('fs');
  const [destId, setDestId] = useState('docs');
  const folders = useMemo(() => listFoldersForSelect(), []);

  const pickArchiveFs = async () => {
    const picked = await os.fileDialog({ mode: 'open', exts: WINZIP_EXTS, start: 'docs', title: 'Select Archive to Unzip' });
    if (picked) {
      setFileNode(picked);
      setLocalFile(null);
    }
  };

  const pickArchivePC = async () => {
    const picked = await pickLocalFiles({ accept: WINZIP_ACCEPT, multiple: false });
    if (picked?.file) {
      setLocalFile(picked.file);
      setFileNode(null);
    }
  };

  const addCreateFs = async () => {
    const picked = await os.fileDialog({ mode: 'open', start: 'docs', title: 'Select File to Compress' });
    if (!picked) return;
    const items = await collectFsItems([picked.id]);
    setCreateItems((prev) => [...prev, ...items]);
  };

  const addCreatePC = async () => {
    const picked = await pickLocalFiles({ multiple: true });
    if (!picked?.length) return;
    const out = [];
    for (const p of picked) {
      const u8 = new Uint8Array(await p.file.arrayBuffer());
      const parts = sanitizeArchivePath(p.name) || [p.name];
      const fname = parts[parts.length - 1];
      out.push({
        path: parts.join('/'),
        name: fname,
        parts,
        folderPath: '',
        size: u8.length,
        packedSize: u8.length,
        ratio: 0,
        modified: p.file.lastModified || Date.now(),
        type: guessFileType(fname),
        data: u8,
      });
    }
    setCreateItems((prev) => [...prev, ...out]);
  };

  const canFinish = activity === 'unzip' ? !!(fileNode || localFile) : createItems.length > 0;

  return (
    <Dialog title="WinBox ZIP Wizard" icon="winzip" onClose={onClose} width={500}>
      <div className="wz-wiz">
        <div className="wz-wiz-side sunken">
          <img src="/assets/winzip/f8.png" alt="" width={42} height={42} />
          <b>WinBox ZIP Wizard</b>
          <span>Step {step} of 2</span>
        </div>

        <div className="wz-wiz-main">
          {step === 1 ? (
            <>
              <p className="wz-wiz-title">What would you like to do?</p>
              <label className="radio wz-wiz-opt">
                <input type="radio" name="wz-act" checked={activity === 'unzip'} onChange={() => setActivity('unzip')} />
                <span>
                  <b>Unzip or extract</b> an existing .ZIP, .GZ, or .TAR.GZ archive
                </span>
              </label>
              <label className="radio wz-wiz-opt">
                <input type="radio" name="wz-act" checked={activity === 'create'} onChange={() => setActivity('create')} />
                <span>
                  <b>Create a new archive</b> (.ZIP or .TAR.GZ / .GZ) from files
                </span>
              </label>
            </>
          ) : activity === 'unzip' ? (
            <>
              <p className="wz-wiz-title">Select Archive &amp; Destination Folder</p>
              <div className="wz-wiz-box sunken">
                <div>
                  Selected archive:{' '}
                  <b>{localFile ? `PC: ${localFile.name}` : fileNode ? fs.pathOf(fileNode.id) : '(none)'}</b>
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                  <button type="button" className="btn" onClick={pickArchiveFs}>Choose on C:\...</button>
                  <button type="button" className="btn" onClick={pickArchivePC}>Choose on Local PC...</button>
                </div>
              </div>
              <div className="fd-row" style={{ marginTop: 8 }}>
                <label className="radio"><input type="radio" name="wd" checked={destMode === 'fs'} onChange={() => setDestMode('fs')} /> Unzip to C:\</label>
                <label className="radio"><input type="radio" name="wd" checked={destMode === 'pc'} onChange={() => setDestMode('pc')} /> Download to PC</label>
              </div>
              {destMode === 'fs' && (
                <select className="field" style={{ width: '100%' }} value={destId} onChange={(e) => setDestId(e.target.value)}>
                  {folders.map((f) => <option key={f.id} value={f.id}>{f.path}</option>)}
                </select>
              )}
            </>
          ) : (
            <>
              <p className="wz-wiz-title">Pick Files to Compress ({createItems.length} queued)</p>
              <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                <button type="button" className="btn" onClick={addCreateFs}>+ Add from C:\</button>
                <button type="button" className="btn" onClick={addCreatePC}>+ Add from PC</button>
                {createItems.length > 0 && <button type="button" className="btn" onClick={() => setCreateItems([])}>Clear</button>}
              </div>
              <div className="fd-row">
                <label style={{ width: 82 }}>Archive name:</label>
                <input className="field" style={{ flex: 1 }} value={archName} onChange={(e) => setArchName(e.target.value)} />
              </div>
              <div className="fd-row">
                <label style={{ width: 82 }}>Format:</label>
                <select
                  className="field"
                  style={{ flex: 1 }}
                  value={format}
                  onChange={(e) => {
                    const fmt = e.target.value;
                    setFormat(fmt);
                    const stem = archName.replace(/\.(zip|tar\.gz|tgz|gz)$/i, '') || 'WizardBundle';
                    setArchName(fmt === 'tgz' ? `${stem}.tar.gz` : fmt === 'gz' ? `${stem}.gz` : `${stem}.zip`);
                  }}
                >
                  <option value="zip">.ZIP (WinBox ZIP Deflate)</option>
                  <option value="tgz">.TAR.GZ (GZIP Tar)</option>
                  <option value="gz">.GZ (GZIP Single File)</option>
                </select>
              </div>
              <div className="fd-row">
                <label className="radio"><input type="radio" name="wd2" checked={destMode === 'fs'} onChange={() => setDestMode('fs')} /> Save to C:\</label>
                <label className="radio"><input type="radio" name="wd2" checked={destMode === 'pc'} onChange={() => setDestMode('pc')} /> Download to PC</label>
              </div>
              {destMode === 'fs' && (
                <select className="field" style={{ width: '100%' }} value={destId} onChange={(e) => setDestId(e.target.value)}>
                  {folders.map((f) => <option key={f.id} value={f.id}>{f.path}</option>)}
                </select>
              )}
            </>
          )}
        </div>
      </div>

      <div className="btn-row" style={{ marginTop: 10 }}>
        {step === 2 && (
          <button type="button" className="btn" onClick={() => setStep(1)}>
            &lt; Back
          </button>
        )}
        {step === 1 ? (
          <button type="button" className="btn default" onClick={() => setStep(2)}>
            Next &gt;
          </button>
        ) : (
          <button
            type="button"
            className="btn default"
            disabled={!canFinish}
            onClick={() =>
              activity === 'unzip'
                ? onUnzip({ fileNode, localFile, destMode, destId })
                : onCreateArchive({ items: createItems, archName, format, destMode, destParent: destId })
            }
          >
            {activity === 'unzip' ? 'Unzip Now!' : 'Create Archive!'}
          </button>
        )}
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  );
}

function AboutWinZipDialog({ sub, onSub, onClose }) {
  const details = {
    ordering: 'Registered Edition for WinBox 95 Desktop.\nNo purchase required — built for offline browser use.',
    license: 'All compression runs 100% locally in your browser using fflate (MIT License). Your files never leave your machine.',
    ack: 'WinBox ZIP Retro Nostalgia.\nGZIP / ZLIB / ZIP Deflate powered by fflate.',
    sysinfo: `Platform: ${navigator.platform || 'Web'}\nStorage: IndexedDB (Drive C:\\)\nSupported: .ZIP, .GZ, .GZIP, .TGZ, .TAR.GZ, .TAR`,
    faqs: 'Q: Can I open both .ZIP and .GZ/.TAR.GZ?\nA: Yes! Drag & drop any archive or click Open / PC Open.',
  };

  return (
    <Dialog title="About WinBox ZIP" onClose={onClose} width={452}>
      <div className="wz-about">
        <div className="wz-about-left">
          <div className="wz-about-banner sunken">
            <img src="/assets/winzip/winz.png" alt="WinBox ZIP" width={304} height={96} />
          </div>
          <div className="wz-about-ver">
            <div>WinBox ZIP</div>
            <div>WinBox ZIP Retro Nostalgia</div>
          </div>
          <div className="wz-about-box sunken">
            {sub === 'main' ? (
              <>
                <div>This is a registered browser edition of WinBox ZIP.</div>
                <div>Supports fast in-memory ZIP, GZIP (.gz), and TAR.GZ</div>
                <div>compression &amp; extraction directly on Drive C:\ and PC.</div>
              </>
            ) : (
              <div style={{ whiteSpace: 'pre-line' }}>{details[sub]}</div>
            )}
          </div>
          <div className="wz-about-foot">
            <div>Engine: fflate GZIP / Deflate (Level 0–9)</div>
            <div>Drive C:\ IndexedDB &amp; Local PC File Support</div>
          </div>
        </div>

        <div className="wz-about-btns">
          <button type="button" className="btn default" onClick={onClose}>OK</button>
          <button type="button" className="btn" onClick={() => onSub(sub === 'ordering' ? 'main' : 'ordering')}>Ordering Info</button>
          <button type="button" className="btn" onClick={() => onSub(sub === 'license' ? 'main' : 'license')}>License</button>
          <button type="button" className="btn" onClick={() => onSub(sub === 'ack' ? 'main' : 'ack')}>Acknowledgments</button>
          <button type="button" className="btn" onClick={() => onSub(sub === 'sysinfo' ? 'main' : 'sysinfo')}>System Info</button>
          <button type="button" className="btn wz-faq-btn" onClick={() => onSub(sub === 'faqs' ? 'main' : 'faqs')}>FAQs</button>
        </div>
      </div>
    </Dialog>
  );
}
