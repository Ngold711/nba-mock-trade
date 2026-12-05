// Community Feed: public mock trades and mock drafts from every Hooptrax member. Guests can browse; upvotes
// need a free account. Mounted as the "Feed" view on the Live page (live.html#feed).
import { account, itemBody, openHref, openLabel, counterHref, logoImg, ago } from "./account.js";
import { esc } from "./avatar.js";

const FILTERS = [["all", "All"], ["trade", "Trades"], ["draft", "Mock Drafts"], ["tierlist", "Tier Lists"], ["arcade", "Arcade"], ["top", "Top Upvoted"]];

export function startFeed(el) {
  let filter = "all", items = [], next = 0, loading = false, alive = true, error = "";
  el.innerHTML = `<div class="feed-filters" role="tablist" aria-label="Filter posts">${FILTERS.map(([k, l]) => `<button class="press" type="button" role="tab" data-f="${k}" aria-selected="${k === filter}">${l}</button>`).join("")}</div>
    <div class="feed-list" aria-live="polite"></div>
    <button class="btn ghost press feed-more" type="button" hidden>Load more</button>`;
  const list = el.querySelector(".feed-list"), more = el.querySelector(".feed-more");

  const threads = new Map();                                // post id → { open, comments, replyTo }
  const card = (it) => `<article class="post" data-id="${esc(it.id)}">
      <header class="post-head">${it.favoriteTeam ? logoImg(it.favoriteTeam, "1.6rem") : '<span class="acct-dot">@</span>'}
        <span class="post-by"><button class="link post-user" type="button" data-user="${esc(it.username)}"><b>@${esc(it.username)}</b></button><small>${esc(ago(it.createdAt))}${it.parentId ? " · <span class=\"post-counter\">↪ Counter</span>" : ""}</small></span>
        <span class="it-type ${it.type}">${it.type === "trade" ? "Trade" : it.type === "tierlist" ? "Tier List" : it.type === "arcade" ? "Arcade" : "Mock Draft"}</span></header>
      <div class="post-badges" data-badges hidden></div>
      ${it.title ? `<h4 class="post-title">${esc(it.title)}</h4>` : ""}
      ${itemBody(it)}
      <footer class="post-foot">
        <span class="votes"><button class="vote press" type="button" data-vote="1" aria-pressed="${it.myVote === 1}" aria-label="Upvote">▲ <span class="num">${it.likesCount}</span></button><button class="vote down press" type="button" data-vote="-1" aria-pressed="${it.myVote === -1}" aria-label="Downvote">▼ <span class="num">${it.downsCount || 0}</span></button></span>
        <button class="vote press" type="button" data-comments aria-expanded="${!!threads.get(it.id)?.open}">💬 <span class="num">${it.comments || 0}</span></button>
        ${counterHref(it) ? `<a class="btn ghost press post-open" href="${esc(counterHref(it))}">${it.type === "trade" ? "Counter Trade" : "Remix Draft"}</a>` : ""}
        <button class="vote press" type="button" data-share aria-label="Copy share link">↗</button>
        <a class="btn ghost press post-open" href="${esc(openHref(it))}">${openLabel(it)} →</a>
      </footer><div class="post-thread" data-thread ${threads.get(it.id)?.open ? "" : "hidden"}>${threadHtml(it.id)}</div></article>`;
  const threadHtml = (id) => {
    const t = threads.get(id); if (!t?.open) return "";
    if (!t.comments) return `<div class="empty">Loading comments…</div>`;
    const top = t.comments.filter((c) => !c.parentId), kids = (pid) => t.comments.filter((c) => c.parentId === pid);
    const row = (c, reply) => `<li class="cm${reply ? " reply" : ""}"><b>@${esc(c.username)}</b> <span>${c.deleted ? "<i>deleted</i>" : esc(c.body)}</span>
      <small>${esc(ago(c.createdAt))}${!reply && !c.deleted ? ` · <button class="link" type="button" data-reply="${esc(c.id)}">Reply</button>` : ""}${account.user?.id === c.userId && !c.deleted ? ` · <button class="link" type="button" data-cdel="${esc(c.id)}">Delete</button>` : ""}</small></li>`;
    return `<ul class="cm-list">${top.map((c) => row(c, false) + kids(c.id).map((k) => row(k, true)).join("")).join("") || `<li class="cm-empty">No comments yet.</li>`}</ul>
      <form class="cm-form" data-cform><input name="body" maxlength="500" placeholder="${t.replyTo ? "Reply…" : "Add a comment…"}" autocomplete="off" /><button class="btn primary press" type="submit">Post</button></form>${t.err ? `<p class="cm-err">${esc(t.err)}</p>` : ""}`;
  };
  const repaintThread = (id) => { const el = list.querySelector(`[data-id="${CSS.escape(id)}"] [data-thread]`); if (el) { el.hidden = !threads.get(id)?.open; el.innerHTML = threadHtml(id); } };
  async function openThread(id) {
    const t = threads.get(id) || { open: false }; t.open = !t.open; threads.set(id, t); repaintThread(id);
    if (t.open) { const j = await fetch(`/api/comments?target=item:${encodeURIComponent(id)}`).then((r) => r.json()).catch(() => null); t.comments = j?.data?.comments || []; repaintThread(id); }
  }
  const paint = () => {
    if (!alive) return;
    el.querySelectorAll("[data-f]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.f === filter)));
    list.innerHTML = error ? `<div class="empty">${esc(error)}</div>`
      : items.length ? items.map(card).join("")
      : loading ? `<div class="empty">Loading posts…</div>`
      : `<div class="empty feed-empty"><b>No posts yet.</b><span>Build a trade or a mock draft and tap 🌎 Save &amp; Post to start the feed.</span><a class="btn primary press" href="index.html">Open the Trade Machine</a></div>`;
    more.hidden = next == null || !items.length;
  };
  async function load(reset = false) {
    if (loading) return;
    loading = true; error = "";
    if (reset) { items = []; next = 0; }
    paint();
    const qs = new URLSearchParams({ offset: String(next || 0) });
    if (filter === "trade" || filter === "draft" || filter === "tierlist" || filter === "arcade") qs.set("type", filter);
    if (filter === "top") qs.set("sort", "top");
    try {
      const r = await fetch(`/api/feed?${qs}`, { credentials: "same-origin" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Feed unavailable");
      items = [...items, ...j.data.items]; next = j.data.next;
    } catch (e) { error = `Couldn't load the feed: ${e.message}`; }
    loading = false; paint();
  }
  el.addEventListener("click", (e) => {
    const f = e.target.closest("[data-f]");
    if (f && f.dataset.f !== filter) { filter = f.dataset.f; load(true); return; }
    if (e.target.closest(".feed-more")) { load(); return; }
    const post = e.target.closest("[data-id]"), id = post?.dataset.id;
    const v = e.target.closest("[data-vote]");
    if (v && id) {
      account.requireAuth(async () => {
        const it = items.find((x) => x.id === id); if (!it) return;
        const want = +v.dataset.vote, value = it.myVote === want ? 0 : want;          // tap again to clear
        try {
          const r = await fetch(`/api/items/${encodeURIComponent(id)}/vote`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ value }) });
          const j = await r.json(); if (!r.ok) throw new Error(j.error);
          Object.assign(it, { myVote: j.data.myVote, likesCount: j.data.likesCount, downsCount: j.data.downsCount, likedByMe: j.data.myVote === 1 });
          post.querySelectorAll("[data-vote]").forEach((b) => { b.setAttribute("aria-pressed", String(+b.dataset.vote === it.myVote)); b.querySelector(".num").textContent = +b.dataset.vote === 1 ? it.likesCount : it.downsCount; });
        } catch {}
      }, "Create a free Hooptrax account to vote on posts");
      return;
    }
    if (e.target.closest("[data-comments]") && id) { openThread(id); return; }
    const sh = e.target.closest("[data-share]");
    if (sh && id) { const url = `${location.origin}/p/${id}`; (navigator.share ? navigator.share({ url }) : navigator.clipboard.writeText(url)).then(() => { sh.textContent = "✓"; setTimeout(() => { sh.textContent = "↗"; }, 1500); }).catch(() => {}); return; }
    const rp = e.target.closest("[data-reply]"); if (rp && id) { const t = threads.get(id); t.replyTo = rp.dataset.reply; repaintThread(id); post.querySelector("[data-cform] input")?.focus(); return; }
    const del = e.target.closest("[data-cdel]");
    if (del && id) { fetch(`/api/comments/${encodeURIComponent(del.dataset.cdel)}/delete`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then(() => { const t = threads.get(id); t.comments = t.comments.map((c) => (c.id === del.dataset.cdel ? { ...c, deleted: true, body: "" } : c)); repaintThread(id); }); return; }
    const u = e.target.closest("[data-user]");
    if (u && post) {
      const box = post.querySelector("[data-badges]");
      if (!box.hidden) { box.hidden = true; return; }
      fetch(`/api/users/${encodeURIComponent(u.dataset.user)}`).then((r) => r.json()).then((j) => {
        const d = j.data; if (!d) return;
        box.innerHTML = `${d.user.favoriteTeam ? `<span class="bdg">${logoImg(d.user.favoriteTeam, "1rem")} ${esc(d.user.favoriteTeam)} fan</span>` : ""}${d.user.displayName ? `<span class="bdg">${esc(d.user.displayName)}</span>` : ""}
          <span class="bdg">🔥 ${d.badges.dailyStreak}-day arcade streak</span>${d.badges.bestGrid != null ? `<span class="bdg">HoopGrids best ${d.badges.bestGrid}</span>` : ""}${d.badges.bestDeepBench != null ? `<span class="bdg">Deep Bench best ${d.badges.bestDeepBench}/700</span>` : ""}`;
        box.hidden = false;
      }).catch(() => {});
    }
  });
  el.addEventListener("submit", (e) => {
    if (!e.target.matches("[data-cform]")) return;
    e.preventDefault();
    const id = e.target.closest("[data-id]").dataset.id, input = e.target.querySelector("input"), t = threads.get(id);
    account.requireAuth(async () => {
      const r = await fetch("/api/comments", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ target: `item:${id}`, body: input.value, parentId: t.replyTo || null }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { t.err = j.error || "Couldn't post"; repaintThread(id); return; }
      t.err = ""; t.replyTo = null; t.comments.push(j.data.comment);
      const it = items.find((x) => x.id === id); if (it) { it.comments = (it.comments || 0) + 1; const n = list.querySelector(`[data-id="${CSS.escape(id)}"] [data-comments] .num`); if (n) n.textContent = it.comments; }
      repaintThread(id);
    }, "Create a free Hooptrax account to comment");
  });
  const off = account.onChange(() => load(true));          // sign in / out → refresh "▲ liked by me"
  load(true);
  return () => { alive = false; off(); };
}
