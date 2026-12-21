// Client-side stale-while-revalidate for Hooptrax's public API reads. A classic script loaded first in every page's
// <head>, so every fetch() made by the page and its modules goes through it.
//  • Anonymous GET /api/* reads (and nba_history.json) are kept in memory + localStorage. A copy younger than the
//    route's freshness window is returned with no network at all; an older copy is returned at once and refreshed in
//    the background, so switching between Live, GM Lab, NBA Wikipedia and Arcade paints immediately.
//  • Every GET /api request (cached or not) gets a 6 s timeout. A 503 "warming" answer is retried once; if the network
//    fails, the last good copy (any age, up to 24 h) is used, else a JSON error response, so no section spins forever.
//  • Personal or interactive endpoints (auth, saved items, feed, comments, polls, games, chat) are never cached.
(function () {
  if (window.__htxFetchCache || typeof window.fetch !== "function") return;
  window.__htxFetchCache = true;
  var origFetch = window.fetch.bind(window);
  var TIMEOUT_MS = 6000, PREFIX = "htx:fc:", MAX_STORE_BYTES = 400 * 1024, MAX_STALE_MS = 24 * 3600e3;
  // path → freshness window (ms). Order matters: first match wins. Anything unmatched is not cached.
  var RULES = [
    [/^\/api\/(scoreboard|games\/\d+)$/, 15e3],
    [/^\/api\/(injuries|news|transactions|trending-trades|trade-rumors|standings-hub)$/, 60e3],
    [/^\/api\/(standings|players|team-stats|sos|lineups|starters|positions|league|teams|coaches|starts|award-leaders|featured-trade)$/, 120e3],
    [/^\/api\/(2k27-ratings|2k-ratings|alltime-positions|sneakers|front-offices|draft-prospects|intel\/narrative)$/, 300e3],
    [/^\/api\/(rosters|schedule|college)\/\w+$/, 120e3],
    [/^\/api\/(bio|career|honors)\/\d+$/, 600e3],
    [/^\/api\/players\/(\d{1,12}|x-[a-z0-9-]{2,40})\/full$/, 300e3],
    [/^\/api\/people\/[a-z0-9-]{3,40}$/, 300e3],
    [/^\/api\/players\/(search|directory|resolve)$/, 600e3],
    [/^\/api\/search$/, 600e3],
    [/^\/api\/arcade\/players$/, 600e3],
    [/^\/nba_history\.json$/, 600e3],
  ];
  var mem = new Map(), inflight = new Map(), firstPaint = new Set();

  function ruleFor(path) { for (var i = 0; i < RULES.length; i++) if (RULES[i][0].test(path)) return RULES[i][1]; return 0; }
  function readStore(key) {
    if (mem.has(key)) return mem.get(key);
    try { var v = JSON.parse(localStorage.getItem(PREFIX + key) || "null"); if (v && typeof v.b === "string") { mem.set(key, v); return v; } } catch (e) {}
    return null;
  }
  function evictOldest() {
    try {
      var entries = [];
      for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf(PREFIX) === 0) { try { entries.push([k, JSON.parse(localStorage.getItem(k)).t || 0]); } catch (e) { entries.push([k, 0]); } } }
      entries.sort(function (a, b) { return a[1] - b[1]; });
      entries.slice(0, Math.max(1, Math.ceil(entries.length / 3))).forEach(function (e) { localStorage.removeItem(e[0]); });
    } catch (e) {}
  }
  function writeStore(key, body) {
    var v = { t: Date.now(), b: body };
    mem.set(key, v);
    if (body.length > MAX_STORE_BYTES) return;                 // big payloads stay in memory for this page only
    try { localStorage.setItem(PREFIX + key, JSON.stringify(v)); }
    catch (e) { evictOldest(); try { localStorage.setItem(PREFIX + key, JSON.stringify(v)); } catch (e2) {} }
  }
  function respond(body, status, how) {
    if (how === "timeout") try { window.dispatchEvent(new CustomEvent("htx:loadfail")); } catch (e) {}   // the shell shows one Retry bar
    return new Response(body, { status: status, headers: { "content-type": "application/json; charset=utf-8", "x-client-cache": how } });
  }
  function timeoutSignal(callerSignal) {
    var ac = new AbortController(), timer = setTimeout(function () { ac.abort(new DOMException("Request timed out", "TimeoutError")); }, TIMEOUT_MS);
    if (callerSignal) { if (callerSignal.aborted) ac.abort(callerSignal.reason); else callerSignal.addEventListener("abort", function () { ac.abort(callerSignal.reason); }, { once: true }); }
    return { signal: ac.signal, done: function () { clearTimeout(timer); } };
  }
  /** Network GET with the 6 s budget; one retry after a 503 "warming" answer if time is left. */
  function network(url, init, callerSignal) {
    var started = Date.now(), t = timeoutSignal(callerSignal);
    var opts = Object.assign({}, init || {}, { signal: t.signal });
    function attempt() {
      return origFetch(url, opts).then(function (r) {
        if (r.status === 503 && Date.now() - started < TIMEOUT_MS - 2500) {
          return r.clone().json().catch(function () { return {}; }).then(function (j) {
            if (!j || !j.warming) return r;
            return new Promise(function (res) { setTimeout(res, 2000); }).then(attempt);
          });
        }
        return r;
      });
    }
    return attempt().finally(t.done);
  }
  /** Fetch from the network and store a 200 JSON body; resolves to the body text (or rejects). */
  function refresh(key, url, init) {
    if (inflight.has(key)) return inflight.get(key);
    var p = network(url, init).then(function (r) {
      if (r.status !== 200) return r.text().then(function (text) { throw Object.assign(new Error("HTTP " + r.status), { status: r.status, text: text }); });
      return r.text().then(function (text) { writeStore(key, text); return text; });
    }).finally(function () { inflight.delete(key); });
    inflight.set(key, p);
    return p;
  }

  window.fetch = function (input, init) {
    var method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    var href = typeof input === "string" ? input : input && input.url;
    var u; try { u = new URL(href, location.href); } catch (e) { return origFetch(input, init); }
    var isApi = u.origin === location.origin && (u.pathname.indexOf("/api/") === 0 || u.pathname === "/nba_history.json");
    if (!isApi || method !== "GET" || typeof input !== "string") {
      // still give same-origin API GETs the 6 s ceiling
      if (isApi && method === "GET") { var t0 = timeoutSignal(init && init.signal); return origFetch(input, Object.assign({}, init || {}, { signal: t0.signal })).finally(t0.done); }
      return origFetch(input, init);
    }
    var fresh = ruleFor(u.pathname), key = u.pathname + u.search, noStore = init && init.cache === "no-store";
    if (!fresh) {
      var t1 = timeoutSignal(init && init.signal);
      return origFetch(input, Object.assign({}, init || {}, { signal: t1.signal })).finally(t1.done)
        .catch(function (e) { if (init && init.signal && init.signal.aborted) throw e; return respond(JSON.stringify({ error: "This section took too long to load. Pull to refresh or try again." }), 504, "timeout"); });
    }
    var hit = readStore(key), age = hit ? Date.now() - hit.t : Infinity;
    if (hit && age < fresh) { firstPaint.add(key); return Promise.resolve(respond(hit.b, 200, "fresh")); }
    // no-store callers (the live pollers) get a stale copy only for their first read on this page (instant first paint);
    // their next polls go to the network
    var staleOk = !noStore || !firstPaint.has(key);
    firstPaint.add(key);
    if (hit && staleOk && age < MAX_STALE_MS) {
      refresh(key, u.href, init).catch(function () {});        // silent background update
      return Promise.resolve(respond(hit.b, 200, "stale"));
    }
    return refresh(key, u.href, init).then(function (text) { return respond(text, 200, "network"); }, function (err) {
      if (init && init.signal && init.signal.aborted) throw err;
      if (hit && age < MAX_STALE_MS) return respond(hit.b, 200, "fallback");
      if (err && err.status) return respond(err.text, err.status, "error");   // a real 4xx/5xx answer: the page shows its own message
      return respond(JSON.stringify({ error: "This section took too long to load. Pull to refresh or try again." }), 504, "timeout");
    });
  };
})();
