import qrcode from 'qrcode-generator';

export interface QrShape {
  /** Modules per side (without the quiet zone). */
  size: number;
  /** SVG path of the dark modules, in module units. */
  d: string;
}

/** QR code for a short ASCII text as a single SVG path (no innerHTML needed). Error correction L: the links are long. */
export function qrShape(text: string): QrShape {
  const qr = qrcode(0, 'L');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) {
      if (!qr.isDark(y, x)) {
        x++;
        continue;
      }
      const start = x;
      while (x < n && qr.isDark(y, x)) x++;
      d += `M${start} ${y}h${x - start}v1h${start - x}z`;
    }
  }
  return { size: n, d };
}
