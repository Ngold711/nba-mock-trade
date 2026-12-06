// Regenerates public/logo.svg, favicon.svg and the PNG app icons (forest-green squircle, faint court lines,
// cream "H" + leather basketball). Run: node scripts/build-brand-icons.mjs  (needs Playwright's Chromium)
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { emblemSvg } from "../ui/brand.js";
const require = createRequire(import.meta.url);
const LIGHT = { ball: "#D95D24", seam: "#3A1A0C", t1: "#D95D24", t2: "#1B4332", t3: "#132238", h: "#1B4332", edge: "#F6F3EB" };
const ON_GREEN = { ball: "#D95D24", seam: "#3A1A0C", t1: "#D95D24", t2: "#F6F3EB", t3: "#E8C9A0", h: "#F6F3EB", edge: "#1B4332" };
const strip = (s) => s.replace(/ class="[^"]*"/, ' xmlns="http://www.w3.org/2000/svg"');
await writeFile("public/logo.svg", strip(emblemSvg({ fixed: LIGHT, label: "Hooptrax" })) + "\n");

const court = `<g fill="none" stroke="#F6F3EB" stroke-opacity=".09" stroke-width="10">
  <circle cx="512" cy="1024" r="300"/><path d="M312 1024V700h400v324"/><circle cx="512" cy="700" r="120"/><path d="M-40 360h1104"/><circle cx="512" cy="0" r="210"/></g>`;
const inner = (pad) => emblemSvg({ fixed: ON_GREEN }).replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
const icon = ({ radius = 230, pad = 150 } = {}) => {
  const w = 1024 - pad * 2, h = (w * 64) / 112, y = (1024 - h) / 2 + 10;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs><radialGradient id="bg" cx="50%" cy="30%" r="80%"><stop offset="0" stop-color="#245A43"/><stop offset="1" stop-color="#143526"/></radialGradient></defs>
  <rect width="1024" height="1024" rx="${radius}" fill="url(#bg)"/>${court}
  <svg x="${pad}" y="${y}" width="${w}" height="${h}" viewBox="0 0 112 64">${inner()}</svg></svg>`;
};
await writeFile("public/favicon.svg", icon({ radius: 230, pad: 90 }) + "\n");
const { chromium } = require("playwright");
const b = await chromium.launch(), p = await b.newPage();
for (const [file, size, opts] of [["icon-512.png", 512, {}], ["icon-192.png", 192, {}], ["apple-touch-icon.png", 180, { radius: 0 }], ["icon-maskable-512.png", 512, { radius: 0, pad: 230 }], ["favicon-32.png", 32, { pad: 60 }]]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<html><body style="margin:0;background:transparent">${icon(opts).replace("<svg ", `<svg width="${size}" height="${size}" `)}</body></html>`);
  await p.screenshot({ path: `public/${file}`, omitBackground: true });
}
await b.close();
console.log("brand icons written");
