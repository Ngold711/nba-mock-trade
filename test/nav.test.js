// Navigation stack reconciliation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcile } from "../ui/nav.js";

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

