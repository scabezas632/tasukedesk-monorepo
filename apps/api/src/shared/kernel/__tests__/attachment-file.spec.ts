import { describe, expect, it } from 'vitest';
import { isServableScan, SCAN_STATUSES, ScanStatus } from '../attachment-file.js';

describe('stored file scan results (ADR-0049 §5)', () => {
  it.each([
    [ScanStatus.CLEAN, true],
    [ScanStatus.NOT_SCANNED, true],
    [ScanStatus.UNSCANNABLE, true],
    [ScanStatus.PENDING, false],
    [ScanStatus.INFECTED, false],
  ])('a file %s may be served or copied: %s', (status, servable) => {
    expect(SCAN_STATUSES).toContain(status);
    expect(isServableScan(status)).toBe(servable);
  });
});
