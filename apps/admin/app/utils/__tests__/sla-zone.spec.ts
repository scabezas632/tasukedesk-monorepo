import { describe, expect, it } from 'vitest';
import { placeOfZone, productZoneTime } from '../sla-zone';

describe('the product-zone hint of an SLA due moment (ADR-0102 §5.4)', () => {
  it('says the time in the product’s zone when the agent’s reads it differently', () => {
    expect(productZoneTime('2026-11-07T18:00:00.000Z', 'es', 'America/Santiago', 'Europe/Madrid')).toEqual({ kind: 'place', time: '15:00', place: 'Santiago' });
  });

  it('adds the date when the day differs too', () => {
    expect(productZoneTime('2026-11-07T02:00:00.000Z', 'es', 'America/Santiago', 'Europe/Madrid')).toEqual({ kind: 'place', time: '6 nov 2026, 23:00', place: 'Santiago' });
  });

  it('says nothing when the two zones agree, or the product’s zone or the moment are unknown', () => {
    expect(productZoneTime('2026-11-07T18:00:00.000Z', 'es', 'America/Santiago', 'America/Santiago')).toBeUndefined();
    expect(productZoneTime('2026-11-07T18:00:00.000Z', 'es', 'America/Lima', 'America/Bogota')).toBeUndefined();
    expect(productZoneTime('2026-11-07T18:00:00.000Z', 'es', 'UTC', 'Etc/UTC')).toBeUndefined();
    expect(productZoneTime('2026-11-07T18:00:00.000Z', 'es', undefined, 'Europe/Madrid')).toBeUndefined();
    expect(productZoneTime('not a date', 'es', 'America/Santiago', 'Europe/Madrid')).toBeUndefined();
    expect(productZoneTime('2026-11-07T18:00:00.000Z', 'es', 'Mars/Olympus', 'Europe/Madrid')).toBeUndefined();
  });

  it('names a zone by its place', () => {
    expect(placeOfZone('America/Argentina/Buenos_Aires')).toBe('Buenos Aires');
    expect(placeOfZone('UTC')).toBe('UTC');
  });

  describe('a zone that names no place', () => {
    it('is UTC under any of its names, said by its offset rather than as a place', () => {
      for (const zone of ['UTC', 'Etc/UTC', 'GMT', 'Etc/GMT']) {
        expect(productZoneTime('2026-11-07T18:00:00.000Z', 'es', zone, 'Europe/Madrid')).toEqual({ kind: 'offset', time: '18:00', offset: 'UTC' });
      }
    });

    it('keeps the date when the day differs', () => {
      expect(productZoneTime('2026-11-07T23:30:00.000Z', 'es', 'UTC', 'Asia/Tokyo')).toEqual({ kind: 'offset', time: '7 nov 2026, 23:30', offset: 'UTC' });
    });

    it('is a fixed offset of Etc/, said with the usual sign: Etc/GMT+3 is three hours behind UTC', () => {
      expect(productZoneTime('2026-11-07T18:00:00.000Z', 'es', 'Etc/GMT+3', 'Europe/Madrid')).toEqual({ kind: 'offset', time: '15:00', offset: 'UTC-3' });
      expect(productZoneTime('2026-11-07T18:00:00.000Z', 'es', 'Etc/GMT-14', 'Europe/Madrid')).toEqual({ kind: 'offset', time: '8 nov 2026, 08:00', offset: 'UTC+14' });
    });
  });
});
