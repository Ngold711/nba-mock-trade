// "Continue with Google": OAuth 2.0 authorization-code flow, no extra dependencies.
// Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, APP_URL (e.g. https://nba-mock-trade.onrender.com). Redirect URI: ${APP_URL}/api/auth/google/callback
import { randomBytes } from "node:crypto";

/** Env values pasted into a dashboard often carry a trailing newline or spaces ("%0A" in the redirect_uri → redirect_uri_mismatch). */
export const cleanEnv = (v) => String(v ?? "").trim().replace(/\/+$/, "");
export const googleConfig = (env = process.env) => {
  const id = cleanEnv(env.GOOGLE_CLIENT_ID), secret = cleanEnv(env.GOOGLE_CLIENT_SECRET), app = cleanEnv(env.APP_URL);
  return id && secret && /^https?:\/\//.test(app) ? { id, secret, app, redirect: `${app}/api/auth/google/callback` } : null;
};
export const STATE_COOKIE = "htx_oauth";
/** Start: { url, cookie } — the state nonce (and where to return) rides in a short-lived HttpOnly cookie. */
export function googleStart(cfg, next = "/live.html", secure = true) {
  const state = randomBytes(18).toString("base64url");
  const safeNext = /^\/[A-Za-z0-9._\-/?=&#%]*$/.test(next) && !next.startsWith("//") ? next : "/live.html";
  const url = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: cfg.id, redirect_uri: cfg.redirect, response_type: "code",
    scope: "openid email profile", state, prompt: "select_account", access_type: "online" });
  const cookie = [`${STATE_COOKIE}=${encodeURIComponent(`${state}|${safeNext}`)}`, "Path=/api/auth/google", "HttpOnly", "SameSite=Lax", "Max-Age=600", ...(secure ? ["Secure"] : [])].join("; ");
  return { url, cookie, state };
}
/** Callback: check state, exchange the code (server-side, with the secret), read the verified profile. */
export async function googleFinish(cfg, { code, state, cookieValue }, fetchImpl = globalThis.fetch) {
  const [want, next = "/live.html"] = decodeURIComponent(cookieValue || "").split("|");
  if (!code || !state || !want || state !== want) throw new Error("state");
  const tok = await fetchImpl("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: cfg.id, client_secret: cfg.secret, redirect_uri: cfg.redirect, grant_type: "authorization_code" }), signal: AbortSignal.timeout(8000) });
  const t = await tok.json().catch(() => ({}));
  if (!tok.ok || !t.access_token) throw new Error("token");
  const ui = await fetchImpl("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(8000) });
  const p = await ui.json().catch(() => ({}));
  if (!ui.ok || !p.sub || !p.email || p.email_verified === false) throw new Error("profile");
  return { profile: { sub: String(p.sub), email: String(p.email).toLowerCase(), name: String(p.name || "").slice(0, 40), picture: /^https:\/\//.test(p.picture || "") ? p.picture : null }, next };
}
/** A unique @handle from the Google name / email ("Jalen Brunson" → jalenbrunson, jalenbrunson2, …). */
export async function makeHandle(profile, taken) {
  const base = (String(profile.name || profile.email.split("@")[0]).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9_]+/g, "").slice(0, 16) || "hooper").padEnd(3, "0");
  for (let i = 0; i < 50; i++) { const h = i === 0 ? base : `${base.slice(0, 16)}${i + 1}`; if (!(await taken(h))) return h; }
  return `${base.slice(0, 12)}${randomBytes(3).toString("hex")}`;
}
