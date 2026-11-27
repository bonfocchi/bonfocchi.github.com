(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var root = document.documentElement;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var G = window.BFGlobe;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---------- Split headings into masked words ---------- */
  // Japanese has no spaces between words, so segment it with Intl.Segmenter
  var lang = (root.lang || 'en').toLowerCase().slice(0, 2);
  var segmenter = (lang === 'ja' && window.Intl && Intl.Segmenter) ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;
  function tokens(text) {
    if (!segmenter) return text.split(/(\s+)/);
    var out = [];
    Array.from(segmenter.segment(text)).forEach(function (s) {
      // keep punctuation attached to the word before it so it never starts a line
      if (out.length && !s.isWordLike && /^[、。，．・：；！？）」』】〕〉》ー〜]+$/.test(s.segment)) out[out.length - 1] += s.segment;
      else out.push(s.segment);
    });
    return out;
  }
  function splitWords(el) {
    var i = 0;
    (function walk(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (n) {
        if (n.nodeType === 3) {
          var frag = document.createDocumentFragment();
          tokens(n.textContent).forEach(function (part) {
            if (!part) return;
            if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(' ')); return; }
            var w = document.createElement('span'); w.className = 'w';
            var wi = document.createElement('span'); wi.className = 'wi';
            wi.textContent = part; wi.style.setProperty('--i', i++);
            w.appendChild(wi); frag.appendChild(w);
          });
          n.parentNode.replaceChild(frag, n);
        } else if (n.nodeType === 1) {
          walk(n);
        }
      });
    })(el);
    return i;
  }
  $$('[data-split], [data-scrub]').forEach(splitWords);
  $$('.hero h1 .wi').forEach(function (w) { w.style.setProperty('--base', '150ms'); });

  /* ---------- Stagger helpers ---------- */
  $$('[data-stagger]').forEach(function (p) {
    $$('[data-reveal]', p).forEach(function (c, i) { c.style.setProperty('--d', (i * 0.09) + 's'); });
  });
  $$('.skill-col').forEach(function (col) {
    $$('li', col).forEach(function (li, i) { li.style.setProperty('--li', i); });
  });

  /* ---------- Reveal on scroll ---------- */
  var revealEls = $$('[data-reveal]');
  if ('IntersectionObserver' in window) {
    var rio = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('in'); rio.unobserve(e.target); }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    revealEls.forEach(function (el) { rio.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add('in'); });
  }

  /* ---------- Intro ---------- */
  requestAnimationFrame(function () { requestAnimationFrame(function () { root.classList.add('ready'); }); });

  /* ---------- Clocks ---------- */
  var clocks = $$('[data-clock]').map(function (el) {
    var f;
    try { f = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: el.dataset.clock }); }
    catch (e) { f = null; }
    return { el: el, f: f };
  });
  function tick() { var d = new Date(); clocks.forEach(function (c) { if (c.f) c.el.textContent = c.f.format(d); }); }
  tick(); setInterval(tick, 1000);

  /* ---------- Hero globe ---------- */
  var heroGlobe = null;
  var heroTarget = $('#heroTarget'), heroCoord = $('#heroCoord'), heroRow = $('.hud-target');
  if (G && window.d3 && $('#heroGlobe')) {
    heroGlobe = new G.Globe($('#heroGlobe'), {
      mode: 'hero', step: 1.5, spin: 3.2, lambda: 8, phi: 26,
      layout: function (w, h) {
        if (w < 680) return { cx: w * 0.64, cy: h * 0.25, r: Math.min(w * 0.74, h * 0.3) };
        if (w < 1000) return { cx: w * 0.62, cy: h * 0.4, r: Math.min(w * 0.42, h * 0.38) };
        var cw = Math.min(w, 1600);
        return { cx: w / 2 + cw * 0.2, cy: h * 0.46, r: Math.min(cw * 0.32, h * 0.42) };
      },
      onTarget: function (c) {
        heroTarget.textContent = G.cityName(c);
        heroCoord.textContent = G.fmtCoord(c.lat, c.lon);
        heroRow.classList.remove('flick'); void heroRow.offsetWidth; heroRow.classList.add('flick');
      }
    });
  }

  /* ---------- Work globe (follows the experience timeline) ---------- */
  var workGlobe = null;
  if (G && window.d3 && $('#workGlobe')) {
    workGlobe = new G.Globe($('#workGlobe'), {
      mode: 'focus', step: 1.8, lambda: 4.9, phi: 34, labelHome: false, spin: 6, arcEvery: 1.4,
      layout: function (w, h) {
        if (h < 520) return { cx: w * 0.6, cy: h * 0.48, r: Math.min(w * 0.4, h * 0.36) };
        return { cx: w / 2, cy: h * 0.48, r: Math.min(w, h) * 0.36 };
      }
    });
  }

  var roles = $$('.role');
  var wg = { when: $('#wgWhen'), idx: $('#wgIdx'), co: $('#wgCo'), loc: $('#wgLoc'), coord: $('#wgCoord'), box: $('.wg-bottom') };
  var activeRole = null;
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function setActive(el) {
    if (activeRole === el) return;
    if (activeRole) activeRole.classList.remove('active');
    el.classList.add('active');
    activeRole = el;
    var i = roles.indexOf(el);
    var loc = $('.role-loc', el).textContent;
    var world = el.hasAttribute('data-world');
    var lat = parseFloat(el.dataset.lat), lon = parseFloat(el.dataset.lon);
    wg.when.textContent = $('.role-when', el).textContent;
    wg.idx.textContent = pad(i + 1) + ' / ' + pad(roles.length);
    wg.co.textContent = $('.role-co', el).textContent;
    wg.loc.textContent = loc;
    wg.coord.textContent = world ? '—' : G.fmtCoord(lat, lon);
    wg.box.classList.remove('wg-swap'); void wg.box.offsetWidth; wg.box.classList.add('wg-swap');
    if (workGlobe) {
      workGlobe.focusTo(world ? null : { lon: lon, lat: lat, title: loc, sub: G.fmtCoord(lat, lon) });
    }
  }
  if (roles.length) {
    setActive(roles[0]);
    if ('IntersectionObserver' in window) {
      var roleIO = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { if (e.isIntersecting) setActive(e.target); });
      }, { rootMargin: '-48% 0px -48% 0px' });
      roles.forEach(function (r) { roleIO.observe(r); });
    }
  }

  /* ---------- Horizon globe (contact) ---------- */
  if (G && window.d3 && $('#horizonGlobe')) {
    new G.Globe($('#horizonGlobe'), {
      mode: 'hero', step: 1.4, spin: 2.2, lambda: -30, phi: 8, ring: false, labelHome: false, labels: true, backDots: false, arcEvery: 1.8,
      layout: function (w, h) {
        var r = Math.max(w * 0.62, 520);
        return { cx: w * 0.5, cy: h + r * 0.42, r: r };
      }
    });
  }

  /* ---------- Ticker of impact places ---------- */
  var ticker = $('#ticker');
  if (ticker && G) {
    var html = G.CITIES.map(function (c) {
      return '<span><b>' + G.cityName(c) + '</b>' + G.fmtCoord(c.lat, c.lon) + '</span>';
    }).join('');
    ticker.innerHTML = html + html;
  }

  /* ---------- Card spotlight ---------- */
  $$('.card').forEach(function (card) {
    card.addEventListener('pointermove', function (e) {
      var r = card.getBoundingClientRect();
      card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
      card.style.setProperty('--my', (e.clientY - r.top) + 'px');
    });
  });

  /* ---------- Scroll-driven effects ---------- */
  var nav = $('#nav'), bar = $('.progress i'), hero = $('#hero');
  var statement = $('[data-scrub]'), words = statement ? $$('.wi', statement) : [];
  var rolesWrap = $('#roles');
  var lit = -1, ticking = false;

  function onScroll() {
    ticking = false;
    var y = window.scrollY, vh = window.innerHeight;
    var docH = document.documentElement.scrollHeight - vh;

    nav.classList.toggle('scrolled', y > 24);
    bar.style.transform = 'scaleX(' + (docH > 0 ? y / docH : 0) + ')';

    var hp = clamp(y / vh, 0, 1);
    if (!reduce) hero.style.setProperty('--hp', hp.toFixed(4));
    if (heroGlobe) heroGlobe.setPaused(y > vh * 1.05);

    if (words.length) {
      var r = statement.getBoundingClientRect();
      var p = clamp((vh * 0.88 - r.top) / (r.height + vh * 0.38), 0, 1);
      var k = reduce ? words.length : Math.round(p * words.length);
      if (k !== lit) {
        lit = k;
        for (var i = 0; i < words.length; i++) words[i].classList.toggle('lit', i < k);
      }
    }

    if (rolesWrap) {
      var rr = rolesWrap.getBoundingClientRect();
      rolesWrap.style.setProperty('--rp', clamp((vh * 0.5 - rr.top) / rr.height, 0, 1).toFixed(4));
    }
  }
  function requestTick() { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }
  window.addEventListener('scroll', requestTick, { passive: true });
  window.addEventListener('resize', requestTick);
  onScroll();
})();
