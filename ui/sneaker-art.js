// Detailed basketball-sneaker render for Whose Kicks? (Arcade card + in-game question card).
// Hand-built SVG with layered materials: knit/mesh upper with a highlight sheen, sculpted heel counter, padded
// collar and pull tab, stitched toe cap and side panel, real laces through eyelets, a two-tone cushioned midsole with
// a heel window, and a translucent outsole with herringbone traction, on a soft ground shadow.
// It is deliberately unbranded (no logos or trademarked marks), and the colorway is illustrative: it is never
// presented as a specific player's real shoe, so it can't leak or misstate an answer.

const PALETTES = [
  { upper: "#1E2B3C", upperHi: "#3A4C63", overlay: "#14B8A6", collar: "#0F1824", accent: "#A78BFA", lace: "#F8FAFC", sole: "#F8FAFC", soleLo: "#D5DBE3", outsole: "#7DD3FC" },
  { upper: "#B91C1C", upperHi: "#EF4444", overlay: "#111827", collar: "#7F1D1D", accent: "#FBBF24", lace: "#111827", sole: "#FAFAF9", soleLo: "#D6D3D1", outsole: "#A8A29E" },
  { upper: "#F5F5F4", upperHi: "#FFFFFF", overlay: "#1D4ED8", collar: "#1E293B", accent: "#F97316", lace: "#F5F5F4", sole: "#FFFFFF", soleLo: "#D4D4D8", outsole: "#60A5FA" },
  { upper: "#14532D", upperHi: "#22C55E", overlay: "#A3E635", collar: "#052E16", accent: "#F472B6", lace: "#ECFCCB", sole: "#F7FEE7", soleLo: "#D9E5C3", outsole: "#86EFAC" },
  { upper: "#312E81", upperHi: "#6366F1", overlay: "#F59E0B", collar: "#1E1B4B", accent: "#22D3EE", lace: "#EEF2FF", sole: "#F8FAFC", soleLo: "#CBD5E1", outsole: "#C4B5FD" },
  { upper: "#0A0A0A", upperHi: "#404040", overlay: "#D4AF37", collar: "#171717", accent: "#E11D48", lace: "#FAFAFA", sole: "#FAFAFA", soleLo: "#D4D4D4", outsole: "#FCD34D" },
];
let uidN = 0;
const hash = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
export const paletteFor = (seed) => PALETTES[hash(seed) % PALETTES.length];

export function sneakerArt({ seed = "kicks", palette = null, className = "sneaker-art", label = "Basketball sneaker" } = {}) {
  const p = palette || paletteFor(seed), u = `sk${++uidN}`;
  const eyelets = [[108, 33], [121, 39], [134, 46], [147, 52], [160, 58], [172, 63]];
  // laces: criss-cross between alternating eyelets on a lace line offset toward the viewer
  const laces = eyelets.slice(0, -1).map(([x, y], i) => { const [x2, y2] = eyelets[i + 1]; return `M${x - 4} ${y + 5} L${x2 + 3} ${y2 - 2}M${x + 3} ${y - 2} L${x2 - 4} ${y2 + 5}`; }).join("");
  return `<svg class="${className}" viewBox="0 0 260 140" role="img" aria-label="${label}">
  <defs>
    <linearGradient id="${u}up" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.upperHi}"/><stop offset=".55" stop-color="${p.upper}"/><stop offset="1" stop-color="${p.upper}"/></linearGradient>
    <linearGradient id="${u}ov" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.overlay}"/><stop offset="1" stop-color="${p.overlay}" stop-opacity=".78"/></linearGradient>
    <linearGradient id="${u}mid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.sole}"/><stop offset="1" stop-color="${p.soleLo}"/></linearGradient>
    <linearGradient id="${u}out" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.outsole}" stop-opacity=".95"/><stop offset="1" stop-color="${p.outsole}" stop-opacity=".6"/></linearGradient>
    <linearGradient id="${u}hi" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="${u}glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".5" stop-color="${p.accent}" stop-opacity=".55"/><stop offset="1" stop-color="${p.accent}" stop-opacity=".85"/></linearGradient>
    <linearGradient id="${u}ao" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".32"/></linearGradient>
    <radialGradient id="${u}sh" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#000" stop-opacity=".45"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
    <pattern id="${u}mesh" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><path d="M0 2.5h5" stroke="#fff" stroke-opacity=".16" stroke-width="1"/><path d="M2.5 0v5" stroke="#000" stroke-opacity=".12" stroke-width=".8"/></pattern>
    <pattern id="${u}tread" width="7" height="6" patternUnits="userSpaceOnUse"><path d="M0 6 3.5 0 7 6" fill="none" stroke="#000" stroke-opacity=".28" stroke-width="1.1"/></pattern>
    <clipPath id="${u}clip"><path d="M30 104C22 84 20 58 30 40C36 30 48 24 60 26C70 28 78 34 86 32C92 30 96 22 100 14L114 12C118 12 120 16 118 22C130 40 150 56 180 64C206 70 230 76 240 88C246 96 244 104 236 106L40 108Z"/></clipPath>
  </defs>
  <ellipse cx="138" cy="131" rx="116" ry="7" fill="url(#${u}sh)"/>
  <path d="M30 116C30 123 38 128 50 128L226 128C240 128 249 122 247 115L30 115Z" fill="url(#${u}out)"/>
  <path d="M30 116C30 123 38 128 50 128L226 128C240 128 249 122 247 115L30 115Z" fill="url(#${u}tread)"/>
  <path d="M24 100C20 112 30 119 46 119L230 119C246 119 252 110 246 100C220 104 150 106 92 104C60 103 38 101 24 100Z" fill="url(#${u}mid)"/>
  <path d="M38 112C90 114 170 114 238 110" fill="none" stroke="#fff" stroke-opacity=".8" stroke-width="1.4"/>
  <path d="M26 104C60 107 160 110 246 104" fill="none" stroke="#000" stroke-opacity=".12" stroke-width="1"/>
  <rect x="48" y="105.5" width="44" height="8.5" rx="4.2" fill="url(#${u}glass)" stroke="#000" stroke-opacity=".15" stroke-width=".6"/>
  <path d="M56 107v5M64 107v5M72 107v5M80 107v5" stroke="#fff" stroke-opacity=".55" stroke-width="1"/>
  <g clip-path="url(#${u}clip)">
    <rect x="0" y="0" width="260" height="120" fill="url(#${u}up)"/>
    <rect x="0" y="0" width="260" height="120" fill="url(#${u}mesh)"/>
    <path d="M60 104C78 84 112 70 150 70C170 70 186 74 198 80C168 82 130 90 98 104Z" fill="url(#${u}ov)"/>
    <path d="M196 72C220 76 236 82 242 92C246 100 242 106 234 106L194 106C186 96 186 82 196 72Z" fill="url(#${u}ov)"/>
    <path d="M30 104C22 84 20 58 30 40C42 46 52 64 58 104Z" fill="url(#${u}ov)"/>
    <path d="M28 42C36 30 48 24 60 26C70 28 78 34 86 32L90 41C78 44 70 38 60 36C48 35 38 40 32 50Z" fill="${p.collar}"/>
    <path d="M40 48C60 38 92 42 112 46C140 54 184 64 238 84L238 70L40 30Z" fill="url(#${u}hi)" opacity=".7"/>
    <path d="M66 100C84 84 116 74 150 74C164 74 176 76 186 80" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width=".9" stroke-dasharray="2.4 2"/>
    <path d="M199 78C191 88 191 98 197 104" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width=".9" stroke-dasharray="2.4 2"/>
    <path d="M34 50C30 66 32 84 38 102" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width=".9" stroke-dasharray="2.4 2"/>
    <rect x="0" y="86" width="260" height="22" fill="url(#${u}ao)"/>
    <path d="M26 88h12" stroke="${p.accent}" stroke-width="3" stroke-linecap="round"/>
  </g>
  <path d="M100 14L114 12C118 12 120 16 118 22L109 41L95 35Z" fill="${p.upperHi}"/>
  <path d="M101 17L113 15" stroke="${p.accent}" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M34 37L27 22C26 19 29 17 32 19L43 33Z" fill="${p.accent}"/>
  <path d="M104 31C130 44 156 58 178 66" fill="none" stroke="#000" stroke-opacity=".22" stroke-width="7" stroke-linecap="round"/>
  ${eyelets.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.4" fill="${p.collar}" stroke="#C0C7D0" stroke-width=".9"/>`).join("")}
  <path d="${laces}" fill="none" stroke="#000" stroke-opacity=".28" stroke-width="3.6" stroke-linecap="round" transform="translate(.6 1.2)"/>
  <path d="${laces}" fill="none" stroke="${p.lace}" stroke-width="2.8" stroke-linecap="round"/>
  <path d="M30 104C22 84 20 58 30 40C36 30 48 24 60 26C70 28 78 34 86 32C92 30 96 22 100 14L114 12C118 12 120 16 118 22C130 40 150 56 180 64C206 70 230 76 240 88C246 96 244 104 236 106" fill="none" stroke="#000" stroke-opacity=".35" stroke-width="1.1"/>
</svg>`;
}
