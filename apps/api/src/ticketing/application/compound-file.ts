const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/** The sector numbers from here on are marks (the end of a chain, a free sector), never a sector. */
const FIRST_MARK = 0xfffffffa;
const HEADER_DIFAT_ENTRIES = 109;
const ENTRY_BYTES = 128;

/** A compound file ([MS-CFB]): the container of the Office formats of before 2007, of an installer (msi) and of a Microsoft Project file. */
export const isCompoundFile = (bytes: Uint8Array): boolean => SIGNATURE.every((byte, i) => bytes[i] === byte);

/**
 * The names at the root of a compound file, from its directory: what tells the kind of file it is. Empty for one this cannot read. The bytes are a stranger's:
 * nothing is read outside them, and a sector or an entry visited twice ends the walk, so its cost is bounded by the size of the file.
 */
export function compoundRootNames(bytes: Uint8Array): ReadonlySet<string> {
  const names = new Set<string>();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 512) return names;
  const shift = view.getUint16(30, true);
  if (shift !== 9 && shift !== 12) return names; // 512 bytes (version 3) or 4096 (version 4): there is no other
  const sectorBytes = 1 << shift;
  const perSector = sectorBytes / 4;
  /** Where a sector starts, or `undefined` when it is a mark or is not whole in the file. */
  const offsetOf = (sector: number): number | undefined => {
    const at = (sector + 1) * sectorBytes;
    return sector < FIRST_MARK && at + sectorBytes <= bytes.length ? at : undefined;
  };

  const fatSectors = fatSectorsOf(view, offsetOf, perSector, Math.ceil(bytes.length / sectorBytes / perSector));
  const nextOf = (sector: number): number => {
    const at = offsetOf(fatSectors[Math.floor(sector / perSector)] ?? FIRST_MARK);
    return at === undefined ? FIRST_MARK : view.getUint32(at + (sector % perSector) * 4, true);
  };

  const directory: number[] = [];
  const seenSectors = new Set<number>();
  for (let sector = view.getUint32(48, true); !seenSectors.has(sector); sector = nextOf(sector)) {
    const at = offsetOf(sector);
    if (at === undefined) break;
    seenSectors.add(sector);
    directory.push(at);
  }
  const perDirectorySector = sectorBytes / ENTRY_BYTES;
  const entryAt = (index: number): number | undefined => {
    const at = directory[Math.floor(index / perDirectorySector)];
    return at === undefined ? undefined : at + (index % perDirectorySector) * ENTRY_BYTES;
  };

  // The entries of the root are a binary tree of siblings: the root names one of them, and each names the ones at its left and right.
  const root = entryAt(0);
  const pending = root === undefined ? [] : [view.getUint32(root + 76, true)];
  const seenEntries = new Set<number>();
  for (let index = pending.pop(); index !== undefined; index = pending.pop()) {
    const at = entryAt(index);
    if (at === undefined || seenEntries.has(index)) continue;
    seenEntries.add(index);
    const nameBytes = Math.min(view.getUint16(at + 64, true), 64) - 2; // without its final NUL
    if (nameBytes > 0) names.add(Buffer.from(bytes.subarray(at, at + nameBytes)).toString('utf16le'));
    pending.push(view.getUint32(at + 68, true), view.getUint32(at + 72, true));
  }
  return names;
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
