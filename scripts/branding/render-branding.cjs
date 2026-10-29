// Renders every BetterSPICE brand image from the logo (ui/public/favicon.svg: dark rounded square, orange waveform)
// with headless Chrome (puppeteer-core from ui/node_modules), into scripts/branding/out:
//   app-1024.png            the app icon source for `tauri icon` (all sizes in src-tauri/icons)
//   app-16.png, app-24.png  a simplified waveform that stays readable at 16 / 24 px (merged into icon.ico)
//   bsc.ico, bspart.ico, bssym.ico   file-type icons (page + waveform + label), installed next to the app
//   nsis-header.bmp (150x57), nsis-sidebar.bmp (164x314), model-sidebar.bmp   NSIS installer artwork
// Run: node scripts/branding/render-branding.cjs  (then python scripts/branding/pack-icons.py)
const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const root = path.join(__dirname, '..', '..');
const req = createRequire(path.join(root, 'ui', 'package.json'));
const puppeteer = req('puppeteer-core');
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const VERSION = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8')).version;

const ORANGE = '#FF6B00', GROUND = '#0D0D0D', TILE = '#141414', SURFACE = '#1A1A1A', RULE = '#2A2A2A', MUTED = '#888888';
// the logo exactly (favicon.svg)
const logo = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 32 32"><rect width="32" height="32" rx="4" fill="${TILE}"/><path d="M3 16h6l2-6 4 12 4-12 4 12 2-6h4" fill="none" stroke="${ORANGE}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
// small sizes: one zig-zag period, thicker, on the pixel grid
const logoSmall = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 16 16"><rect width="16" height="16" rx="2.5" fill="${TILE}"/><path d="M1.5 8.5h2.5l1.75-4.5 2.5 8 2.5-8 1.75 4.5h2" fill="none" stroke="${ORANGE}" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
// the waveform alone (for artwork)
const wave = (w, h, sw, op = 1) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="3 9 26 14" preserveAspectRatio="none"><path d="M3 16h6l2-6 4 12 4-12 4 12 2-6h4" fill="none" stroke="${ORANGE}" stroke-opacity="${op}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
// file-type icon: a page with a folded corner, the waveform, and the extension (label only from 48 px)
const fileIcon = (s, label) => {
  const lab = s >= 48 ? `<text x="16" y="27.6" text-anchor="middle" font-family="Barlow" font-weight="700" font-size="${label.length > 3 ? 5.4 : 6.4}" letter-spacing="0.3" fill="#FFFFFF">${label}</text>` : '';
  const wy = s >= 48 ? 0 : 3;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 32 32">
  <path d="M6 1.5h14l7 7v21a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-27a1 1 0 0 1 1-1z" fill="${SURFACE}" stroke="${s >= 32 ? '#3A3A3A' : RULE}" stroke-width="1"/>
  <path d="M20 1.5v6a1 1 0 0 0 1 1h6" fill="none" stroke="#3A3A3A" stroke-width="1"/>
  <rect x="5.5" y="${s >= 48 ? 22 : 24}" width="21" height="${s >= 48 ? 0 : 0}" fill="${ORANGE}"/>
  <path transform="translate(0 ${wy})" d="M7.5 15h3l1.5-4.5 3 9 3-9 1.5 4.5h3" fill="none" stroke="${ORANGE}" stroke-width="${s >= 48 ? 1.9 : 2.3}" stroke-linejoin="round" stroke-linecap="round"/>
  ${lab}</svg>`;
};
const wordmark = (px) => `<span style="font:700 ${px}px/1 Barlow;letter-spacing:.06em;color:#fff">BETTER</span><span style="font:700 ${px}px/1 Barlow;letter-spacing:.06em;color:${ORANGE}">SPICE</span>`;

const sidebar = (title, sub) => `<div style="width:164px;height:314px;background:${GROUND};position:relative;overflow:hidden;font-family:Barlow">
  <div style="position:absolute;left:16px;top:22px">${logo(40)}</div>
  <div style="position:absolute;left:16px;top:76px;white-space:nowrap">${wordmark(19)}</div>
  <div style="position:absolute;left:16px;top:104px;width:28px;height:2px;background:${ORANGE}"></div>
  <div style="position:absolute;left:16px;top:116px;width:136px;font:400 12px/1.35 Barlow;color:${MUTED}">${sub}</div>
  <div style="position:absolute;left:0;top:206px;width:164px;height:1px;background:${RULE}"></div>
  <div style="position:absolute;left:-6px;top:214px;opacity:1">${wave(176, 56, 2, 0.9)}</div>
  <div style="position:absolute;left:0;top:278px;width:164px;height:1px;background:${RULE}"></div>
  <div style="position:absolute;left:16px;bottom:12px;font:600 10px/1 Barlow;letter-spacing:.08em;color:${MUTED}">${title} · v${VERSION}</div>
</div>`;
const header = `<div style="width:150px;height:57px;background:${GROUND};position:relative;font-family:Barlow">
  <div style="position:absolute;left:12px;top:12px">${logo(33)}</div>
  <div style="position:absolute;left:53px;top:16px;white-space:nowrap">${wordmark(12.5)}</div>
  <div style="position:absolute;left:53px;top:35px;font:400 10px/1 Barlow;color:${MUTED}">Circuit simulator</div>
  <div style="position:absolute;left:0;bottom:0;width:150px;height:2px;background:${ORANGE}"></div>
</div>`;

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--force-color-profile=srgb'] });
  const page = await browser.newPage();
  const shot = async (html, w, h, file, transparent = true) => {
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><html><head><style>html,body{margin:0;padding:0;background:transparent}svg{display:block}</style></head><body>${html}</body></html>`, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(out, file), omitBackground: transparent, clip: { x: 0, y: 0, width: w, height: h } });
  };
  await shot(logo(1024), 1024, 1024, 'app-1024.png');
  for (const s of [16, 20, 24]) await shot(logoSmall(s), s, s, `app-${s}.png`);
  for (const s of [32, 48, 64, 256]) await shot(logo(s), s, s, `app-${s}.png`);
  for (const [ext, label] of [['bsc', 'BSC'], ['bspart', 'PART'], ['bssym', 'SYM']]) {
    for (const s of [16, 24, 32, 48, 64, 256]) await shot(fileIcon(s, label), s, s, `${ext}-${s}.png`);
  }
  await shot(sidebar('BETTERSPICE', 'Live circuit simulator with ngspice accurate runs and a vendor model library.'), 164, 314, 'nsis-sidebar.png', false);
  await shot(sidebar('MODEL LIBRARY', 'Vendor SPICE models from 150+ libraries, so Simulate can run catalog parts.'), 164, 314, 'model-sidebar.png', false);
  await shot(header, 150, 57, 'nsis-header.png', false);
  await browser.close();
  console.log('[branding] wrote', fs.readdirSync(out).length, 'files to', out);
})().catch(e => { console.error(e); process.exit(1); });
