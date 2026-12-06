/* <TraxMascot mood="..." /> — Hooptrax's living basketball mascot (Hardwood Classic character sheet):
   pebbled leather ball head, forest-green & cream sweatband, wristbands, #23 jersey, green/cream high-tops.

     traxSvg(mood, { size, title })   → SVG markup (animated with CSS keyframes in base.css; reduced-motion aware)
     traxPop(mood, message)           → floating speech card (referee: cap fail / arcade miss; hype: trade pass,
                                        A+ draft steal, arcade streak — with court-spark particles)

   Moods: referee (whistle + striped shirt), coach (clipboard + varsity jacket), dribble (low crossover; loading /
   empty states), hype (soaring dunk), detective (trench coat + magnifying glass; Arcade hero). */

const C = { ball: "#D95D24", ballDk: "#A8431A", seam: "#3A1A0C", green: "#1B4332", green2: "#245A43", cream: "#F6F3EB", ink: "#132238", white: "#FFFFFF", sock: "#F3EFE6", tan: "#B98B55", tanDk: "#8A6236", brown: "#6B4A2B" };
let n = 0;

const head = (id, { hat = false } = {}) => `
  <g class="tx-head">
    <circle cx="100" cy="62" r="44" fill="${C.ball}"/>
    <circle cx="100" cy="62" r="44" fill="url(#${id}p)"/>
    <circle cx="100" cy="62" r="44" fill="url(#${id}s)"/>
    <g fill="none" stroke="${C.seam}" stroke-width="2" opacity=".55" clip-path="url(#${id}h)"><path d="M66 30c10 18 10 46 0 64"/><path d="M134 30c-10 18-10 46 0 64"/><path d="M56 70h88"/></g>
    ${hat ? "" : `<g clip-path="url(#${id}h)"><rect x="50" y="24" width="100" height="17" fill="${C.green}"/><rect x="50" y="29.5" width="100" height="5.5" fill="${C.cream}"/></g>`}
    <path d="M73 50 92 57" stroke="${C.ink}" stroke-width="5" stroke-linecap="round"/><path d="M127 50 108 57" stroke="${C.ink}" stroke-width="5" stroke-linecap="round"/>
    <g class="tx-eyes"><ellipse cx="84" cy="66" rx="9.5" ry="10.5" fill="${C.white}"/><ellipse cx="116" cy="66" rx="9.5" ry="10.5" fill="${C.white}"/>
      <circle class="tx-pupil" cx="86.5" cy="67.5" r="4.8" fill="${C.ink}"/><circle class="tx-pupil" cx="113.5" cy="67.5" r="4.8" fill="${C.ink}"/>
      <circle cx="88" cy="66" r="1.4" fill="#fff"/><circle cx="115" cy="66" r="1.4" fill="#fff"/></g>
  </g>`;
const grin = `<path d="M84 85q16 14 32 0z" fill="${C.white}" stroke="${C.ink}" stroke-width="2.6" stroke-linejoin="round"/>`;
const smirk = `<path d="M86 87q14 8 28-2" fill="none" stroke="${C.ink}" stroke-width="3" stroke-linecap="round"/>`;
const shout = `<path d="M86 83q14 22 28 0z" fill="#7A1F12" stroke="${C.ink}" stroke-width="2.6" stroke-linejoin="round"/><path d="M89 85h22" stroke="#fff" stroke-width="3"/>`;
const arm = (d, color = C.ball) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>`;
const hand = (x, y, r = 8.5) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${C.ball}" stroke="${C.ballDk}" stroke-width="1.2"/>`;
const band = (x, y, rot = 0) => `<g transform="rotate(${rot} ${x} ${y})"><rect x="${x - 8}" y="${y - 5}" width="16" height="10" rx="3" fill="${C.green}"/><rect x="${x - 8}" y="${y - 1.4}" width="16" height="2.8" fill="${C.cream}"/></g>`;
const jersey = (fill = C.green, trim = C.cream, num = true) => `
  <path d="M70 104q8-4 12 4q18 10 36 0q4-8 12-4l2 66H68z" fill="${fill}"/>
  <path d="M82 108q18 12 36 0" fill="none" stroke="${trim}" stroke-width="3.5"/>
  <path d="M70 104q-2 10 0 20M130 104q2 10 0 20" fill="none" stroke="${trim}" stroke-width="3"/>
  ${num ? `<text x="100" y="152" text-anchor="middle" font-family="SF Pro Display,Arial Black,Arial,sans-serif" font-style="italic" font-weight="900" font-size="28" fill="${trim}" stroke="${fill === C.green ? C.green : "none"}" stroke-width=".5">23</text>` : ""}`;
const shorts = `<path d="M67 168h66l3 34h-29l-7-12-7 12H64z" fill="${C.green}"/><path d="M67 170h66" stroke="${C.cream}" stroke-width="4"/><path d="M64 199l3-29M136 199l-3-29" stroke="${C.cream}" stroke-width="3"/>`;
const legs = (l = "M84 200v22", r = "M116 200v22") => `${arm(l)}${arm(r)}`;
const shoe = (x, y, flip = false) => `<g transform="translate(${x} ${y}) ${flip ? "scale(-1 1)" : ""}">
    <rect x="-8" y="-6" width="16" height="10" rx="3" fill="${C.sock}"/>
    <path d="M-10 2h18q4 0 6 6l10 4q6 2 6 8v2H-12v-12q0-8 2-8z" fill="${C.green}"/>
    <path d="M-12 18h40v5q0 3-3 3H-9q-3 0-3-3z" fill="${C.cream}"/>
    <path d="M-4 9l14 6" stroke="${C.cream}" stroke-width="3.2" stroke-linecap="round"/>
    <path d="M-10 4h16" stroke="${C.cream}" stroke-width="2"/></g>`;
const ball = (cx, cy, r = 15, cls = "") => `<g class="${cls}"><circle cx="${cx}" cy="${cy}" r="${r}" fill="${C.ball}" stroke="${C.ballDk}" stroke-width="1.2"/>
  <g fill="none" stroke="${C.seam}" stroke-width="1.6" opacity=".7"><path d="M${cx} ${cy - r}v${2 * r}"/><path d="M${cx - r} ${cy}h${2 * r}"/><path d="M${cx - r * 0.7} ${cy - r * 0.7}q${r * 0.5} ${r * 0.7} 0 ${r * 1.4}"/><path d="M${cx + r * 0.7} ${cy - r * 0.7}q${-r * 0.5} ${r * 0.7} 0 ${r * 1.4}"/></g></g>`;

const POSES = {
  referee: () => `
    <g class="tx-body">${legs()}${shoe(84, 226)}${shoe(116, 226, true)}${shorts}
      <path d="M70 104q8-4 12 4q18 10 36 0q4-8 12-4l2 66H68z" fill="#fff"/>
      <g clip-path="url(#ID-torso)">${[0, 1, 2, 3, 4, 5].map((i) => `<rect x="${72 + i * 12}" y="100" width="6" height="72" fill="#111"/>`).join("")}</g>
      <path d="M82 108q18 12 36 0" fill="none" stroke="#111" stroke-width="3.5"/>
      ${arm("M72 112q-16 20-4 40")}${hand(70, 156)}${band(66, 140, 70)}
      ${arm("M128 112q22 8 0 -14")}${band(136, 108, -40)}</g>
    ${head("ID")}${smirk}
    <g class="tx-whistle"><path d="M100 92q-10 12-14 30" fill="none" stroke="#111" stroke-width="1.6"/><rect x="99" y="86" width="20" height="11" rx="5.5" fill="#2B2B2B"/><circle cx="119" cy="91.5" r="6.5" fill="#2B2B2B"/><rect x="102" y="88" width="6" height="3" rx="1.5" fill="#777"/></g>
    ${hand(122, 96)}
    <g class="tx-fx" stroke="${C.ball}" stroke-width="3.5" stroke-linecap="round"><path d="M140 72l12-8"/><path d="M144 86l16-1"/><path d="M140 100l12 7"/></g>`,
  coach: () => `
    <g class="tx-body">${legs()}${shoe(84, 226)}${shoe(116, 226, true)}${shorts}${jersey()}
      <path d="M68 104q-6 30 0 66h10V112zM132 104q6 30 0 66h-10V112z" fill="${C.green2}"/><path d="M68 104l10 8M132 104l-10 8" stroke="${C.cream}" stroke-width="2"/>
      <g class="tx-clip"><rect x="20" y="112" width="40" height="52" rx="4" fill="#8B5A2B"/><rect x="24" y="118" width="32" height="42" rx="2" fill="${C.cream}"/>
        <rect x="32" y="108" width="16" height="7" rx="2" fill="#9AA3AD"/><g fill="none" stroke="${C.ink}" stroke-width="1.3" opacity=".8"><path d="M40 118v42"/><circle cx="40" cy="139" r="5"/><path d="M28 128l4 4m0-4-4 4"/><path d="M47 146l4 4m0-4-4 4"/><path d="M31 150q6-8 14-16" stroke="${C.ball}"/></g></g>
      ${arm("M72 112q-12 14-14 30", C.cream)}${hand(56, 146)}${band(60, 134, 60)}
      <g class="tx-point">${arm("M128 112q14 4 24 -8", C.cream)}${hand(156, 101, 8)}<path d="M160 98l12-8" stroke="${C.ball}" stroke-width="6" stroke-linecap="round"/>${band(146, 106, -30)}</g></g>
    ${head("ID")}${grin}`,
  dribble: () => `
    <g class="tx-body">${legs("M82 200q-12 10-14 22", "M118 200q12 10 14 22")}${shoe(68, 226)}${shoe(132, 226, true)}${shorts}${jersey()}
      ${arm("M72 112q-18 10-20 30")}${hand(52, 146)}${band(56, 132, 70)}
      ${arm("M128 112q20 16 24 44")}${hand(152, 160)}${band(148, 146, -70)}</g>
    ${ball(152, 188, 15, "tx-ball")}
    <ellipse class="tx-shadow" cx="152" cy="250" rx="14" ry="3" fill="#000" opacity=".18"/>
    ${head("ID")}${grin}`,
  hype: () => `
    <g class="tx-sparks">${[[30, 40], [170, 30], [20, 120], [182, 110], [60, 10], [150, 190]].map(([x, y], i) => `<path class="sp sp${i}" d="M${x} ${y - 7}l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="${i % 2 ? C.ball : "#F2B33D"}"/>`).join("")}</g>
    <g class="tx-fig">
      <g class="tx-body">${legs("M84 200q-10 6-4 20", "M116 200q16 0 24 14")}${shoe(82, 224)}${shoe(142, 220, true)}${shorts}${jersey()}
        ${arm("M72 112q-22 4-30 24")}${hand(40, 140)}${band(48, 128, 60)}
        ${arm("M128 108q10-30 12-62")}${band(136, 70, 0)}${hand(140, 40)}</g>
      ${ball(146, 20, 16)}
      ${head("ID")}${shout}</g>`,
  detective: () => `
    <g class="tx-body">${legs()}${shoe(84, 226)}${shoe(116, 226, true)}
      <path d="M66 104q8-6 16 2q18 10 36 0q8-8 16-2l8 104H58z" fill="${C.tan}"/>
      <path d="M100 116v90" stroke="${C.tanDk}" stroke-width="2"/><path d="M82 108l18 22 18-22" fill="none" stroke="${C.tanDk}" stroke-width="3"/>
      <circle cx="93" cy="140" r="2.4" fill="${C.tanDk}"/><circle cx="93" cy="160" r="2.4" fill="${C.tanDk}"/><path d="M60 170h80" stroke="${C.tanDk}" stroke-width="5"/>
      ${arm("M70 112q-12 20-6 44", C.tan)}${hand(64, 160)}
</g>
    ${head("ID", { hat: true })}${smirk}
      <g class="tx-glass">${arm("M130 112q20 2 22 -20", C.tan)}${hand(150, 90)}<path d="M146 92l-10-12" stroke="${C.brown}" stroke-width="7" stroke-linecap="round"/>
        <circle cx="124" cy="66" r="19" fill="#CFE6F2" fill-opacity=".35" stroke="#C9A227" stroke-width="5"/><path d="M114 58q6-6 12-5" stroke="#fff" stroke-width="3" stroke-linecap="round" fill="none"/></g>
    <g class="tx-hat"><path d="M56 46q2-30 44-34q42 4 44 34q-44-10-88 0z" fill="${C.tanDk}"/><path d="M60 44q40-9 80 0" stroke="#5C3F22" stroke-width="3" fill="none"/>
      <path d="M70 30q30-14 60 0M66 38q34-12 68 0" stroke="#5C3F22" stroke-width="1.6" fill="none" opacity=".6"/><path d="M98 13q2-6 6 0" stroke="#5C3F22" stroke-width="3" fill="none"/></g>`,
};
export const MOODS = Object.keys(POSES);

/** SVG markup for Trax in a mood. */
export function traxSvg(mood = "dribble", { size = "6rem", title = null, cls = "" } = {}) {
  const m = POSES[mood] ? mood : "dribble", id = `trx${++n}`;
  const body = POSES[m]().replaceAll("ID", id);
  return `<svg class="trax trax-${m} ${cls}" viewBox="0 -12 200 272" style="width:${size};height:auto" ${title ? `role="img" aria-label="${title}"` : 'aria-hidden="true"'}>
  <defs>
    <pattern id="${id}p" width="4" height="4" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".8" fill="#000" opacity=".14"/></pattern>
    <radialGradient id="${id}s" cx="36%" cy="30%" r="80%"><stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".25"/></radialGradient>
    <clipPath id="${id}h"><circle cx="100" cy="62" r="44"/></clipPath>
    <clipPath id="${id}-torso"><path d="M70 104q8-4 12 4q18 10 36 0q4-8 12-4l2 66H68z"/></clipPath>
  </defs>
  <ellipse cx="100" cy="252" rx="46" ry="5" fill="#000" opacity=".12"/>
  ${body}
</svg>`;
}

/** Floating Trax reaction card (auto-dismiss). referee/hype are the common ones. */
export function traxPop(mood, message, { ms = 2600 } = {}) {
  if (typeof document === "undefined") return;
  document.querySelector(".trax-pop")?.remove();
  const el = document.createElement("div");
  el.className = `trax-pop trax-pop-${mood}`; el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite");
  el.innerHTML = `${traxSvg(mood, { size: "4.4rem" })}<p>${String(message).replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c])}</p>`;
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add("on"));
  setTimeout(() => { el.classList.remove("on"); setTimeout(() => el.remove(), 400); }, ms);
}

/** Loading / empty state: dribbling Trax + a line of text. */
export const traxLoading = (text = "Loading…", size = "4.5rem") => `<div class="trax-state">${traxSvg("dribble", { size })}<span>${text}</span></div>`;
