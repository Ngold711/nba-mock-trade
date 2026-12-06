// Navigation stack reconciliation + Whose Kicks? preview anti-leak + sneaker render.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcile } from "../ui/nav.js";
import { leaks } from "../service/kicks-trivia.js";
import { readFileSync } from "node:fs";

const P = (t, u) => ({ t, u });

test("nav: forward links push one step at a time", () => {
  let s = reconcile([], P("Live", "live.html"));
  s = reconcile(s, P("GM Lab", "gmlab.html"));
  s = reconcile(s, P("Trade Machine", "index.html"));
  assert.deepEqual(s.map((x) => x.t), ["Live", "GM Lab", "Trade Machine"]);
});
test("nav: back pops exactly one step (history traversal or Back button)", () => {
  const s = [P("Live", "live.html"), P("GM Lab", "gmlab.html"), P("Trade Machine", "index.html")];
  assert.deepEqual(reconcile(s, P("GM Lab", "gmlab.html"), { type: "back_forward" }).map((x) => x.t), ["Live", "GM Lab"]);
  assert.deepEqual(reconcile(s, P("GM Lab", "gmlab.html"), { pop: true }).map((x) => x.t), ["Live", "GM Lab"]);
});
test("nav: bottom tab resets to the tab root; reload keeps the stack", () => {
  const s = [P("Live", "live.html"), P("GM Lab", "gmlab.html"), P("Draft Sim", "draft.html")];
  assert.deepEqual(reconcile(s, P("Arcade", "arcade.html"), { reset: true }).map((x) => x.t), ["Arcade"]);
  assert.equal(reconcile(s, P("Draft Sim", "draft.html"), { type: "reload" }).length, 3);
});
test("nav: forward traversal to a page not in the stack pushes it", () => {
  const s = [P("Live", "live.html")];
  assert.deepEqual(reconcile(s, P("Arcade", "arcade.html"), { type: "back_forward" }).map((x) => x.t), ["Live", "Arcade"]);
});

test("kicks preview question never names the answer or its namesake line", async () => {
  const src = readFileSync(new URL("../ui/previews.js", import.meta.url), "utf8");
  const q = /q: "([^"]+)", answer: "([^"]+)"/.exec(src);
  assert.ok(q, "KICKS_PREVIEW present");
  const bank = JSON.parse(readFileSync(new URL("../sneaker_trivia.json", import.meta.url), "utf8"));
  assert.equal(leaks(q[1], q[2], bank.aliases?.[q[2]] || []), false);
  assert.ok(!/LaMelo|Melo|\bMB\.?0|Ball/i.test(q[1]));
});

test("sneaker art is a detailed, unbranded render with a stable palette per question", async () => {
  const { sneakerArt, paletteFor } = await import("../ui/sneaker-art.js");
  const svg = sneakerArt({ seed: "lb-colors" });
  for (const part of ["mesh", "tread", "glass", "clip-path", "<circle"]) assert.ok(svg.includes(part), part);
  assert.ok(!/swoosh|jumpman|nike|adidas|puma/i.test(svg));
  assert.deepEqual(paletteFor("lb-colors"), paletteFor("lb-colors"));
});
