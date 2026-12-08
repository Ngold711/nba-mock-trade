// Home Screen / PWA icons: real static PNGs at the sizes iOS and Android expect, referenced from the root path
// (iOS Safari ignores SVG apple-touch-icons). Plus: the Trax mascot renders all five moods.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { traxSvg, MOODS } from "../ui/mascot.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const pngSize = (file) => {
  const b = readFileSync(join(ROOT, "public", file));
  assert.equal(b.subarray(1, 4).toString("latin1"), "PNG", `${file} is a PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test("icons are static PNGs at the required sizes", () => {
  assert.deepEqual(pngSize("apple-touch-icon.png"), [180, 180]);
  assert.deepEqual(pngSize("icon-192.png"), [192, 192]);
  assert.deepEqual(pngSize("icon-512.png"), [512, 512]);
  assert.deepEqual(pngSize("icon-maskable-512.png"), [512, 512]);
});

test("manifest lists root-path PNG icons only", () => {
  const m = JSON.parse(readFileSync(join(ROOT, "public/manifest.json"), "utf8"));
  const srcs = m.icons.map((i) => i.src.split("?")[0]);
  for (const s of ["/icon-192.png", "/icon-512.png"]) assert.ok(srcs.includes(s), s);
  assert.ok(m.icons.every((i) => i.type === "image/png" && !/\.svg/.test(i.src)));
  assert.equal(m.theme_color, "#1B4332"); assert.equal(m.background_color, "#FAF8F4");
});

test("every app page links the 180x180 PNG apple-touch-icon at the root", () => {
  const pages = readdirSync(ROOT).filter((f) => f.endsWith(".html") && /favicon-32/.test(readFileSync(join(ROOT, f), "utf8")));
  assert.ok(pages.length >= 10);
  for (const f of pages) {
    const html = readFileSync(join(ROOT, f), "utf8");
    const links = html.match(/<link rel="apple-touch-icon"[^>]*>/g) || [];
    assert.deepEqual(links, ['<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=3" />'], f);
  }
});

test("Trax renders all five moods", () => {
  assert.deepEqual([...MOODS].sort(), ["coach", "detective", "dribble", "hype", "referee"]);
  for (const m of MOODS) { const s = traxSvg(m); assert.match(s, /^<svg/); assert.match(s, new RegExp(`trax-${m}|data-mood="${m}"|${m}`)); }
});
