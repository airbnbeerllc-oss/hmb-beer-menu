/* HMB Beer Menu — live Beeradise tap board.
 * Reads the tap admin's public feed every 30 seconds. No other data source.
 * Settings come from the app (res/values/settings.xml) through the page address:
 *   index.html#api=<feed url>&rows=6&seconds=7&poll=30
 */
(function () {
  'use strict';

  // ── Settings ───────────────────────────────────────────────
  var params = {};
  location.hash.replace(/^#/, '').split('&').forEach(function (kv) {
    if (!kv) return;
    var i = kv.indexOf('=');
    var k = decodeURIComponent(i < 0 ? kv : kv.slice(0, i));
    params[k] = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1));
  });
  var API = params.api || 'https://hmb-taps.airbnbeerllc.workers.dev/api/taps';
  var ORIGIN = API.replace(/^(https?:\/\/[^\/]+).*$/, '$1');
  var ROWS = Math.round(clampNum(params.rows, 3, 12, 6));       // beers per page
  var PAGE_SECONDS = clampNum(params.seconds, 3, 120, 7);       // time on each page
  var POLL_SECONDS = clampNum(params.poll, 10, 600, 30);        // check for tap changes
  var TIMEZONE = 'America/Chicago';                             // clock is always Kenosha time
  var JUST_TAPPED_DAYS = 7;                                     // same rule as the tap admin
  var OFFLINE_AFTER_MS = 2.5 * 60e3;                            // show "Offline" after this long
  var DESIGN_ROW_H = 838 / 6;                                   // sizes were tuned at 6 per page
  var SIZE = clampNum(params.size, 50, 110, 100) / 100;         // shrink if the TV crops the edges

  var $ = function (id) { return document.getElementById(id); };
  var stage = $('stage'), boardEl = $('board'), tapsEl = $('taps'), emptyEl = $('empty'), pagerEl = $('pager');
  var statusEl = $('status'), progressBar = $('progress').firstElementChild;

  var data = null;         // last good feed
  var signature = '';      // detects real changes
  var lastOk = 0;
  var pageIndex = 0;
  var pageTimer = null;

  function clampNum(v, lo, hi, dflt) {
    var n = Number(v);
    return v !== '' && v != null && isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
  }
  function store(k, v) {
    try {
      if (arguments.length === 1) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch (e) { /* storage off: fine, just no offline copy */ }
    return null;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function initials(name) {
    var words = String(name || '').replace(/\b(brewing|brewery|brewers|beer|company|co\.?|the|and|&)\b/gi, ' ')
      .split(/[^A-Za-z0-9]+/).filter(Boolean);
    var all = String(name || '?').split(/[^A-Za-z0-9]+/).filter(Boolean);
    var src = words.length >= 2 || all.length < 2 ? (words.length ? words : all) : all;
    return (src.slice(0, 2).map(function (w) { return w[0]; }).join('') || '?').toUpperCase();
  }
  function timeText(d) {
    try {
      return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TIMEZONE });
    } catch (e) {
      return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    }
  }

  // ── Fit the 1920x1080 design to the screen ─────────────────
  // The TV's size can settle a moment after the page opens, so measure again whenever
  // anything changes, plus a quick re-check every 2 seconds. Hidden until measured.
  var shift = 0, lastFit = '';
  function screenSize() {
    var vv = window.visualViewport;
    var w = (vv && vv.width) || window.innerWidth || document.documentElement.clientWidth;
    var h = (vv && vv.height) || window.innerHeight || document.documentElement.clientHeight;
    return { w: w, h: h };
  }
  function fit() {
    var sz = screenSize();
    if (!sz.w || !sz.h) return;
    var s = Math.min(sz.w / 1920, sz.h / 1080) * SIZE;
    // Tiny drift every few minutes so nothing burns into the TV.
    var dx = [0, 2, 0, -2][shift % 4], dy = [0, 0, 2, 0][shift % 4];
    var t = 'translate(-50%, -50%) translate(' + dx + 'px,' + dy + 'px) scale(' + s.toFixed(5) + ')';
    if (t !== lastFit) { stage.style.transform = t; lastFit = t; }
    if (!stage.classList.contains('ready')) stage.classList.add('ready');
  }
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', fit);
  window.addEventListener('load', fit);
  window.addEventListener('pageshow', fit);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', fit);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  setInterval(fit, 2000);
  setInterval(function () { shift++; fit(); }, 5 * 60e3);

  // ── Clock + status ─────────────────────────────────────────
  function tick() {
    $('clock').textContent = timeText(new Date());
    var stale = !lastOk || Date.now() - lastOk > OFFLINE_AFTER_MS;
    statusEl.className = 'status' + (data && stale ? ' offline' : '');
    statusEl.lastElementChild.textContent = !data ? 'Loading…' : stale ? 'Offline · showing last list' : 'Live';
  }
  setInterval(tick, 5000);

  // ── Data ───────────────────────────────────────────────────
  function normalize(json) {
    var onTap = (json && json.on_tap || []).filter(function (b) { return b && b.name && b.tap_number != null; })
      .sort(function (a, b) { return a.tap_number - b.tap_number; });
    return { on_tap: onTap, on_deck: (json && json.on_deck) || [], tap_count: (json && json.tap_count) || 50 };
  }

  function fetchTaps() {
    var ctl = window.AbortController ? new AbortController() : null;
    var to = setTimeout(function () { if (ctl) ctl.abort(); }, 15000);
    var url = API + (API.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now();
    fetch(url, { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (json) { lastOk = Date.now(); apply(normalize(json), true); })
      .catch(function () { /* keep showing the last list; try again soon */ })
      .then(function () { clearTimeout(to); tick(); setTimeout(fetchTaps, POLL_SECONDS * 1000); });
  }

  function apply(next, fromNetwork) {
    var sig = JSON.stringify(next);
    if (fromNetwork) store('hmb.cache', sig);
    if (sig === signature) return;
    signature = sig;
    data = next;
    render(false);
  }

  // ── Rendering ──────────────────────────────────────────────
  function pagesFor(list) {
    var pages = Math.max(1, Math.ceil(list.length / ROWS));
    var per = Math.ceil(list.length / pages) || 1;   // spread evenly: 50 taps → 6,6,6,6,6,5,5,5,5
    var out = [];
    var i = 0;
    for (var p = 0; p < pages; p++) {
      var size = list.length - i - per * (pages - p - 1) < per ? per - 1 : per;
      size = Math.min(per, Math.max(size, Math.ceil((list.length - i) / (pages - p))));
      out.push(list.slice(i, i + size));
      i += size;
    }
    return out;
  }

  function isJustTapped(ms) {
    return !!ms && Date.now() - ms < JUST_TAPPED_DAYS * 864e5;
  }

  function logoHtml(b) {
    var ini = initials(b.brewery || b.name);
    if (!b.logo_url) return '<span class="ini">' + esc(ini) + '</span>';
    var src = /^https?:/.test(b.logo_url) ? b.logo_url : ORIGIN + b.logo_url;
    return '<img src="' + esc(src) + '" alt="" data-ini="' + esc(ini) + '">';
  }

  function rowHtml(b) {
    var last = !!b.almost_gone;
    var fresh = !last && isJustTapped(b.tapped_at); // Last Call wins over Just Tapped
    var burst = last ? '<div class="burst burst-last"><span>Last<br>Call</span></div>'
      : fresh ? '<div class="burst burst-new"><span>Just<br>Tapped</span></div>' : '';
    var cat = b.category && b.category !== 'Beer'
      ? '<span class="cat cat-' + esc(String(b.category).toLowerCase()) + '">' + esc(b.category) + '</span>' : '';
    var meta = [b.brewery ? '<b>' + esc(b.brewery) + '</b>' : '', esc(b.style || '')].filter(Boolean).join(' · ');
    var abv = b.abv != null && b.abv !== '' ? esc(b.abv) + '%' : '—';
    var ibu = b.ibu != null && b.ibu !== '' ? esc(b.ibu) : '—';
    return '<div class="tap' + (last ? ' is-last' : fresh ? ' is-new' : '') + '">'
      + '<div class="num">' + esc(b.tap_number) + '</div>'
      + '<div class="logo">' + logoHtml(b) + '</div>'
      + '<div class="info"><div class="name">' + esc(b.name) + '</div>'
      + '<div class="meta">' + cat + meta + '</div></div>'
      + burst
      + '<div class="stats"><div class="stat"><b>' + abv + '</b></div>'
      + '<div class="stat"><b>' + ibu + '</b></div></div>'
      + '</div>';
  }

  function render(animate) {
    if (!data) return;
    var list = data.on_tap;
    var pages = pagesFor(list);
    if (pageIndex >= pages.length) pageIndex = 0;

    var draw = function () {
      $('subhead').innerHTML = esc(data.tap_count) + ' self-pour taps<br>Pay by the ounce';
      emptyEl.hidden = list.length > 0;
      $('colheads').hidden = list.length === 0;
      tapsEl.hidden = list.length === 0;
      var rowH = (boardEl.clientHeight || 838) / ROWS;
      tapsEl.style.setProperty('--rows', Math.max(1, (pages[pageIndex] || []).length));
      tapsEl.style.setProperty('--rowH', rowH.toFixed(2) + 'px');
      stage.style.setProperty('--k', Math.min(1.2, rowH / DESIGN_ROW_H).toFixed(3));
      tapsEl.innerHTML = (pages[pageIndex] || []).map(rowHtml).join('');
      // A logo that won't load shows the brewery's initials instead.
      Array.prototype.forEach.call(tapsEl.querySelectorAll('.logo img'), function (img) {
        img.onerror = function () {
          var s = document.createElement('span');
          s.className = 'ini';
          s.textContent = img.getAttribute('data-ini');
          if (img.parentNode) img.parentNode.replaceChild(s, img);
        };
      });
      // Page counter + dots
      if (pages.length > 1) {
        var dots = '';
        for (var i = 0; i < pages.length; i++) dots += '<i class="' + (i === pageIndex ? 'on' : '') + '"></i>';
        pagerEl.innerHTML = '<span>Page ' + (pageIndex + 1) + ' of ' + pages.length + '</span>' + dots;
      } else {
        pagerEl.innerHTML = '';
      }
      // On Deck
      var deck = data.on_deck || [];
      $('ondeck').hidden = !deck.length;
      $('ondeck-list').textContent = deck.slice(0, 6).map(function (b) {
        return b.name + (b.brewery ? ' (' + b.brewery + ')' : '');
      }).join('  ·  ');
    };

    if (animate) {
      tapsEl.classList.add('fade');
      setTimeout(function () { draw(); tapsEl.classList.remove('fade'); }, 450);
    } else {
      draw();
    }
    schedulePage(pages.length);
  }

  function schedulePage(pageCount) {
    clearTimeout(pageTimer);
    progressBar.style.transition = 'none';
    progressBar.style.width = '0';
    if (pageCount < 2) return;
    void progressBar.offsetWidth; // restart the gold bar along the bottom
    progressBar.style.transition = 'width ' + PAGE_SECONDS + 's linear';
    progressBar.style.width = '100%';
    pageTimer = setTimeout(function () {
      pageIndex = (pageIndex + 1) % pageCount;
      render(true);
    }, PAGE_SECONDS * 1000);
  }

  // ── Board size (the app's Up/Down remote buttons call this) ──
  var toastTimer = null;
  window.HMB = {
    setSize: function (percent, show) {
      SIZE = clampNum(percent, 50, 110, 100) / 100;
      lastFit = '';
      fit();
      if (!show) return;
      var t = $('toast');
      t.innerHTML = 'Screen size ' + Math.round(SIZE * 100) + '%<small>Up = bigger · Down = smaller</small>';
      t.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { t.hidden = true; }, 2500);
    }
  };

  // ── Start ──────────────────────────────────────────────────
  fit();
  try {
    var cached = store('hmb.cache');
    if (cached) apply(JSON.parse(cached), false);
  } catch (e) { /* bad cache: ignore */ }
  tick();
  fetchTaps();
})();
