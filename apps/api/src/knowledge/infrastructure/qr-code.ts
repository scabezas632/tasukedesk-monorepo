import { encode } from 'uqr';

/** A QR code to draw: its side in modules, and the dark ones as one SVG path. The quiet zone around it is of whoever draws it. */
export interface QrCode {
  readonly size: number;
  readonly path: string;
}

/** The only place that knows the encoder. */
export function qrCodeOf(text: string): QrCode {
  const { size, data } = encode(text, { ecc: 'M', border: 0 });
  const runsOf = (row: readonly boolean[], y: number): string =>
    [...row.map((dark) => (dark ? '1' : '0')).join('').matchAll(/1+/g)].map(({ 0: run, index }) => `M${String(index)} ${String(y)}h${String(run.length)}v1h-${String(run.length)}z`).join('');
  return { size, path: data.map(runsOf).join('') };
}
