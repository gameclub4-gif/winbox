import {
  zipSync,
  unzipSync,
  gzipSync,
  gunzipSync,
  zlibSync,
  unzlibSync,
  strToU8,
  strFromU8,
} from 'fflate';

export const MAX_ARCHIVE_BYTES = 96 * 1024 * 1024;
export const WINZIP_ACCEPT = '.zip,.gz,.gzip,.tgz,.tar.gz,.tar,.jsdos,.zz';
export const WINZIP_EXTS = ['zip', 'gz', 'gzip', 'tgz', 'tar', 'jsdos', 'zz'];

export function sanitizeArchivePath(raw) {
  const parts = String(raw || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.');
  if (!parts.length) return null;
  if (parts[0] === '__MACOSX' || parts.some((p) => p === '..' || p.includes('\0'))) return null;
  return parts.map((p) => p.replace(/[\\/:*?"<>|]/g, '_').slice(0, 140));
}

export function isTextFileName(name) {
  return /\.(txt|md|log|ini|bat|cmd|cfg|conf|json|js|jsx|ts|tsx|css|scss|html?|xhtml|svg|rtf|xml|csv|inf|sys|asm|c|cpp|h|bas|nfo|diz|yml|yaml|sql)$/i.test(name || '');
}

export function isImageFileName(name) {
  return /\.(png|jpe?g|gif|bmp|webp|ico|svg)$/i.test(name || '');
}

export function guessFileType(name, isDir = false) {
  if (isDir) return 'File Folder';
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (!ext || ext === name.toLowerCase()) return 'File';
  const map = {
    txt: 'Text Document',
    md: 'Markdown Document',
    rtf: 'Rich Text Format',
    doc: 'Word Document',
    docx: 'Word Document',
    odt: 'OpenDocument Text',
    pdf: 'WinBox Reader Document',
    html: 'HTML Document',
    htm: 'HTML Document',
    png: 'PNG Image',
    jpg: 'JPEG Image',
    jpeg: 'JPEG Image',
    gif: 'GIF Image',
    bmp: 'Bitmap Image',
    exe: 'Application',
    dll: 'Application Extension',
    bat: 'MS-DOS Batch File',
    zip: 'WinBox ZIP File',
    gz: 'GZIP Archive',
    tgz: 'GZIP Tar Archive',
    tar: 'TAR Archive',
    json: 'JSON File',
    js: 'JavaScript File',
    wav: 'Wave Sound',
    mp3: 'MP3 Audio',
  };
  return map[ext] || `${ext.toUpperCase()} File`;
}

function dosDateTimeToTimestamp(dosDate, dosTime) {
  if (!dosDate && !dosTime) return null;
  const year = ((dosDate >> 9) & 0x7f) + 1980;
  const month = Math.max(0, ((dosDate >> 5) & 0x0f) - 1);
  const day = Math.max(1, dosDate & 0x1f);
  const hours = (dosTime >> 11) & 0x1f;
  const minutes = (dosTime >> 5) & 0x3f;
  const seconds = (dosTime & 0x1f) * 2;
  return new Date(year, month, day, hours, minutes, seconds).getTime();
}

/**
 * Reads ZIP Central Directory headers to recover exact packed sizes, CRC32,
 * compression method, and DOS timestamps for every entry.
 */
function parseZipCentralDirectory(u8) {
  const meta = new Map();
  if (!u8 || u8.length < 22) return meta;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

  // Locate End of Central Directory (EOCD: 0x06054b50)
  const minOff = Math.max(0, u8.length - 65558);
  let eocd = -1;
  for (let i = u8.length - 22; i >= minOff; i--) {
    if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return meta;

  const cdCount = dv.getUint16(eocd + 10, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  let pos = cdOffset;
  const dec = new TextDecoder('utf-8', { fatal: false });

  for (let idx = 0; idx < cdCount && pos + 46 <= u8.length; idx++) {
    if (dv.getUint32(pos, true) !== 0x02014b50) break;
    const flags = dv.getUint16(pos + 8, true);
    const method = dv.getUint16(pos + 10, true);
    const dosTime = dv.getUint16(pos + 12, true);
    const dosDate = dv.getUint16(pos + 14, true);
    const crc = dv.getUint32(pos + 16, true) >>> 0;
    const compSize = dv.getUint32(pos + 20, true);
    const uncompSize = dv.getUint32(pos + 24, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commentLen = dv.getUint16(pos + 32, true);

    const nameBytes = u8.subarray(pos + 46, pos + 46 + nameLen);
    const rawName = dec.decode(nameBytes);
    const clean = sanitizeArchivePath(rawName);
    if (clean) {
      meta.set(clean.join('/'), {
        packedSize: compSize,
        size: uncompSize,
        method,
        crc,
        encrypted: (flags & 1) !== 0,
        modified: dosDateTimeToTimestamp(dosDate, dosTime),
      });
    }
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return meta;
}

function parseGzipHeader(u8, archiveName) {
  let mtime = null;
  let origName = '';
  if (u8.length >= 10 && u8[0] === 0x1f && u8[1] === 0x8b) {
    const flg = u8[3];
    const ts = u8[4] | (u8[5] << 8) | (u8[6] << 16) | (u8[7] << 24);
    if (ts > 0) mtime = (ts >>> 0) * 1000;
    let p = 10;
    if (flg & 4) { // FEXTRA
      const xlen = u8[p] | (u8[p + 1] << 8);
      p += 2 + xlen;
    }
    if (flg & 8) { // FNAME
      const start = p;
      while (p < u8.length && u8[p] !== 0) p++;
      try {
        origName = new TextDecoder().decode(u8.subarray(start, p));
      } catch {
        origName = '';
      }
    }
  }
  if (!origName) {
    origName = archiveName.replace(/\.(gz|gzip)$/i, '') || 'extracted.bin';
    if (origName === archiveName) origName = `${archiveName}.out`;
  }
  return { mtime, origName };
}

function isTarBuffer(u8) {
  if (!u8 || u8.length < 512) return false;
  const magic = String.fromCharCode(...u8.subarray(257, 262));
  return magic === 'ustar';
}

function parseTarBuffer(u8) {
  const entries = [];
  const dec = new TextDecoder('utf-8', { fatal: false });
  let off = 0;

  while (off + 512 <= u8.length) {
    const hdr = u8.subarray(off, off + 512);
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (hdr[i] !== 0) { allZero = false; break; }
    }
    if (allZero) break;

    const readStr = (start, len) => {
      let end = start;
      while (end < start + len && hdr[end] !== 0) end++;
      return dec.decode(hdr.subarray(start, end)).trim();
    };

    const namePart = readStr(0, 100);
    const prefixPart = readStr(345, 155);
    const fullRaw = prefixPart ? `${prefixPart}/${namePart}` : namePart;
    const sizeOct = readStr(124, 12).replace(/[^0-7]/g, '');
    const size = sizeOct ? parseInt(sizeOct, 8) : 0;
    const mtimeOct = readStr(136, 12).replace(/[^0-7]/g, '');
    const mtimeSec = mtimeOct ? parseInt(mtimeOct, 8) : 0;
    const typeFlag = hdr[156];
    const isDir = typeFlag === 53 || fullRaw.endsWith('/'); // '5' = directory

    off += 512;
    const data = isDir ? new Uint8Array(0) : u8.slice(off, Math.min(u8.length, off + size));
    off += Math.ceil(size / 512) * 512;

    if (typeFlag === 120 || typeFlag === 103) continue; // skip PAX extended header
    const parts = sanitizeArchivePath(fullRaw);
    if (!parts || isDir) continue;

    entries.push({
      path: parts.join('/'),
      name: parts[parts.length - 1],
      parts,
      folderPath: parts.slice(0, -1).join('/'),
      size: data.length,
      packedSize: data.length,
      ratio: 0,
      modified: mtimeSec > 0 ? mtimeSec * 1000 : null,
      type: guessFileType(parts[parts.length - 1]),
      data,
    });
  }
  return entries;
}

function buildTarBuffer(entries) {
  const enc = new TextEncoder();
  const blocks = [];

  for (const entry of entries) {
    if (!entry || entry.isDir) continue;
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || 0);
    let cleanPath = (entry.path || entry.name || 'file.bin').replace(/^\/+/, '');
    let prefix = '';
    if (cleanPath.length > 99) {
      const idx = cleanPath.lastIndexOf('/');
      if (idx > 0 && idx <= 154 && cleanPath.length - idx - 1 <= 99) {
        prefix = cleanPath.slice(0, idx);
        cleanPath = cleanPath.slice(idx + 1);
      } else {
        cleanPath = cleanPath.slice(-99);
      }
    }

    const hdr = new Uint8Array(512);
    const writeField = (str, start, maxLen) => {
      const b = enc.encode(str);
      hdr.set(b.subarray(0, maxLen), start);
    };
    const writeOctal = (num, start, len) => {
      const oct = Math.max(0, Math.floor(num)).toString(8).padStart(len - 1, '0');
      writeField(oct, start, len - 1);
      hdr[start + len - 1] = 0;
    };

    writeField(cleanPath, 0, 100);
    writeField('0000644\0', 100, 8);
    writeField('0000000\0', 108, 8);
    writeField('0000000\0', 116, 8);
    writeOctal(data.length, 124, 12);
    writeOctal(Math.floor((entry.modified || Date.now()) / 1000), 136, 12);
    for (let i = 148; i < 156; i++) hdr[i] = 32; // spaces for checksum
    hdr[156] = 48; // '0' regular file
    writeField('ustar', 257, 6);
    writeField('00', 263, 2);
    if (prefix) writeField(prefix, 345, 155);

    let sum = 0;
    for (let i = 0; i < 512; i++) sum += hdr[i];
    const sumOct = sum.toString(8).padStart(6, '0');
    writeField(sumOct, 148, 6);
    hdr[154] = 0;
    hdr[155] = 32;

    blocks.push(hdr);
    if (data.length > 0) {
      blocks.push(data);
      const rem = data.length % 512;
      if (rem !== 0) blocks.push(new Uint8Array(512 - rem));
    }
  }

  // Two 512-byte zero blocks mark TAR EOF
  blocks.push(new Uint8Array(1024));
  const totalLen = blocks.reduce((acc, b) => acc + b.length, 0);
  const out = new Uint8Array(totalLen);
  let p = 0;
  for (const b of blocks) {
    out.set(b, p);
    p += b.length;
  }
  return out;
}

function calcRatio(orig, packed) {
  if (!orig || orig <= 0) return 0;
  return Math.max(0, Math.min(99, Math.round((1 - packed / orig) * 100)));
}

/**
 * Open any supported archive buffer (.zip, .gz/.gzip, .tgz/.tar.gz, .tar, .zz).
 */
export function openArchiveBuffer(name, u8) {
  if (!u8 || !u8.length) throw new Error('Archive is empty.');
  if (u8.length > MAX_ARCHIVE_BYTES) throw new Error('Archive exceeds 96 MB browser memory limit.');

  const lower = (name || '').toLowerCase();
  const isZipSig = u8.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4b;
  const isGzSig = u8.length >= 2 && u8[0] === 0x1f && u8[1] === 0x8b;

  // 1. GZIP (.gz / .tgz / .tar.gz)
  if (isGzSig || lower.endsWith('.gz') || lower.endsWith('.gzip') || lower.endsWith('.tgz')) {
    const hdr = parseGzipHeader(u8, name);
    const inflated = gunzipSync(u8);

    if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz') || isTarBuffer(inflated)) {
      const tarEntries = parseTarBuffer(inflated);
      const totalRaw = tarEntries.reduce((s, e) => s + e.size, 0) || 1;
      for (const e of tarEntries) {
        const estPacked = Math.round((e.size / totalRaw) * u8.length);
        e.packedSize = estPacked;
        e.ratio = calcRatio(e.size, estPacked);
      }
      return {
        format: 'tgz',
        formatLabel: 'TAR.GZ (GZIP Archive)',
        compressedBytes: u8.length,
        entries: tarEntries,
      };
    }

    const parts = sanitizeArchivePath(hdr.origName) || ['extracted.bin'];
    const fname = parts[parts.length - 1];
    return {
      format: 'gz',
      formatLabel: 'GZIP Compressed File',
      compressedBytes: u8.length,
      entries: [
        {
          path: parts.join('/'),
          name: fname,
          parts,
          folderPath: parts.slice(0, -1).join('/'),
          size: inflated.length,
          packedSize: u8.length,
          ratio: calcRatio(inflated.length, u8.length),
          modified: hdr.mtime,
          type: guessFileType(fname),
          data: inflated,
        },
      ],
    };
  }

  // 2. Raw TAR
  if (lower.endsWith('.tar') || isTarBuffer(u8)) {
    const entries = parseTarBuffer(u8);
    return {
      format: 'tar',
      formatLabel: 'TAR Archive',
      compressedBytes: u8.length,
      entries,
    };
  }

  // 3. ZLIB (.zz)
  if (lower.endsWith('.zz')) {
    const inflated = unzlibSync(u8);
    const fname = name.replace(/\.zz$/i, '') || 'extracted.bin';
    const parts = sanitizeArchivePath(fname) || ['extracted.bin'];
    return {
      format: 'gz',
      formatLabel: 'ZLIB Stream',
      compressedBytes: u8.length,
      entries: [
        {
          path: parts.join('/'),
          name: parts[parts.length - 1],
          parts,
          folderPath: '',
          size: inflated.length,
          packedSize: u8.length,
          ratio: calcRatio(inflated.length, u8.length),
          modified: null,
          type: guessFileType(fname),
          data: inflated,
        },
      ],
    };
  }

  // 4. ZIP (.zip / .jsdos)
  if (isZipSig || lower.endsWith('.zip') || lower.endsWith('.jsdos')) {
    const cdMeta = parseZipCentralDirectory(u8);
    const raw = unzipSync(u8);
    const entries = [];
    for (const [rawPath, bytes] of Object.entries(raw)) {
      if (rawPath.endsWith('/')) continue;
      const parts = sanitizeArchivePath(rawPath);
      if (!parts) continue;
      const cleanPath = parts.join('/');
      const m = cdMeta.get(cleanPath);
      const packedSize = m ? m.packedSize : bytes.length;
      entries.push({
        path: cleanPath,
        name: parts[parts.length - 1],
        parts,
        folderPath: parts.slice(0, -1).join('/'),
        size: bytes.length,
        packedSize,
        ratio: calcRatio(bytes.length, packedSize),
        modified: m?.modified || null,
        type: guessFileType(parts[parts.length - 1]),
        data: bytes,
      });
    }
    entries.sort((a, b) => a.path.localeCompare(b.path));
    return {
      format: 'zip',
      formatLabel: lower.endsWith('.jsdos') ? 'js-dos ZIP Bundle' : 'WinBox ZIP Archive (.zip)',
      compressedBytes: u8.length,
      entries,
    };
  }

  throw new Error(`Unsupported or unrecognized archive format "${name}". Supported: .zip, .gz, .tgz, .tar.gz, .tar`);
}

/**
 * Compress entries into .zip, .gz, or .tgz using fflate (gzip / deflate).
 */
export function buildArchiveBuffer(entries, { format = 'zip', level = 6, archiveName = 'Archive.zip' } = {}) {
  const valid = (entries || []).filter((e) => e && !e.isDir);
  const lvl = Math.max(0, Math.min(9, Number(level) || 0));

  if (format === 'gz') {
    let payload;
    let filenameMeta = archiveName.replace(/\.(gz|gzip)$/i, '') || 'file.bin';
    if (valid.length === 1) {
      payload = valid[0].data instanceof Uint8Array ? valid[0].data : new Uint8Array(valid[0].data || 0);
      filenameMeta = valid[0].name;
    } else if (valid.length > 1) {
      // Multiple files packed into .gz automatically wrap in TAR (standard .tar.gz)
      payload = buildTarBuffer(valid);
      format = 'tgz';
    } else {
      payload = strToU8('');
    }
    const gzBytes = gzipSync(payload, {
      level: lvl === 0 ? 1 : lvl,
      filename: format === 'gz' ? filenameMeta : undefined,
      mtime: Math.floor(Date.now() / 1000),
    });
    return {
      bytes: gzBytes,
      mime: 'application/gzip',
      ext: format === 'tgz' ? 'tar.gz' : 'gz',
      effectiveFormat: format,
    };
  }

  if (format === 'tgz') {
    const tarBytes = buildTarBuffer(valid);
    const gzBytes = gzipSync(tarBytes, {
      level: lvl === 0 ? 1 : lvl,
      mtime: Math.floor(Date.now() / 1000),
    });
    return {
      bytes: gzBytes,
      mime: 'application/gzip',
      ext: 'tar.gz',
      effectiveFormat: 'tgz',
    };
  }

  if (format === 'zz') {
    const payload = valid[0]?.data instanceof Uint8Array ? valid[0].data : new Uint8Array(valid[0]?.data || 0);
    return {
      bytes: zlibSync(payload, { level: lvl === 0 ? 1 : lvl }),
      mime: 'application/octet-stream',
      ext: 'zz',
      effectiveFormat: 'zz',
    };
  }

  // Standard WinZip (.zip)
  const fileMap = Object.create(null);
  for (const e of valid) {
    const safeKey = (e.path || e.name).replace(/^\/+/, '');
    if (!safeKey) continue;
    fileMap[safeKey] = [
      e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data || 0),
      { mtime: e.modified ? new Date(e.modified) : new Date() },
    ];
  }
  const zipped = zipSync(fileMap, { level: lvl });
  return {
    bytes: zipped,
    mime: 'application/zip',
    ext: 'zip',
    effectiveFormat: 'zip',
  };
}

export { strToU8, strFromU8 };
