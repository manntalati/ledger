// Renders the app icon SVG to the PNG sizes iOS/Android need, using Playwright's Chromium.
// Usage: npm run icons   (needs Playwright with Chromium installed: `npm i -D playwright && npx playwright install chromium`)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const pub = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

// glyphScale < 1 shrinks the mark to keep it inside the maskable safe zone.
const svg = (glyphScale = 1, rounded = true) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#2a2a2f"/>
      <stop offset="1" stop-color="#121214"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.62" cy="0.42" r="0.55">
      <stop offset="0" stop-color="#8499e9" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#8499e9" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="${rounded ? 112 : 0}" fill="url(#bg)"/>
  <rect width="512" height="512" rx="${rounded ? 112 : 0}" fill="url(#glow)"/>
  <g transform="translate(256 256) scale(${glyphScale}) translate(-256 -256)">
    <rect x="118" y="270" width="72" height="124" rx="22" fill="#5bc4a3"/>
    <rect x="220" y="196" width="72" height="198" rx="22" fill="#ef996c"/>
    <rect x="322" y="122" width="72" height="272" rx="22" fill="#8499e9"/>
    <rect x="108" y="420" width="296" height="16" rx="8" fill="#ecebe8"/>
  </g>
</svg>`;

const targets = [
  { file: 'pwa-192.png', size: 192, svg: svg(1, true) },
  { file: 'pwa-512.png', size: 512, svg: svg(1, true) },
  { file: 'pwa-maskable-512.png', size: 512, svg: svg(0.78, false) },
  { file: 'apple-touch-icon.png', size: 180, svg: svg(0.9, false) },
];

writeFileSync(join(pub, 'favicon.svg'), svg(1, true).trim() + '\n');

const browser = await chromium.launch();
const page = await browser.newPage();
for (const t of targets) {
  await page.setViewportSize({ width: t.size, height: t.size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${t.svg.replace('<svg ', `<svg width="${t.size}" height="${t.size}" `)}</body></html>`,
  );
  await page.screenshot({ path: join(pub, t.file), omitBackground: true, clip: { x: 0, y: 0, width: t.size, height: t.size } });
  console.log('wrote', t.file);
}
await browser.close();
