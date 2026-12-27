// Zero-dependency pure-TypeScript ZIP archive builder using standard Web CompressionStream ('deflate-raw')
// with STORE fallback. Works identically in Deno Edge Functions, Node 24, and modern browsers.

export interface ZipEntryInput {
  filename: string;
  content: string | Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function deflateRaw(data: Uint8Array): Promise<{ compressed: Uint8Array; method: number }> {
  if (typeof CompressionStream === 'undefined' || data.length < 64) {
    return { compressed: data, method: 0 }; // STORE
  }
  try {
    // Pipe through CompressionStream so readable and writable drain concurrently
    // (awaiting writer.write() before reading deadlocks in Deno Edge Runtime on >16 KB buffers).
    const cs = new CompressionStream('deflate-raw');
    const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(cs);
    const out = new Uint8Array(await new Response(stream).arrayBuffer());
    if (out.length === 0 || out.length >= data.length) return { compressed: data, method: 0 };
    return { compressed: out, method: 8 }; // DEFLATE
  } catch {
    return { compressed: data, method: 0 };
  }
}

const MAX_UINT16 = 0xffff;
const MAX_UINT32 = 0xffffffff;
const DRIVE_PREFIX_RE = /^[A-Za-z]:/;
const FILENAME_CONTROL_RE = /[\x00-\x1f]/;

function validateEntryFilename(filename: string, seen: Set<string>): void {
  if (!filename || typeof filename !== 'string') {
    throw new RangeError('ZIP entry filename must be a non-empty string');
  }
  if (
    filename.startsWith('/') ||
    DRIVE_PREFIX_RE.test(filename) ||
    filename.includes('\\') ||
    FILENAME_CONTROL_RE.test(filename)
  ) {
    throw new RangeError(`Unsafe ZIP entry filename "${filename}"`);
  }
  if (filename.split('/').some((seg) => seg === '' || seg === '..' || seg === '.')) {
    throw new RangeError(`Invalid relative path in ZIP entry filename "${filename}"`);
  }
  const normalized = filename.toLowerCase();
  if (seen.has(normalized)) {
    throw new RangeError(`Duplicate ZIP entry filename "${filename}"`);
  }
  seen.add(normalized);
}

export async function buildZip(entries: readonly ZipEntryInput[]): Promise<Uint8Array> {
  if (entries.length > MAX_UINT16) {
    throw new RangeError(`ZIP32 supports at most ${MAX_UINT16} entries (got ${entries.length})`);
  }
  const encoder = new TextEncoder();
  const seenNames = new Set<string>();
  const prepared: Array<{ nameBytes: Uint8Array; rawBytes: Uint8Array }> = [];

  // Validate filenames and byte bounds synchronously in entry order so RangeError precedence is deterministic.
  for (const entry of entries) {
    validateEntryFilename(entry.filename, seenNames);
    const nameBytes = encoder.encode(entry.filename);
    if (nameBytes.length > MAX_UINT16) {
      throw new RangeError(`ZIP entry filename exceeds ${MAX_UINT16} bytes`);
    }
    const rawBytes = typeof entry.content === 'string' ? encoder.encode(entry.content) : entry.content;
    if (rawBytes.length > MAX_UINT32) {
      throw new RangeError(`ZIP32 entry "${entry.filename}" exceeds 4 GiB`);
    }
    prepared.push({ nameBytes, rawBytes });
  }

  const deflated = await Promise.all(
    prepared.map(async ({ nameBytes, rawBytes }) => {
      const crc = crc32(rawBytes);
      const { compressed, method } = await deflateRaw(rawBytes);
      return { nameBytes, rawBytes, crc, compressed, method };
    }),
  );

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const { nameBytes, rawBytes, crc, compressed, method } of deflated) {
    if (offset > MAX_UINT32 || compressed.length > MAX_UINT32) {
      throw new RangeError('ZIP32 archive offset/size limit exceeded');
    }

    // Local file header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true);         // version needed
    lv.setUint16(6, 0x0800, true);     // UTF-8 filename flag
    lv.setUint16(8, method, true);     // compression method
    lv.setUint16(10, 0, true);         // mod time
    lv.setUint16(12, 0x5421, true);    // mod date (fixed deterministic DOS date)
    lv.setUint32(14, crc, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, rawBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, compressed);

    // Central directory header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // signature
    cv.setUint16(4, 20, true);         // version made by
    cv.setUint16(6, 20, true);         // version needed
    cv.setUint16(8, 0x0800, true);     // UTF-8 flag
    cv.setUint16(10, method, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, rawBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);    // relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + compressed.length;
  }

  let centralSize = 0;
  for (const c of centralParts) centralSize += c.length;
  if (offset > MAX_UINT32 || centralSize > MAX_UINT32) {
    throw new RangeError('ZIP32 archive central directory offset/size limit exceeded');
  }
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const result = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    result.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    result.set(part, pos);
    pos += part.length;
  }
  result.set(eocd, pos);
  return result;
}
