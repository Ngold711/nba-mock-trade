// Hooptrax brand ("Hardwood Classic"): <HooptraxLogo /> emblem — a bold italic "H" with three forward speed-tracks
// ("Trax") slicing into a pebbled Heritage Leather Orange basketball — plus the italic two-tone wordmark and the
// HooptraxWatermark used in the footer, sheets and share outputs. Colors come from CSS custom properties so the
// same markup works on cream, navy and forest-green surfaces:
//   --logo-h (letter), --logo-edge (letter outline), --logo-ball, --logo-seam, --logo-t1/t2/t3 (tracks).

export const SITE = "Hooptrax";
export const SITE_URL = "https://nba-mock-trade.onrender.com";

let uid = 0;
/** Emblem artwork (viewBox 0 0 112 64). `fixed` bakes in colors (for PNG/canvas exports where CSS vars don't exist). */
export function emblemSvg({ cls = "htx-mark", fixed = null, label = null } = {}) {
  const id = `htxp${++uid}`;
  const c = fixed || {};
  const v = (name, fb) => (c[name] ? c[name] : `var(--logo-${name},${fb})`);
  return `<svg class="${cls}" viewBox="0 0 112 64" fill="none" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}>
  <defs>
    <pattern id="${id}" width="3.2" height="3.2" patternUnits="userSpaceOnUse"><circle cx="1.6" cy="1.6" r="0.55" fill="#000" opacity=".16"/></pattern>
    <clipPath id="${id}c"><circle cx="85" cy="31" r="24"/></clipPath>
    <radialGradient id="${id}g" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".22"/></radialGradient>
  </defs>
  <g style="fill:${v("ball", "#D95D24")}"><circle cx="85" cy="31" r="24"/></g>
  <circle cx="85" cy="31" r="24" fill="url(#${id})"/>
  <circle cx="85" cy="31" r="24" fill="url(#${id}g)"/>
  <g clip-path="url(#${id}c)" fill="none" style="stroke:${v("seam", "#3A1A0C")}" stroke-width="2.1" stroke-linecap="round" opacity=".85">
    <path d="M85 7v48"/><path d="M61 31h48"/>
    <path d="M68 13a25 25 0 0 1 0 36"/><path d="M102 13a25 25 0 0 0 0 36"/>
  </g>
  <g style="fill:${v("t1", "#D95D24")}"><path d="M2 17.5 40 15.2 39 20.6 6 20.2Z"/></g>
  <g style="fill:${v("t2", "#1B4332")}"><path d="M0 29.4 37.5 27.4 36.5 32.8 3.5 32.2Z"/></g>
  <g style="fill:${v("t3", "#132238")}"><path d="M4 41.4 35 39.6 34 45 7.5 44.2Z"/></g>
  <g transform="skewX(-14) translate(14 0)" style="fill:${v("h", "#1B4332")};stroke:${v("edge", "#F6F3EB")}" stroke-width="3.2" stroke-linejoin="round" paint-order="stroke">
    <path d="M28 8h13.5l-0.2 17.5h14.4L55.9 8h13.5l-0.6 48H55.3l0.2-18.6H41.1L40.9 56H27.4Z"/>
  </g>
</svg>`;
}

/** The emblem (same artwork as public/logo.svg). */
export const logoMark = (cls = "htx-mark") => emblemSvg({ cls });

/** Italic wordmark: Hoop (forest) + trax (navy) on light; warm cream on dark / green surfaces. */
export const wordmark = () => `<span class="htx-word"><span class="hoop">Hoop</span><span class="trax">trax</span></span>`;

/** <HooptraxLogo /> — emblem + wordmark lockup. */
export const HooptraxLogo = ({ cls = "htx-logo" } = {}) => `<span class="${cls}">${logoMark("htx-logo-mark")}${wordmark()}</span>`;

/** <HooptraxWatermark /> — [Icon] Hooptrax */
export function HooptraxWatermark({ link = true } = {}) {
  const inner = `${logoMark("htx-wm-mark")}<span>${SITE}</span>`;
  return link
    ? `<a class="htx-wm" href="${SITE_URL}" target="_blank" rel="noopener" aria-label="Hooptrax (opens nba-mock-trade.onrender.com)">${inner}</a>`
    : `<span class="htx-wm">${inner}</span>`;
}

/** Path for canvas renderers (share cards). */
export const LOGO_SVG_URL = "public/logo.svg";
