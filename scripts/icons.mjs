import sharp from 'sharp';
import { mkdirSync } from 'node:fs';

const svg = (
  pad,
) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0b0a14"/>
<g transform="translate(256 256) scale(${pad}) translate(-256 -256)">
<circle cx="170" cy="170" r="52" fill="#f5b82e"/><circle cx="342" cy="170" r="52" fill="#7c5cff"/>
<circle cx="170" cy="342" r="52" fill="#e63950"/><circle cx="342" cy="342" r="52" fill="#f5b82e"/></g></svg>`;

mkdirSync('app/public/icons', { recursive: true });
const out = (name, size, pad) =>
  sharp(Buffer.from(svg(pad)))
    .resize(size, size)
    .png()
    .toFile(`app/public/icons/${name}`);
await out('icon-192.png', 192, 1);
await out('icon-512.png', 512, 1);
await out('maskable-512.png', 512, 0.7);
await sharp(Buffer.from(svg(0.8)))
  .resize(1200, 630, { fit: 'contain', background: '#0b0a14' })
  .png()
  .toFile('site/assets/og.png');
console.log('icons ok');
