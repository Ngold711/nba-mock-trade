// Detailed positions (PG / SG / SF / PF / C) for every player in player_facts.json, from Wikidata.
// One SPARQL query: every item with a Basketball-Reference.com player ID (P2685, the same ids Hooptrax uses) and its
// "position played on team" (P413). Writes positions.json { updated, source, pos: { id: ["PG", "SG"] } }.
// Players Wikidata has no position for keep their Basketball-Reference bucket (G / F / C) in the app.
import { readFile, writeFile } from "node:fs/promises";

const UA = "Hooptrax/1.0 (NBA fan app; player positions)";
const Q = `SELECT ?br ?posLabel WHERE { ?p wdt:P2685 ?br; wdt:P413 ?pos. SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`;
const MAP = [[/point guard/i, ["PG"]], [/shooting guard/i, ["SG"]], [/combo guard/i, ["PG", "SG"]], [/swingman/i, ["SG", "SF"]], [/point forward/i, ["SF"]],
  [/small forward/i, ["SF"]], [/power forward/i, ["PF"]], [/stretch four/i, ["PF"]], [/cent(er|re)/i, ["C"]], [/^guard$/i, ["PG", "SG"]], [/^forward$/i, ["SF", "PF"]]];

const facts = JSON.parse(await readFile(new URL("../player_facts.json", import.meta.url), "utf8"));
const ids = new Set(facts.players.map((p) => p.id));
let rows = null;
for (let k = 0; k < 5 && !rows; k++) {
  try {
    const r = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(Q)}`, { headers: { "user-agent": UA, accept: "application/sparql-results+json" }, signal: AbortSignal.timeout(90e3) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    rows = (await r.json()).results.bindings;
  } catch (e) { console.log(`query failed (${e.message}); retrying`); await new Promise((ok) => setTimeout(ok, 20e3 * (k + 1))); }
}
if (!rows) { console.log("Wikidata unreachable; keeping positions.json as is"); process.exit(0); }
const pos = {}, unknown = new Map();
for (const b of rows) {
  const id = String(b.br?.value || "").split("/").pop(), label = b.posLabel?.value || "";   // stored as "o/onealsh01"
  if (!ids.has(id)) continue;
  const hit = MAP.find(([re]) => re.test(label));
  if (!hit) { unknown.set(label, (unknown.get(label) || 0) + 1); continue; }
  const set = new Set([...(pos[id] || []), ...hit[1]]);
  pos[id] = ["PG", "SG", "SF", "PF", "C"].filter((x) => set.has(x));
}
const n = Object.keys(pos).length;
console.log("sample:", rows.slice(0, 6).map((b) => `${b.br?.value}=${b.posLabel?.value}`).join(" | "));
console.log(`${rows.length} rows; ${n} of ${ids.size} players have a detailed position`);
if (unknown.size) console.log("unmapped labels:", [...unknown].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([l, c]) => `${l} ×${c}`).join(", "));
if (n < 1000) { console.log("too few matches; not writing"); process.exit(1); }
const sorted = Object.fromEntries(Object.keys(pos).sort().map((k) => [k, pos[k]]));
await writeFile(new URL("../positions.json", import.meta.url), JSON.stringify({ updated: new Date().toISOString(), source: "Wikidata (P413, matched by Basketball-Reference ID)", pos: sorted }) + "\n");
