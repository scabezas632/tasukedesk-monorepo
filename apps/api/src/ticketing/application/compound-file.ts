const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/** The sector numbers from here on are marks (the end of a chain, a free sector), never a sector. */
const FIRST_MARK = 0xfffffffa;
const END_OF_CHAIN = 0xfffffffe;
const HEADER_DIFAT_ENTRIES = 109;
const ENTRY_BYTES = 128;
/** A stream smaller than this is kept in the mini stream, in sectors of 64 bytes. */
const MINI_STREAM_CUTOFF = 4096;
const MINI_SECTOR_BYTES = 64;
const STORAGE = 1;
const STREAM = 2;

/** A compound file ([MS-CFB]): the container of the Office formats of before 2007, of an installer (msi) and of a Microsoft Project file. */
export const isCompoundFile = (bytes: Uint8Array): boolean => SIGNATURE.every((byte, i) => bytes[i] === byte);

/** A stream read in place: it may be as large as the file, so it is copied only by who needs all of it at once. */
export interface CompoundStream {
  readonly size: number;
  /** The byte at a position; 0 past the end. */
  byteAt(at: number): number;
  copy(): Uint8Array;
}

export interface CompoundEntry {
  readonly name: string;
  readonly isStream: boolean;
  /** Whether it is directly at the root, not inside a storage. */
  readonly atRoot: boolean;
  /** The bytes of a stream; `undefined` for a storage, or when they cannot be read whole. Each one can be opened once: see `readCompoundFile`. */
  open(): CompoundStream | undefined;
}

export interface CompoundFile {
  readonly entries: readonly CompoundEntry[];
  /** Whether the directory was read to its end and the file is laid out as the format says. Without it, an entry may be missing from the list. */
  readonly complete: boolean;
}

const UNREADABLE: CompoundFile = { entries: [], complete: false };

/**
 * The entries of a compound file, from its directory, those inside a storage included: what tells the kind of file it is and what it carries. None for one this
 * cannot read. The bytes are a stranger's: nothing is read outside them, a sector or an entry visited twice ends the walk, and a sector belongs to one stream
 * only (one that claims the sectors of another cannot be opened), so the cost of all of it is bounded by the size of the file.
 */
export function readCompoundFile(bytes: Uint8Array): CompoundFile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 512) return UNREADABLE;
  const shift = view.getUint16(30, true);
  if (shift !== 9 && shift !== 12) return UNREADABLE; // 512 bytes (version 3) or 4096 (version 4): there is no other
  const sectorBytes = 1 << shift;
  const perSector = sectorBytes / 4;
  /** Where a sector starts, or `undefined` when it is a mark or is not whole in the file. */
  const offsetOf = (sector: number): number | undefined => {
    const at = (sector + 1) * sectorBytes;
    return sector < FIRST_MARK && at + sectorBytes <= bytes.length ? at : undefined;
  };
  /** The same for a sector of a stream: the last one of the file may be cut where the content ends, as some programs leave it. */
  const dataOffsetOf = (sector: number): number | undefined => {
    const at = (sector + 1) * sectorBytes;
    return sector < FIRST_MARK && at < bytes.length ? at : undefined;
  };

  const fatSectors = fatSectorsOf(view, offsetOf, perSector, Math.ceil(bytes.length / sectorBytes / perSector));
  const nextOf = (sector: number): number => {
    const at = offsetOf(fatSectors[Math.floor(sector / perSector)] ?? FIRST_MARK);
    return at === undefined ? FIRST_MARK : view.getUint32(at + (sector % perSector) * 4, true);
  };
  /** Where each sector of a chain starts, up to its end or to the first one that cannot be read; `whole` when it was the end. */
  const chainOf = (first: number, startOf = offsetOf): { readonly offsets: readonly number[]; readonly whole: boolean } => {
    const offsets: number[] = [];
    const seen = new Set<number>();
    let sector = first;
    for (; !seen.has(sector); sector = nextOf(sector)) {
      const at = startOf(sector);
      if (at === undefined) break;
      seen.add(sector);
      offsets.push(at);
    }
    return { offsets, whole: sector === END_OF_CHAIN };
  };

  const { offsets: directory, whole } = chainOf(view.getUint32(48, true));
  const perDirectorySector = sectorBytes / ENTRY_BYTES;
  const entryAt = (index: number): number | undefined => {
    const at = directory[Math.floor(index / perDirectorySector)];
    return at === undefined ? undefined : at + (index % perDirectorySector) * ENTRY_BYTES;
  };
  const root = entryAt(0);
  if (root === undefined) return UNREADABLE;

  // The entries of the root are a binary tree of siblings: the root names one of them, and each names the ones at its left and right.
  const pending = [view.getUint32(root + 76, true)];
  const rootEntries = new Set<number>();
  for (let index = pending.pop(); index !== undefined; index = pending.pop()) {
    const at = entryAt(index);
    if (at === undefined || rootEntries.has(index)) continue;
    rootEntries.add(index);
    pending.push(view.getUint32(at + 68, true), view.getUint32(at + 72, true));
  }

  /** The offsets of `count` units of a chain, each one free until now; `undefined` when one is missing or belongs to another stream. */
  const claim = (first: number, count: number, taken: Set<number>, at: (unit: number) => number | undefined, next: (unit: number) => number): number[] | undefined => {
    const offsets: number[] = [];
    for (let unit = first; offsets.length < count; unit = next(unit)) {
      const offset = at(unit);
      if (offset === undefined || taken.has(unit)) return undefined;
      taken.add(unit);
      offsets.push(offset);
    }
    return offsets;
  };
  const takenSectors = new Set<number>();
  const takenMiniSectors = new Set<number>();
  let mini: { readonly container: readonly number[]; readonly table: readonly number[] } | undefined;
  const openMini = (first: number, count: number): number[] | undefined => {
    const { container, table } = (mini ??= { container: chainOf(view.getUint32(root + 116, true), dataOffsetOf).offsets, table: chainOf(view.getUint32(60, true)).offsets });
    const inChain = (chain: readonly number[], position: number): number | undefined => {
      const at = chain[Math.floor(position / sectorBytes)];
      return at === undefined ? undefined : at + (position % sectorBytes);
    };
    const nextMini = (unit: number): number => {
      const at = inChain(table, unit * 4);
      return at === undefined ? FIRST_MARK : view.getUint32(at, true);
    };
    return claim(first, count, takenMiniSectors, (unit) => (unit < FIRST_MARK ? inChain(container, unit * MINI_SECTOR_BYTES) : undefined), nextMini);
  };
  const openAt = (at: number): CompoundStream | undefined => {
    const first = view.getUint32(at + 116, true);
    const size = view.getUint32(at + 120, true); // the high half counts only for a stream over 4 GB, and may be garbage in version 3
    if (size > bytes.length) return undefined;
    const inMini = size < MINI_STREAM_CUTOFF;
    const unitBytes = inMini ? MINI_SECTOR_BYTES : sectorBytes;
    const count = Math.ceil(size / unitBytes);
    const units = inMini ? openMini(first, count) : claim(first, count, takenSectors, dataOffsetOf, nextOf);
    if (units === undefined) return undefined;
    return {
      size,
      byteAt: (position) => (position < size ? (bytes[(units[Math.floor(position / unitBytes)] ?? bytes.length) + (position % unitBytes)] ?? 0) : 0),
      copy: () => {
        const whole = new Uint8Array(count * unitBytes);
        units.forEach((offset, i) => whole.set(bytes.subarray(offset, offset + unitBytes), i * unitBytes));
        return whole.subarray(0, size);
      },
    };
  };

  const entries: CompoundEntry[] = [];
  for (let index = 1; index < directory.length * perDirectorySector; index += 1) {
    const at = entryAt(index) as number;
    const type = view.getUint8(at + 66);
    const nameBytes = Math.min(view.getUint16(at + 64, true), 64) - 2; // without its final NUL
    if ((type !== STORAGE && type !== STREAM && !rootEntries.has(index)) || nameBytes <= 0) continue;
    const isStream = type === STREAM;
    entries.push({ name: Buffer.from(bytes.subarray(at, at + nameBytes)).toString('utf16le'), isStream, atRoot: rootEntries.has(index), open: () => (isStream ? openAt(at) : undefined) });
  }
  return { entries, complete: whole && view.getUint32(56, true) === MINI_STREAM_CUTOFF };
}

/**
 * The sectors of the allocation table, in order: the first 109 are in the header, the rest (a file over about 7 MB) in a chain of sectors of their own.
 * Never more than `needed`, what a file of this size takes: a hostile chain cannot make the list grow with the file.
 */
function fatSectorsOf(view: DataView, offsetOf: (sector: number) => number | undefined, perSector: number, needed: number): number[] {
  const sectors: number[] = [];
  for (let i = 0; i < HEADER_DIFAT_ENTRIES; i += 1) sectors.push(view.getUint32(76 + i * 4, true));
  const seen = new Set<number>();
  for (let sector = view.getUint32(68, true); sectors.length < needed && !seen.has(sector); ) {
    const at = offsetOf(sector);
    if (at === undefined) break;
    seen.add(sector);
    for (let i = 0; i < perSector - 1; i += 1) sectors.push(view.getUint32(at + i * 4, true));
    sector = view.getUint32(at + (perSector - 1) * 4, true);
  }
  return sectors;
}
