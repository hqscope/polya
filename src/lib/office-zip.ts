// Reads single parts out of a Word or PowerPoint file, which is a ZIP. The file
// may come from anyone: sizes are counted while unpacking rather than believed,
// and only the parts asked for are ever unpacked.

/** A problem with the file itself, in words the student can act on. */
export class OfficeFileError extends Error {}

const DAMAGED = "This file couldn't be opened. It may be damaged. Try saving a new copy in Word or PowerPoint and adding that.";
const TOO_LARGE = "This file is too large to read here. Split it, or save it as a PDF and add that.";
const LOCKED = "This file has a password. Remove the password in Word or PowerPoint, then add it again.";
const NO_UNZIP = "Your browser can't open this kind of file. Update your browser, or save the file as a PDF and add that.";
export const OLD_FORMAT = "This file uses an older Word or PowerPoint format. Save it as .docx, .pptx or PDF, then add that.";

export const damaged = () => new OfficeFileError(DAMAGED);
export const tooLarge = () => new OfficeFileError(TOO_LARGE);

const MAX_ENTRIES = 10_000;
const MAX_LIST_BYTES = 4 * 1024 * 1024;
const MAX_PART_BYTES = 24 * 1024 * 1024;
const MAX_TOTAL_BYTES = 96 * 1024 * 1024;
const MAX_MS = 45_000;
const SLICE_MS = 24;

/** Gives the page a turn every few milliseconds and stops work that runs too long. */
export function workClock() {
  let turn = performance.now();
  const end = turn + MAX_MS;
  return async function pause() {
    const now = performance.now();
    if (now > end) throw tooLarge();
    if (now - turn < SLICE_MS) return;
    // Not a timer: those slow to one a second once the tab is in the background.
    await new Promise<void>((resolve) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        resolve();
      };
      port2.postMessage(null);
    });
    turn = performance.now();
  };
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});

interface Entry {
  method: number;
  crc: number;
  packed: number;
  size: number;
  offset: number;
}

async function view(file: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await file.slice(start, end).arrayBuffer());
}

// Before .docx, Office files were OLE containers. A password wraps a new file
// in the same container, as a stream called EncryptedPackage.
async function oleProblem(file: Blob): Promise<OfficeFileError> {
  const head = await view(file, 0, 512);
  if (head.byteLength < 512) return damaged();
  const directory = (head.getUint32(48, true) + 1) * 2 ** Math.min(head.getUint16(30, true), 12);
  const names = new TextDecoder("utf-16le").decode(await file.slice(directory, directory + 65_536).arrayBuffer());
  return new OfficeFileError(names.includes("EncryptedPackage") ? LOCKED : OLD_FORMAT);
}

export async function openZip(file: Blob, pause: () => Promise<void>) {
  const head = await view(file, 0, 4);
  if (head.byteLength === 4 && head.getUint32(0) === 0xd0cf11e0) throw await oleProblem(file);

  const tail = await view(file, Math.max(0, file.size - 65_557), file.size);
  let at = tail.byteLength - 22;
  while (at >= 0 && tail.getUint32(at, true) !== 0x06054b50) at--;
  if (at < 0) throw damaged();
  const count = tail.getUint16(at + 10, true);
  const listSize = tail.getUint32(at + 12, true);
  const listStart = tail.getUint32(at + 16, true);
  if (listStart + listSize > file.size) throw damaged();
  if (count > MAX_ENTRIES || listSize > MAX_LIST_BYTES) throw tooLarge();

  const list = await view(file, listStart, listStart + listSize);
  const entries = new Map<string, Entry>();
  let pos = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > list.byteLength || list.getUint32(pos, true) !== 0x02014b50) throw damaged();
    if (list.getUint16(pos + 8, true) & 1) throw new OfficeFileError(LOCKED);
    const nameLength = list.getUint16(pos + 28, true);
    if (pos + 46 + nameLength > list.byteLength) throw damaged();
    const name = new TextDecoder().decode(new Uint8Array(list.buffer, pos + 46, nameLength));
    entries.set(name.replaceAll("\\", "/").toLowerCase(), {
      method: list.getUint16(pos + 10, true),
      crc: list.getUint32(pos + 16, true),
      packed: list.getUint32(pos + 20, true),
      size: list.getUint32(pos + 24, true),
      offset: list.getUint32(pos + 42, true),
    });
    pos += 46 + nameLength + list.getUint16(pos + 30, true) + list.getUint16(pos + 32, true);
  }

  let total = 0;

  /** One part's bytes, or null when the file has no such part. */
  return async function readPart(name: string): Promise<Uint8Array | null> {
    const entry = entries.get(name.toLowerCase());
    if (!entry) return null;
    if (entry.size > MAX_PART_BYTES || total + entry.size > MAX_TOTAL_BYTES) throw tooLarge();
    const local = await view(file, entry.offset, entry.offset + 30);
    if (local.byteLength < 30 || local.getUint32(0, true) !== 0x04034b50) throw damaged();
    const start = entry.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
    if (start + entry.packed > file.size || (entry.method !== 0 && entry.method !== 8)) throw damaged();
    if (typeof DecompressionStream === "undefined") throw new OfficeFileError(NO_UNZIP);

    const packed = file.slice(start, start + entry.packed).stream();
    const reader = (entry.method ? packed.pipeThrough(new DecompressionStream("deflate-raw")) : packed).getReader();
    const bytes = new Uint8Array(entry.size);
    let length = 0;
    let crc = ~0;
    try {
      for (;;) {
        const { done, value } = await reader.read().catch(() => { throw damaged(); });
        if (done) break;
        if (length + value.length > entry.size) throw damaged();
        bytes.set(value, length);
        length += value.length;
        for (const byte of value) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
        await pause();
      }
    } finally {
      reader.cancel().catch(() => {});
    }
    if (length !== entry.size || ~crc >>> 0 !== entry.crc) throw damaged();
    total += length;
    return bytes;
  };
}
