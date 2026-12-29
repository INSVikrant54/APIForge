(function () {
  'use strict';

  var mqReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  function isReduced() {
    return Boolean(mqReduced && mqReduced.matches);
  }

  /* ---- Utilities ---- */
  function clearTimers(list) {
    while (list.length) clearTimeout(list.pop());
  }

  function bindRoving(group, itemSelector, onActivate) {
    if (!group) return;
    group.addEventListener('keydown', function (e) {
      var items = Array.prototype.slice.call(group.querySelectorAll(itemSelector));
      var idx = items.indexOf(document.activeElement);
      if (idx === -1) return;
      var next = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % items.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + items.length) % items.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = items.length - 1;
      if (next === -1) return;
      e.preventDefault();
      items[next].focus();
      onActivate(items[next]);
    });
  }

  /* ---- Sliding indicator (data-measured before data-animate) ---- */
  var slidingGroups = Array.prototype.slice.call(document.querySelectorAll('[data-sliding]'));

  function measureGroup(group) {
    var active = group.querySelector('[aria-selected="true"], [aria-checked="true"]');
    if (!active) return;
    group.style.setProperty('--pill-x', active.offsetLeft + 'px');
    group.style.setProperty('--pill-w', active.offsetWidth + 'px');
    group.dataset.measured = '';
  }

  function updateGroup(group, animate) {
    if (animate && !isReduced()) group.dataset.animate = '';
    measureGroup(group);
  }

  if (typeof ResizeObserver === 'function') {
    var ro = new ResizeObserver(function (entries) {
      entries.forEach(function (entry) { measureGroup(entry.target); });
    });
    slidingGroups.forEach(function (g) { ro.observe(g); });
  }
  window.addEventListener('resize', function () {
    slidingGroups.forEach(measureGroup);
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      slidingGroups.forEach(measureGroup);
    });
  }

  /* ---- Theme toggle (preserves apiforge_docs_theme) ---- */
  var themeToggle = document.getElementById('theme-toggle');
  var themeMeta = document.querySelector('meta[name="theme-color"]');

  function syncTheme() {
    var light = document.documentElement.dataset.theme === 'light';
    if (themeToggle) {
      themeToggle.setAttribute('aria-checked', light ? 'true' : 'false');
      themeToggle.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
    }
    if (themeMeta) themeMeta.setAttribute('content', light ? '#eef2f7' : '#1c1c1c');
  }

  if (themeToggle) {
    themeToggle.addEventListener('click', function () {
      var nextLight = document.documentElement.dataset.theme !== 'light';
      if (nextLight) document.documentElement.dataset.theme = 'light';
      else delete document.documentElement.dataset.theme;
      try { localStorage.setItem('apiforge_docs_theme', nextLight ? 'light' : 'dark'); } catch (e) {}
      syncTheme();
    });
  }
  syncTheme();

  /* ---- Mobile nav drawer ---- */
  var menuBtn = document.getElementById('nav-menu-btn');
  var mobileNav = document.getElementById('mobile-nav');

  function setMenuOpen(open, restoreFocus) {
    if (!menuBtn || !mobileNav) return;
    menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    mobileNav.hidden = !open;
    if (!open && restoreFocus) menuBtn.focus();
  }

  if (menuBtn && mobileNav) {
    menuBtn.addEventListener('click', function () {
      setMenuOpen(menuBtn.getAttribute('aria-expanded') !== 'true', false);
    });
    mobileNav.addEventListener('click', function (e) {
      if (e.target.closest('a')) setMenuOpen(false, false);
    });
  }

  /* ---- Clipboard helper (1600ms success, manual fallback on failure) ---- */
  function bindCopy(btn, getText, selectTargetEl, liveEl) {
    if (!btn) return;
    var timer = null;
    var baseLabel = btn.textContent;
    var baseAria = btn.getAttribute('aria-label') || baseLabel;

    function reset() {
      btn.classList.remove('is-copied', 'is-error');
      btn.textContent = baseLabel;
      btn.setAttribute('aria-label', baseAria);
    }

    function showFallback() {
      clearTimeout(timer);
      var target = typeof selectTargetEl === 'function' ? selectTargetEl() : selectTargetEl;
      if (target && window.getSelection && document.createRange) {
        var range = document.createRange();
        range.selectNodeContents(target);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
      btn.classList.remove('is-copied');
      btn.classList.add('is-error');
      btn.textContent = 'Select manually';
      btn.setAttribute('aria-label', 'Copy failed. Select text manually.');
      if (liveEl) liveEl.textContent = 'Copy failed. Select the highlighted text manually.';
      timer = setTimeout(reset, 2400);
    }

    btn.addEventListener('click', function () {
      var text = getText();
      if (!navigator.clipboard || !navigator.clipboard.writeText) {
        showFallback();
        return;
      }
      navigator.clipboard.writeText(text).then(function () {
        clearTimeout(timer);
        btn.classList.remove('is-error');
        btn.classList.add('is-copied');
        btn.textContent = 'Copied';
        btn.setAttribute('aria-label', 'Copied');
        if (liveEl) liveEl.textContent = 'Copied to clipboard.';
        timer = setTimeout(reset, 1600);
      }).catch(showFallback);
    });
  }

  /* ---- Band 1: Verdict Gate (representative offline preview) ---- */
  var gate = document.getElementById('gate');
  var gateSend = document.getElementById('gate-send');
  var gateModeNote = document.getElementById('gate-mode-note');
  var gateReq = document.getElementById('gate-req');
  var gateRes = document.getElementById('gate-res');
  var gateJsonDetails = document.getElementById('gate-json-details');
  var gateFullJson = document.getElementById('gate-full-json');
  var gateExpect = document.getElementById('gate-expect');
  var gateBadge = document.getElementById('gate-badge');
  var gateVerdictBox = document.getElementById('gate-verdict-box');
  var gatePacket = document.getElementById('rail-packet');
  var gateLive = document.getElementById('gate-live');
  var modeGroup = gate ? gate.querySelector('[role="radiogroup"][aria-labelledby="mode-label"]') : null;
  var presetGroup = gate ? gate.querySelector('[role="radiogroup"][aria-labelledby="preset-label"]') : null;

  var PRESET_QTY = { neg: -1, zero: 0, valid: 2 };
  var gateMode = 'vulnerable';
  var gatePreset = 'neg';
  var gateRunId = 0;
  var gateTimers = [];

  function evaluateDemoOrder(mode, qty) {
    var payload = { productId: 101, quantity: qty, unitPrice: 500 };
    var expected = qty <= 0 ? 400 : 201;
    var rejected = mode === 'safe' && qty <= 0;
    var status = rejected ? 400 : 201;
    var pass = status === expected;
    var body = rejected
      ? { error: 'Quantity must be greater than zero', field: 'quantity', received: qty }
      : {
          success: true,
          message: 'Order created successfully',
          order: {
            orderId: 1001,
            productId: 101,
            quantity: qty,
            unitPrice: 500,
            totalPrice: Number((qty * 500).toFixed(2)),
            status: 'created'
          },
          _demoMeta: mode === 'vulnerable' && qty <= 0
            ? { processedInMode: 'vulnerable', note: 'Order created with invalid quantity <= 0 in Vulnerable mode.' }
            : { processedInMode: mode }
        };
    return { payload: payload, expected: expected, status: status, pass: pass, body: body, rejected: rejected };
  }

  function gateCurl() {
    var qty = PRESET_QTY[gatePreset];
    var body = JSON.stringify({ productId: 101, quantity: qty, unitPrice: 500 });
    return "curl -X 'POST' 'http://localhost:5000/api/demo/orders' \\\n  -H 'Content-Type: application/json' \\\n  -d '" + body + "'";
  }

  function setPacket(pct, tone) {
    if (!gatePacket) return;
    gatePacket.style.setProperty('--pkt-x', String(pct));
    gatePacket.textContent = String(PRESET_QTY[gatePreset]);
    if (tone) gatePacket.dataset.tone = tone;
    else delete gatePacket.dataset.tone;
  }

  function renderGateIdle() {
    if (!gate) return;
    var qty = PRESET_QTY[gatePreset];
    var expected = qty <= 0 ? 400 : 201;
    gate.dataset.state = 'idle';
    gate.dataset.mode = gateMode;
    gate.dataset.preset = gatePreset;
    delete gate.dataset.gate;
    if (gateModeNote) {
      gateModeNote.textContent = gateMode === 'vulnerable'
        ? (qty <= 0 ? 'Accepts quantity: ' + qty + ' with HTTP 201 (intentional bug).' : 'Accepts valid quantity: ' + qty + ' with HTTP 201.')
        : (qty <= 0 ? 'Rejects quantity: ' + qty + ' with HTTP 400.' : 'Accepts valid quantity: ' + qty + ' with HTTP 201.');
    }
    if (gateReq) gateReq.textContent = JSON.stringify({ productId: 101, quantity: qty, unitPrice: 500 }, null, 2);
    if (gateExpect) gateExpect.textContent = 'Expected: ' + expected;
    if (gateBadge) {
      gateBadge.dataset.tone = 'idle';
      gateBadge.classList.remove('is-stamped');
      gateBadge.textContent = 'AWAITING';
    }
    if (gateVerdictBox) delete gateVerdictBox.dataset.tone;
    if (gateRes) gateRes.textContent = 'Press "Send request" to preview validation.';
    if (gateJsonDetails) {
      gateJsonDetails.hidden = true;
      gateJsonDetails.open = false;
    }
    if (gateFullJson) gateFullJson.textContent = '';
    if (gateSend) {
      gateSend.setAttribute('aria-disabled', 'false');
      gateSend.textContent = 'Send request';
    }
    setPacket(8, null);
  }

  function cancelGate(restoreFocus) {
    gateRunId += 1;
    clearTimers(gateTimers);
    renderGateIdle();
    if (restoreFocus && gateSend) gateSend.focus();
  }

  function settleGate(outcome, stamp) {
    var tone = outcome.pass ? 'pass' : 'fail';
    var statusText = outcome.status === 201 ? '201 Created' : '400 Bad Request';
    gate.dataset.state = 'settled';
    gate.dataset.gate = outcome.rejected ? 'closed' : (outcome.pass ? 'allow' : 'open');
    setPacket(outcome.rejected ? 44 : 88, tone);
    if (gateVerdictBox) gateVerdictBox.dataset.tone = tone;
    if (gateBadge) {
      gateBadge.dataset.tone = tone;
      gateBadge.textContent = outcome.status + ' · ' + (outcome.pass ? 'PASS' : 'FAIL');
      if (stamp && !isReduced()) {
        gateBadge.classList.remove('is-stamped');
        void gateBadge.offsetWidth;
        gateBadge.classList.add('is-stamped');
      }
    }
    if (gateRes) {
      if (outcome.rejected) {
        gateRes.textContent = [
          statusText + ' · expected ' + outcome.expected,
          'error: "Quantity must be greater than zero"',
          'field: "quantity" · received: ' + outcome.payload.quantity,
          'mode: "safe"'
        ].join('\n');
      } else {
        var o = outcome.body.order;
        var summaryLine = outcome.pass
          ? 'Valid order accepted'
          : 'Invalid quantity accepted';
        gateRes.textContent = [
          statusText + ' · expected ' + outcome.expected,
          summaryLine,
          'orderId: ' + o.orderId + ' · totalPrice: ' + o.totalPrice,
          'mode: "' + outcome.body._demoMeta.processedInMode + '"'
        ].join('\n');
      }
    }
    if (gateFullJson) gateFullJson.textContent = JSON.stringify(outcome.body, null, 2);
    if (gateJsonDetails) gateJsonDetails.hidden = false;
    if (gateSend) {
      gateSend.setAttribute('aria-disabled', 'false');
      gateSend.textContent = 'Send again';
    }
    if (gateLive) {
      var verb = outcome.rejected ? 'rejected' : 'accepted';
      gateLive.textContent = 'Simulation result: ' + (outcome.pass ? 'PASS' : 'FAIL') + '. ' +
        (gateMode === 'safe' ? 'Safe' : 'Vulnerable') + ' mode ' + verb +
        ' quantity ' + outcome.payload.quantity + ' with HTTP ' + outcome.status + '.';
    }
  }

  function runGate() {
    if (!gate || !gateSend) return;
    if (gateSend.getAttribute('aria-disabled') === 'true') return;
    gateRunId += 1;
    var token = gateRunId;
    clearTimers(gateTimers);

    var outcome = evaluateDemoOrder(gateMode, PRESET_QTY[gatePreset]);
    if (isReduced()) {
      settleGate(outcome, false);
      return;
    }

    gate.dataset.state = 'running';
    delete gate.dataset.gate;
    gateSend.setAttribute('aria-disabled', 'true');
    gateSend.textContent = 'Simulating…';
    if (gateVerdictBox) delete gateVerdictBox.dataset.tone;
    if (gateBadge) {
      gateBadge.dataset.tone = 'idle';
      gateBadge.classList.remove('is-stamped');
      gateBadge.textContent = 'RUNNING…';
    }
    if (gateRes) gateRes.textContent = 'Checking trust boundary and assertion…';
    if (gateJsonDetails) {
      gateJsonDetails.hidden = true;
      gateJsonDetails.open = false;
    }
    setPacket(8, null);

    gateTimers.push(setTimeout(function () {
      if (token !== gateRunId) return;
      setPacket(44, null);
    }, 15));

    gateTimers.push(setTimeout(function () {
      if (token !== gateRunId) return;
      gate.dataset.gate = outcome.rejected ? 'closed' : (outcome.pass ? 'allow' : 'open');
      if (outcome.rejected) setPacket(46, 'pass');
      else setPacket(88, outcome.pass ? 'pass' : 'fail');
    }, 110));

    gateTimers.push(setTimeout(function () {
      if (token !== gateRunId) return;
      if (outcome.rejected) setPacket(44, 'pass');
    }, 175));

    gateTimers.push(setTimeout(function () {
      if (token !== gateRunId) return;
      settleGate(outcome, true);
    }, 240));
  }

  function setPressedAttr(btn, down) {
    if (!btn) return;
    if (down) btn.dataset.pressed = '';
    else delete btn.dataset.pressed;
  }

  function bindTactile(btn) {
    if (!btn) return;
    btn.addEventListener('pointerdown', function () { setPressedAttr(btn, true); });
    ['pointerup', 'pointercancel', 'pointerleave', 'blur'].forEach(function (evt) {
      btn.addEventListener(evt, function () { setPressedAttr(btn, false); });
    });
    btn.addEventListener('keydown', function (e) {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) setPressedAttr(btn, true);
    });
    btn.addEventListener('keyup', function (e) {
      if (e.key === ' ' || e.key === 'Enter') setPressedAttr(btn, false);
    });
  }

  bindTactile(gateSend);
  if (gateSend) gateSend.addEventListener('click', runGate);

  function selectMode(btn, autoRunIfSettled) {
    var next = btn.getAttribute('data-mode');
    var wasSettled = gate && gate.dataset.state === 'settled';
    var wasRunning = gate && gate.dataset.state === 'running';
    gateMode = next;
    modeGroup.querySelectorAll('[role="radio"]').forEach(function (el) {
      var active = el === btn;
      el.setAttribute('aria-checked', active ? 'true' : 'false');
      el.tabIndex = active ? 0 : -1;
    });
    updateGroup(modeGroup, true);
    if (wasRunning) {
      cancelGate(false);
    } else if (autoRunIfSettled && wasSettled) {
      renderGateIdle();
      runGate();
    } else {
      renderGateIdle();
    }
  }

  if (modeGroup) {
    modeGroup.querySelectorAll('[role="radio"]').forEach(function (btn) {
      btn.addEventListener('click', function () { selectMode(btn, true); });
    });
    bindRoving(modeGroup, '[role="radio"]', function (btn) { selectMode(btn, true); });
  }

  function selectPreset(btn) {
    gatePreset = btn.getAttribute('data-preset') || 'neg';
    presetGroup.querySelectorAll('[role="radio"]').forEach(function (el) {
      var active = el === btn;
      el.setAttribute('aria-checked', active ? 'true' : 'false');
      el.tabIndex = active ? 0 : -1;
    });
    cancelGate(false);
  }

  if (presetGroup) {
    presetGroup.querySelectorAll('[role="radio"]').forEach(function (btn) {
      btn.addEventListener('click', function () { selectPreset(btn); });
    });
    bindRoving(presetGroup, '[role="radio"]', selectPreset);
  }

  bindCopy(document.getElementById('gate-curl-copy'), gateCurl, gateReq, gateLive);

  /* ---- Band 3: Honest 2-Phase NDJSON Stream Preview ---- */
  var streamCard = document.getElementById('stream-card');
  var streamToggle = document.getElementById('stream-toggle');
  var streamPhase = document.getElementById('stream-phase');
  var streamEta = document.getElementById('stream-eta');
  var streamBar = document.getElementById('stream-bar');
  var streamBarFill = document.getElementById('stream-bar-fill');
  var streamLog = document.getElementById('stream-log');
  var streamLive = document.getElementById('stream-live');
  var depthGroup = streamCard ? streamCard.querySelector('[role="radiogroup"]') : null;

  var streamDepth = 'standard';
  var streamRunId = 0;
  var streamTimers = [];

  var STREAM_LINES = [
    { at: 400, phase: 'generating', line: '{"phase":"generate","event":"proposal","id":"p1","category":"happy_path"}' },
    { at: 800, phase: 'generating', line: '{"phase":"generate","event":"proposal","id":"p2","category":"boundary"}' },
    { at: 1200, phase: 'generating', line: '{"phase":"generate","event":"proposal","id":"p3","category":"business_rule"}' },
    { at: 1600, phase: 'executing', line: '{"phase":"generate","event":"complete","depth":"DEPTH"}' },
    { at: 2000, phase: 'executing', pct: 33, eta: '1.0s', line: '{"phase":"execute","event":"case","id":"p1","status":201,"verdict":"PASS"}' },
    { at: 2500, phase: 'executing', pct: 67, eta: '0.5s', line: '{"phase":"execute","event":"case","id":"p2","status":201,"verdict":"FAIL"}' },
    { at: 3000, phase: 'complete', pct: 100, eta: '0.0s', line: '{"phase":"execute","event":"complete","passed":1,"failed":1,"errors":0}' }
  ];

  function resetStream() {
    streamRunId += 1;
    clearTimers(streamTimers);
    if (!streamCard) return;
    streamCard.dataset.phase = 'idle';
    if (streamToggle) streamToggle.textContent = 'Play preview';
    if (streamPhase) streamPhase.textContent = 'Phase: Idle';
    if (streamEta) streamEta.textContent = 'ETA: —';
    if (streamBar) {
      streamBar.classList.remove('is-indeterminate');
      streamBar.setAttribute('aria-valuenow', '0');
    }
    if (streamBarFill) streamBarFill.style.setProperty('--progress', '0');
    if (streamLog) streamLog.textContent = 'Press "Play preview" to inspect both streaming phases.';
  }

  function startStream() {
    if (!streamCard) return;
    streamRunId += 1;
    var token = streamRunId;
    clearTimers(streamTimers);

    if (isReduced()) {
      streamCard.dataset.phase = 'complete';
      if (streamToggle) streamToggle.textContent = 'Replay preview';
      if (streamPhase) streamPhase.textContent = 'Phase: Complete (' + streamDepth + ')';
      if (streamEta) streamEta.textContent = 'Illustrative ETA: 0.0s';
      if (streamBar) {
        streamBar.classList.remove('is-indeterminate');
        streamBar.setAttribute('aria-valuenow', '100');
      }
      if (streamBarFill) streamBarFill.style.setProperty('--progress', '1');
      if (streamLog) {
        streamLog.textContent = STREAM_LINES.map(function (s) {
          return s.line.replace('DEPTH', streamDepth);
        }).join('\n');
      }
      if (streamLive) streamLive.textContent = 'Preview complete.';
      return;
    }

    var buf = [];
    streamCard.dataset.phase = 'generating';
    if (streamToggle) streamToggle.textContent = 'Stop preview';
    if (streamPhase) streamPhase.textContent = 'Phase 1: Generation (' + streamDepth + ')';
    if (streamEta) streamEta.textContent = 'ETA: — (generation phase)';
    if (streamBar) {
      streamBar.classList.add('is-indeterminate');
      streamBar.removeAttribute('aria-valuenow');
    }
    if (streamLog) streamLog.textContent = '';
    if (streamLive) streamLive.textContent = 'Generation phase started. No ETA shown.';

    STREAM_LINES.forEach(function (step) {
      streamTimers.push(setTimeout(function () {
        if (token !== streamRunId) return;
        buf.push(step.line.replace('DEPTH', streamDepth));
        if (streamLog) {
          streamLog.textContent = buf.join('\n');
          streamLog.scrollTop = streamLog.scrollHeight;
        }
        if (step.phase === 'executing' && streamCard.dataset.phase !== 'executing') {
          streamCard.dataset.phase = 'executing';
          if (streamPhase) streamPhase.textContent = 'Phase 2: Execution (' + streamDepth + ')';
          if (streamEta) streamEta.textContent = 'Illustrative ETA: measuring…';
          if (streamBar) {
            streamBar.classList.remove('is-indeterminate');
            streamBar.setAttribute('aria-valuenow', '0');
          }
          if (streamBarFill) streamBarFill.style.setProperty('--progress', '0');
          if (streamLive) streamLive.textContent = 'Execution phase started.';
        }
        if (typeof step.pct === 'number') {
          if (streamBar) streamBar.setAttribute('aria-valuenow', String(step.pct));
          if (streamBarFill) streamBarFill.style.setProperty('--progress', String(step.pct / 100));
          if (streamEta) streamEta.textContent = 'Illustrative ETA: ' + step.eta;
        }
        if (step.phase === 'complete') {
          streamCard.dataset.phase = 'complete';
          if (streamPhase) streamPhase.textContent = 'Phase: Complete (' + streamDepth + ')';
          if (streamToggle) streamToggle.textContent = 'Replay preview';
          if (streamLive) streamLive.textContent = 'Preview complete.';
        }
      }, step.at));
    });
  }

  if (streamToggle) {
    streamToggle.addEventListener('click', function () {
      var p = streamCard && streamCard.dataset.phase;
      if (p === 'generating' || p === 'executing') resetStream();
      else startStream();
    });
  }

  function selectDepth(btn) {
    streamDepth = btn.getAttribute('data-depth') || 'standard';
    depthGroup.querySelectorAll('[role="radio"]').forEach(function (el) {
      var active = el === btn;
      el.setAttribute('aria-checked', active ? 'true' : 'false');
      el.tabIndex = active ? 0 : -1;
    });
    updateGroup(depthGroup, true);
    resetStream();
  }

  if (depthGroup) {
    depthGroup.querySelectorAll('[role="radio"]').forEach(function (btn) {
      btn.addEventListener('click', function () { selectDepth(btn); });
    });
    bindRoving(depthGroup, '[role="radio"]', selectDepth);
  }

  /* ---- Band 4: SSRF classifier & 9-header redaction ---- */
  function isIpv4(s) {
    var m = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return false;
    return [1, 2, 3, 4].every(function (i) { return Number(m[i]) >= 0 && Number(m[i]) <= 255; });
  }

  function ipv4Reason(ip) {
    var p = ip.split('.').map(Number);
    var a = p[0], b = p[1], c = p[2];
    if (a === 0) return 'Reserved this-network (0.0.0.0/8)';
    if (a === 10) return 'Private RFC1918 (10.0.0.0/8)';
    if (a === 100 && b >= 64 && b <= 127) return 'CGNAT / IANA shared (100.64.0.0/10)';
    if (a === 127) return 'Loopback (127.0.0.0/8)';
    if (a === 169 && b === 254) return 'Link-local / cloud metadata (169.254.0.0/16)';
    if (a === 172 && b >= 16 && b <= 31) return 'Private RFC1918 (172.16.0.0/12)';
    if (a === 192 && b === 0 && c === 2) return 'Documentation TEST-NET-1 (192.0.2.0/24)';
    if (a === 192 && b === 168) return 'Private RFC1918 (192.168.0.0/16)';
    if (a === 198 && (b === 18 || b === 19)) return 'Benchmarking (198.18.0.0/15)';
    if (a === 198 && b === 51 && c === 100) return 'Documentation TEST-NET-2 (198.51.100.0/24)';
    if (a === 203 && b === 0 && c === 113) return 'Documentation TEST-NET-3 (203.0.113.0/24)';
    if (a >= 224) return 'Multicast / reserved (224.0.0.0/4+)';
    return null;
  }

  function expandIpv6(ip) {
    var addr = String(ip).toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
    if (!addr) return null;
    var lc = addr.lastIndexOf(':');
    if (lc !== -1 && addr.slice(lc + 1).indexOf('.') !== -1) {
      var v4 = addr.slice(lc + 1);
      if (!isIpv4(v4)) return null;
      var q = v4.split('.').map(Number);
      addr = addr.slice(0, lc + 1) + ((q[0] << 8) | q[1]).toString(16) + ':' + ((q[2] << 8) | q[3]).toString(16);
    }
    var halves = addr.split('::');
    if (halves.length > 2) return null;
    var groups;
    if (halves.length === 2) {
      var l = halves[0] ? halves[0].split(':') : [];
      var r = halves[1] ? halves[1].split(':') : [];
      var miss = 8 - (l.length + r.length);
      if (miss < 0) return null;
      groups = l.concat(Array(miss).fill('0'), r);
    } else {
      groups = addr.split(':');
    }
    if (groups.length !== 8) return null;
    var out = [];
    for (var i = 0; i < 8; i += 1) {
      if (!/^[0-9a-f]{1,4}$/.test(groups[i])) return null;
      out.push(parseInt(groups[i], 16));
    }
    return out;
  }

  function ipv6Reason(ip) {
    var h = expandIpv6(ip);
    if (!h) return 'Invalid IPv6 literal (fail-closed)';
    var zero7 = h.slice(0, 7).every(function (v) { return v === 0; });
    if (zero7 && h[7] === 0) return 'Unspecified IPv6 (::)';
    if (zero7 && h[7] === 1) return 'Loopback IPv6 (::1)';
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
      var mapped = ((h[6] >> 8) & 255) + '.' + (h[6] & 255) + '.' + ((h[7] >> 8) & 255) + '.' + (h[7] & 255);
      var r = ipv4Reason(mapped);
      return r ? 'IPv4-mapped ' + r : null;
    }
    if (h[0] === 0x0064 && h[1] === 0xff9b) return 'NAT64 reserved prefix (64:ff9b::/96)';
    if (h[0] === 0x2001 && h[1] === 0x0db8) return 'Documentation IPv6 (2001:db8::/32)';
    if ((h[0] & 0xfe00) === 0xfc00) return 'Unique local IPv6 (fc00::/7)';
    if ((h[0] & 0xffc0) === 0xfe80) return 'Link-local IPv6 (fe80::/10)';
    if ((h[0] & 0xff00) === 0xff00) return 'Multicast IPv6 (ff00::/8)';
    return null;
  }

  function classifyUrl(raw) {
    var val = String(raw || '').trim();
    if (!val) return { tone: 'fail', label: 'BLOCKED', msg: 'Target URL is required.' };
    if (val.indexOf('/api/demo/') === 0) {
      return { tone: 'warn', label: 'DEMO EXEMPT', msg: 'Relative /api/demo/ route allowed on local demo server.' };
    }
    var u;
    try { u = new URL(val); } catch (e) {
      return { tone: 'fail', label: 'BLOCKED', msg: 'Invalid URL syntax.' };
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { tone: 'fail', label: 'BLOCKED', msg: 'Only http: and https: protocols are allowed.' };
    }
    var host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    var port = String(u.port || (u.protocol === 'http:' ? '80' : '443'));
    if ((host === 'localhost' || host === '127.0.0.1' || host === '::1') && port === '5000' && u.pathname.indexOf('/api/demo/') === 0) {
      return { tone: 'warn', label: 'DEMO EXEMPT', msg: 'Local /api/demo/ route permitted on port 5000.' };
    }
    if (host === 'localhost' || host.endsWith('.localhost')) {
      return { tone: 'fail', label: 'BLOCKED', msg: 'Loopback hostname blocked unless /api/demo/ on localPort 5000.' };
    }
    if (host === 'metadata.google.internal' || host === 'metadata.internal') {
      return { tone: 'fail', label: 'BLOCKED', msg: 'Cloud metadata hostname blocked.' };
    }
    if (isIpv4(host)) {
      var r4 = ipv4Reason(host);
      return r4
        ? { tone: 'fail', label: 'BLOCKED', msg: r4 + '.' }
        : { tone: 'pass', label: 'PUBLIC IP', msg: 'Public IPv4 literal candidate — pinned on dispatch at runtime.' };
    }
    if (host.indexOf(':') !== -1) {
      var r6 = ipv6Reason(host);
      return r6
        ? { tone: 'fail', label: 'BLOCKED', msg: r6 + '.' }
        : { tone: 'pass', label: 'PUBLIC IP', msg: 'Public IPv6 literal candidate — pinned on dispatch at runtime.' };
    }
    return { tone: 'warn', label: 'CANDIDATE', msg: 'Public hostname candidate — runtime DNS pinning required (' + host + ').' };
  }

  var ssrfInput = document.getElementById('ssrf-input');
  var ssrfForm = document.getElementById('ssrf-form');
  var ssrfBadge = document.getElementById('ssrf-badge');
  var ssrfMsg = document.getElementById('ssrf-msg');
  var ssrfChips = Array.prototype.slice.call(document.querySelectorAll('[data-ssrf]'));

  function renderSsrf() {
    if (!ssrfInput || !ssrfBadge || !ssrfMsg) return;
    var res = classifyUrl(ssrfInput.value);
    ssrfBadge.dataset.tone = res.tone;
    ssrfBadge.textContent = res.label;
    ssrfMsg.textContent = res.msg;
  }

  if (ssrfInput) {
    ssrfInput.addEventListener('input', function () {
      ssrfChips.forEach(function (c) { c.classList.remove('is-active'); });
      renderSsrf();
    });
  }
  if (ssrfForm) ssrfForm.addEventListener('submit', function (e) { e.preventDefault(); renderSsrf(); });
  ssrfChips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      if (ssrfInput) ssrfInput.value = chip.getAttribute('data-ssrf') || '';
      ssrfChips.forEach(function (c) { c.classList.toggle('is-active', c === chip); });
      renderSsrf();
    });
  });

  var rawRedact = false;
  var redactToggle = document.getElementById('redact-toggle');
  var redactPre = document.getElementById('redact-pre');

  function renderRedact() {
    if (!redactPre) return;
    var v = function (placeholder) { return rawRedact ? placeholder : '[REDACTED]'; };
    var headers = {
      'content-type': 'application/json',
      authorization: v('Bearer example_placeholder_token'),
      cookie: v('session=example_placeholder'),
      'set-cookie': v('session=example_next; HttpOnly'),
      'x-api-key': v('example_api_key_placeholder'),
      'proxy-authorization': v('Basic ZGVtbzpkZW1v'),
      'x-auth-token': v('example_auth_token'),
      'x-access-token': v('example_access_token'),
      'api-key': v('example_key_value'),
      'x-gemini-api-key': v('example_byok_placeholder')
    };
    redactPre.textContent = JSON.stringify(headers, null, 2);
    if (redactToggle) {
      redactToggle.setAttribute('aria-pressed', rawRedact ? 'true' : 'false');
      redactToggle.textContent = rawRedact ? 'Show redacted' : 'Show placeholder raw';
    }
  }

  if (redactToggle) {
    redactToggle.addEventListener('click', function () {
      rawRedact = !rawRedact;
      renderRedact();
    });
  }

  /* ---- Zero-CLS Tab Panel Wiring (Band 4 Guard Tester + Band 5 Workflow) ---- */
  function bindTabSet(rail, panelIds, onSwitch) {
    if (!rail) return;
    var tabs = Array.prototype.slice.call(rail.querySelectorAll('[role="tab"]'));
    function activate(tab) {
      tabs.forEach(function (other) {
        var on = other === tab;
        other.setAttribute('aria-selected', on ? 'true' : 'false');
        other.tabIndex = on ? 0 : -1;
        var panelId = other.getAttribute('aria-controls');
        var panel = panelId && document.getElementById(panelId);
        if (panel) {
          if (on) panel.dataset.active = '';
          else delete panel.dataset.active;
        }
      });
      updateGroup(rail, true);
      if (onSwitch) onSwitch(tab);
    }
    tabs.forEach(function (t) {
      t.addEventListener('click', function () { activate(t); });
    });
    bindRoving(rail, '[role="tab"]', activate);
  }

  bindTabSet(document.querySelector('.guard-tester [role="tablist"]'));

  /* ---- Band 5: CLI, Reporters, Exports ---- */
  var REPORTERS = {
    text: 'APIForge run - suite: Orders API - environment: staging\nTotal: 3  Passed: 1  Failed: 1  Errors: 0  Needs review: 1  Skipped: 0  Duration: 34ms\n\nIssues:\n  [FAIL] demo-004 - Negative quantity: Expected HTTP 400, but received 201\n  [NEEDS REVIEW] demo-009 - Tax exempt rule: Expected behavior must be confirmed',
    json: JSON.stringify({
      suite: 'Orders API',
      environment: 'staging',
      summary: { total: 3, passed: 1, failed: 1, errors: 0, skipped: 0, needsReview: 1, durationMs: 34 },
      results: [{ id: 'demo-004', status: 'FAIL', failureReason: 'Expected HTTP 400, but received 201' }]
    }, null, 2),
    junit: '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="Orders API" tests="3" failures="2" errors="0" skipped="0" time="0.034">\n  <testcase name="Negative quantity" classname="demo-004" time="0.011">\n    <failure message="Expected HTTP 400, but received 201" />\n  </testcase>\n</testsuite>',
    sarif: JSON.stringify({
      version: '2.1.0',
      runs: [{
        tool: { driver: { name: 'APIForge', version: '2.2.0' } },
        results: [{ ruleId: 'FAIL', level: 'error', message: { text: 'Negative quantity: Expected HTTP 400, but received 201' } }]
      }]
    }, null, 2),
    summary: '### APIForge Run Summary\n\n**Suite:** Orders API · **Environment:** staging\n\n| Metric | Count |\n| --- | ---: |\n| Total | 3 |\n| Passed | 1 |\n| Failed | 1 |\n| Errors | 0 |\n| Needs review | 1 |'
  };

  var EXPORTS = {
    curl: "curl -X 'POST' 'http://localhost:5000/api/demo/orders' \\\n  -H 'Content-Type: application/json' \\\n  -H 'Authorization: REDACTED_FOR_SECURITY' \\\n  -d '{\"productId\":101,\"quantity\":-1,\"unitPrice\":500}'",
    jest: "const BASE_URL = process.env.TEST_API_BASE_URL || 'http://localhost:5000';\n\ntest('rejects negative quantity', async () => {\n  const res = await fetch(`${BASE_URL}/api/demo/orders`, {\n    method: 'POST',\n    headers: { 'Content-Type': 'application/json' },\n    body: JSON.stringify({ productId: 101, quantity: -1, unitPrice: 500 })\n  });\n  expect(res.status).toBe(400);\n});",
    pytest: "import os, requests\n\nBASE_URL = os.environ.get('TEST_API_BASE_URL', 'http://localhost:5000')\n\ndef test_rejects_negative_quantity():\n    res = requests.post(\n        f'{BASE_URL}/api/demo/orders',\n        json={'productId': 101, 'quantity': -1, 'unitPrice': 500},\n    )\n    assert res.status_code == 400",
    postman: JSON.stringify({
      info: { name: 'APIForge Orders Regression', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      item: [{
        name: 'Negative quantity',
        request: {
          method: 'POST',
          header: [{ key: 'Content-Type', value: 'application/json' }],
          url: '{{baseUrl}}/api/demo/orders',
          body: { mode: 'raw', raw: '{"productId":101,"quantity":-1,"unitPrice":500}' }
        }
      }]
    }, null, 2)
  };

  var activeWf = 'cli';
  var activeRep = 'text';
  var activeExp = 'curl';
  var repPre = document.getElementById('rep-pre');
  var expPre = document.getElementById('exp-pre');
  var cliPre = document.getElementById('cli-pre');

  bindTabSet(document.getElementById('workflow-tabs'), null, function (tab) {
    activeWf = tab.getAttribute('data-wf') || 'cli';
  });

  function bindSimpleSubTabs(selector, attr, onSelect) {
    var container = document.querySelector(selector);
    if (!container) return;
    var btns = Array.prototype.slice.call(container.querySelectorAll('[role="tab"]'));
    function activate(btn) {
      btns.forEach(function (b) {
        var on = b === btn;
        b.setAttribute('aria-selected', on ? 'true' : 'false');
        b.tabIndex = on ? 0 : -1;
      });
      onSelect(btn.getAttribute(attr));
    }
    btns.forEach(function (b) { b.addEventListener('click', function () { activate(b); }); });
    bindRoving(container, '[role="tab"]', activate);
  }

  bindSimpleSubTabs('[aria-label="Reporter format"]', 'data-rep', function (key) {
    activeRep = key || 'text';
    if (repPre) repPre.textContent = REPORTERS[activeRep];
  });
  bindSimpleSubTabs('[aria-label="Export format"]', 'data-exp', function (key) {
    activeExp = key || 'curl';
    if (expPre) expPre.textContent = EXPORTS[activeExp];
  });

  var CLI_COPY_TEXT =
    'npm run cli -- init --target https://staging.api.example.com --env development,staging,production --secret API_KEY --yes\n' +
    'npm run cli -- import openapi.yaml --out apiforge.suite.json --depth standard\n' +
    'npm run cli -- run apiforge.suite.json --env staging --ci --format junit --output apiforge-results.xml';

  bindCopy(
    document.getElementById('wf-copy'),
    function () {
      if (activeWf === 'reporters') return REPORTERS[activeRep];
      if (activeWf === 'exports') return EXPORTS[activeExp];
      return CLI_COPY_TEXT;
    },
    function () {
      if (activeWf === 'reporters') return repPre;
      if (activeWf === 'exports') return expPre;
      return cliPre;
    },
    document.getElementById('wf-copy-live')
  );

  /* ---- Global Escape & visibility cancellation ---- */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (mobileNav && !mobileNav.hidden) {
      setMenuOpen(false, true);
      return;
    }
    if (gate && gate.dataset.state === 'running') {
      cancelGate(true);
      return;
    }
    if (streamCard && (streamCard.dataset.phase === 'generating' || streamCard.dataset.phase === 'executing')) {
      resetStream();
    }
  });

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) return;
    if (gate && gate.dataset.state === 'running') cancelGate(false);
    if (streamCard && (streamCard.dataset.phase === 'generating' || streamCard.dataset.phase === 'executing')) resetStream();
  });

  if (mqReduced && mqReduced.addEventListener) {
    mqReduced.addEventListener('change', function () {
      if (!mqReduced.matches) return;
      if (gate && gate.dataset.state === 'running') {
        clearTimers(gateTimers);
        gateRunId += 1;
        settleGate(evaluateDemoOrder(gateMode, PRESET_QTY[gatePreset]), false);
      }
      if (streamCard && (streamCard.dataset.phase === 'generating' || streamCard.dataset.phase === 'executing')) {
        startStream();
      }
    });
  }

  /* ---- Initial deterministic paint ---- */
  renderGateIdle();
  renderSsrf();
  renderRedact();
  requestAnimationFrame(function () {
    slidingGroups.forEach(measureGroup);
  });
})();
