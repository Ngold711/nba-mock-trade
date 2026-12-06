// First-paint data: the server inlines it into hub pages (<script id="boot-data">); localStorage keeps the last good copy.
let inline = null;
try { inline = JSON.parse(document.getElementById("boot-data")?.textContent || "{}"); } catch { inline = {}; }
const LS = (k) => { try { return JSON.parse(localStorage.getItem(`htx:boot:${k}`) || "null"); } catch { return null; } };
/** inline (fresh from the server) → cached → fallback */
export const bootData = (key, fallback = null) => inline?.[key] || LS(key) || fallback;
export const remember = (key, value) => { if (!value) return; try { localStorage.setItem(`htx:boot:${key}`, JSON.stringify(value)); } catch {} };
