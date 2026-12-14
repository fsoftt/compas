// Writes e2e/fixtures/click-120.wav: a 20 s mono click track at 120 BPM in 4/4, first downbeat at 0.5 s.
// Downbeats are lower and louder than the other beats. Run: node scripts/make-fixtures.mjs
import { mkdirSync, writeFileSync } from 'node:fs';

const rate = 22050;
const seconds = 20;
const bpm = 120;
const first = 0.5;
const n = rate * seconds;
const pcm = new Int16Array(n);
const period = (60 / bpm) * rate;
for (let k = 0; first * rate + k * period < n; k++) {
  const at = Math.round(first * rate + k * period);
  const down = k % 4 === 0;
  const f = down ? 700 : 1400;
  const amp = down ? 0.9 : 0.5;
  const len = Math.round(rate * 0.04);
  for (let i = 0; i < len && at + i < n; i++) {
    pcm[at + i] += Math.round(
      32767 * amp * Math.sin((2 * Math.PI * f * i) / rate) * Math.exp(-i / (len / 4)),
    );
  }
}
const data = Buffer.from(pcm.buffer);
const head = Buffer.alloc(44);
head.write('RIFF', 0);
head.writeUInt32LE(36 + data.length, 4);
head.write('WAVEfmt ', 8);
head.writeUInt32LE(16, 16);
head.writeUInt16LE(1, 20);
head.writeUInt16LE(1, 22);
head.writeUInt32LE(rate, 24);
head.writeUInt32LE(rate * 2, 28);
head.writeUInt16LE(2, 32);
head.writeUInt16LE(16, 34);
head.write('data', 36);
head.writeUInt32LE(data.length, 40);
mkdirSync('e2e/fixtures', { recursive: true });
writeFileSync('e2e/fixtures/click-120.wav', Buffer.concat([head, data]));
console.log('wrote e2e/fixtures/click-120.wav', head.length + data.length, 'bytes');
