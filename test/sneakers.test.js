import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseSneakers, sneakerNews, applySneakerNews, kicksFor, kicksLabel, brandOf } from "../service/sneakers.js";

const base = parseSneakers(JSON.parse(readFileSync(new URL("../sneakers.json", import.meta.url), "utf8")));
const names = [...base.players.map((p) => p.name), "Jalen Brunson"];

test("sneakers: official deals and signature counts, labels", () => {
  const a = applySneakerNews(base, []);
  assert.equal(kicksFor(a, "LeBron James").label, "Nike · 23 Signature Models");
  assert.equal(kicksFor(a, "Michael Jordan").label, "Jordan Brand · 40+ Signature Models");
  assert.equal(kicksFor(a, "Kyrie Irving").range, "Kyrie 1–8 (Nike) + KAI 1–3 (Anta)");
  assert.equal(kicksFor(a, "Nikola Jokić").label, "361° · 1 Signature Model");
  assert.equal(kicksFor(a, "Cooper Flagg").label, "New Balance · Brand Athlete");
  assert.equal(kicksFor(a, "Jalen Brunson"), null, "no guessing for players without a verified deal");
  assert.equal(kicksLabel({ status: "free-agent" }), "Sneaker Free Agent");
  assert.equal(brandOf("signs with Adidas, leaving Nike"), "Adidas");
});

test("sneakers: deal news switches brands, splits make free agents, noise and old news are ignored", () => {
  const items = [
    { date: "2026-12-07T00:00Z", description: "Sources: Cade Cunningham signs signature shoe deal with Adidas, leaving Nike", sourceAttribution: "Per Shams Charania" },
    { date: "2026-12-08T00:00Z", description: "Trae Young becomes a sneaker free agent after splitting with Adidas" },
    { date: "2026-12-08T00:00Z", description: "Jalen Brunson signs shoe deal with Nike" },
    { date: "2026-12-08T00:00Z", description: "LeBron James wears new PE in win over Celtics" },                 // game-worn PE: ignored
    { date: "2026-12-08T00:00Z", description: "Nets have interest in a deal with the Knicks for Mikal Bridges" },  // not a shoe deal
    { date: "2026-11-01T00:00Z", description: "Devin Booker signs shoe deal with Adidas" },                          // older than the dataset
  ];
  const news = sneakerNews(items, names);
  const a = applySneakerNews(base, news);
  assert.equal(kicksFor(a, "Cade Cunningham").brand, "Adidas");
  assert.equal(kicksFor(a, "Cade Cunningham").previous.brand, "Nike");
  assert.equal(kicksFor(a, "Cade Cunningham").update.source, "Per Shams Charania");
  assert.equal(kicksFor(a, "Trae Young").label, "Sneaker Free Agent");
  assert.equal(kicksFor(a, "Jalen Brunson").label, "Nike · Brand Athlete");
  assert.equal(kicksFor(a, "LeBron James").label, "Nike · 23 Signature Models");
  assert.equal(kicksFor(a, "Devin Booker").brand, "Nike");
});
