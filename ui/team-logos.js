// Official, current NBA team logos everywhere. A classic script loaded in every page's <head>: any ESPN team-logo image
// on the page (from ESPN's feeds or our own links) is switched to the NBA's own logo file on cdn.nba.com (primary mark,
// light or dark version to match the theme). If the official file fails to load, the image goes back to the ESPN logo.
// Images drawn onto canvases (crossorigin set) are left alone.
(function () {
  if (window.__htxLogos) return;
  window.__htxLogos = true;
  var ID = { atl: 37, bos: 38, cle: 39, no: 40, nop: 40, chi: 41, dal: 42, den: 43, gs: 44, gsw: 44, hou: 45, lac: 46, lal: 47, mia: 48, mil: 49, min: 50,
    bkn: 51, ny: 52, nyk: 52, orl: 53, ind: 54, phi: 55, phx: 56, por: 57, sac: 58, sa: 59, sas: 59, okc: 60, tor: 61, utah: 62, uta: 62, mem: 63,
    wsh: 64, was: 64, det: 65, cha: 66 };
  var RE = /^https?:\/\/a\.espncdn\.com\/(?:combiner\/i\?img=\/)?i\/teamlogos\/nba\/500(?:-dark)?\/(?:scoreboard\/)?([a-z]+)\.png/i;
  var ok = true;                                          // turned off if the official CDN can't be reached
  var dark = function () { return document.documentElement.getAttribute("data-theme") === "dark"; };
  function official(src) {
    var m = RE.exec(src || ""), id = m && ID[m[1].toLowerCase()];
    return id ? "https://cdn.nba.com/logos/nba/16106127" + id + "/primary/" + (dark() ? "D" : "L") + "/logo.svg" : null;
  }
  function fix(img) {
    if (!ok || img.hasAttribute("crossorigin") || img.hasAttribute("data-logo-failed")) return;
    var orig = img.getAttribute("data-espn-logo") || img.getAttribute("src"), to = official(orig);
    if (!to || img.getAttribute("src") === to) return;
    if (!img.hasAttribute("data-espn-logo")) {
      img.setAttribute("data-espn-logo", orig);
      img.addEventListener("error", function back(e) {
        if (img.getAttribute("src") === img.getAttribute("data-espn-logo")) return;
        e.stopImmediatePropagation(); img.removeEventListener("error", back, true); img.setAttribute("data-logo-failed", "1"); img.src = img.getAttribute("data-espn-logo");
      }, true);
    }
    img.src = to;
  }
  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.tagName === "IMG") fix(root); else if (root.querySelectorAll) root.querySelectorAll("img").forEach(fix);
  }
  function revertAll() { document.querySelectorAll("img[data-espn-logo]").forEach(function (i) { i.src = i.getAttribute("data-espn-logo"); }); }
  // one probe: if the official CDN doesn't answer, keep ESPN's logos for this visit
  var probe = new Image();
  probe.onerror = function () { ok = false; revertAll(); };
  probe.src = "https://cdn.nba.com/logos/nba/1610612738/primary/L/logo.svg";
  new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      var m = muts[i];
      if (m.type === "attributes") { if (m.target === document.documentElement) { if (ok) document.querySelectorAll("img[data-espn-logo]").forEach(fix); } else fix(m.target); }
      else for (var j = 0; j < m.addedNodes.length; j++) scan(m.addedNodes[j]);
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "data-theme"] });
  if (document.readyState !== "loading") scan(document.body); else document.addEventListener("DOMContentLoaded", function () { scan(document.body); });
})();
