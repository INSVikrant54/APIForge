(function () {
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function posixQuote(value) {
    return "'" + String(value).replace(/'/g, "'\\''") + "'";
  }

  function updateSlidingIndicator(group) {
    if (!group) return;
    var indicator = group.querySelector('.sliding-indicator');
    var active = group.querySelector('.is-active');
    if (!indicator || !active) return;
    group.style.setProperty('--ind-x', active.offsetLeft + 'px');
    group.style.setProperty('--ind-w', active.offsetWidth + 'px');
    group.style.setProperty('--ind-o', '1');
  }

  function initAllIndicators() {
    document.querySelectorAll('[data-sliding]').forEach(updateSlidingIndicator);
  }

  window.addEventListener('resize', initAllIndicators);

  /* =========================================================
   * 1. Editable Hero Order API Workbench
   * ======================================================= */
  var PRESETS = {
    valid: { productId: '101', quantity: '2', unitPrice: '500' },
    negative: { productId: '101', quantity: '-1', unitPrice: '500' },
    string: { productId: '101', quantity: 'two', unitPrice: '500' },
    zero: { productId: '101', quantity: '0', unitPrice: '500' }
  };

  function parseInputValue(raw) {
    var trimmed = String(raw ?? '').trim();
    if (trimmed === '') return '';
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
    return trimmed;
  }

  function evaluateOrderCase(id, name, body, backendMode, gated) {
    if (gated) {
      return {
        id: id,
        name: name,
        ms: '--',
        status: 'WARN',
        badge: 'CONFIRM',
        body: body,
        explain: 'Ambiguous contract behavior stays gated until a developer confirms the expected HTTP status.',
        assertions: [{ check: 'requiresReview', expected: 'confirmed', actual: 'unconfirmed', ok: null }]
      };
    }

    var qty = body.quantity;
    var price = body.unitPrice;
    var validQty = typeof qty === 'number' && Number.isFinite(qty) && qty > 0;
    var validPrice = typeof price === 'number' && Number.isFinite(price) && price >= 0;
    var isValidInput = validQty && validPrice;
    var expectedStatus = isValidInput ? 201 : 400;

    // Mirrors built-in vulnerable/safe demo behavior: vulnerable omits qty <= 0 and type checks.
    var actualStatus = backendMode === 'safe' ? (isValidInput ? 201 : 400) : 201;
    var passed = actualStatus === expectedStatus;
    var computedTotal = (typeof qty === 'number' && typeof price === 'number')
      ? Number((qty * price).toFixed(2))
      : 'NaN';

    var assertions = [
      { check: 'status', expected: String(expectedStatus), actual: String(actualStatus), ok: passed }
    ];

    if (actualStatus === 201) {
      if (isValidInput) {
        assertions.push({
          check: 'body.order.totalPrice',
          expected: String(computedTotal),
          actual: String(computedTotal),
          ok: true
        });
      } else {
        assertions.push({
          check: 'body.order.totalPrice',
          expected: 'rejected',
          actual: String(computedTotal),
          ok: false
        });
      }
    }

    var explain = passed
      ? (isValidInput
          ? 'Valid order returned 201 Created with totalPrice matching quantity * unitPrice.'
          : 'Safe handler rejected invalid payload with 400 Bad Request.')
      : ('Vulnerable handler accepted invalid input (qty: ' + JSON.stringify(qty) + ', unitPrice: ' + JSON.stringify(price) + ') and returned 201.');

    return {
      id: id,
      name: name,
      ms: passed ? (backendMode === 'safe' ? '8ms' : '14ms') : '11ms',
      status: passed ? 'PASS' : 'FAIL',
      badge: (passed ? 'PASS · ' : 'FAIL · got ') + actualStatus,
      body: body,
      explain: explain,
      expectedStatus: expectedStatus,
      assertions: assertions
    };
  }

  var mode = 'vulnerable';
  var selectedIndex = 0;
  var activeTab = 'diff';
  var sweepRunId = 0;
  var sweepTimers = [];
  var currentCases = [];

  var inpProduct = document.getElementById('inp-product');
  var inpQty = document.getElementById('inp-qty');
  var inpPrice = document.getElementById('inp-price');
  var rowsEl = document.getElementById('sim-rows');
  var inspBody = document.getElementById('sim-inspector-body');
  var summaryEl = document.getElementById('sim-summary');

  function getCustomBody() {
    return {
      productId: parseInputValue(inpProduct ? inpProduct.value : '101'),
      quantity: parseInputValue(inpQty ? inpQty.value : '-1'),
      unitPrice: parseInputValue(inpPrice ? inpPrice.value : '500')
    };
  }

  function buildCases() {
    var custom = getCustomBody();
    return [
      evaluateOrderCase('custom', 'Your payload (qty: ' + JSON.stringify(custom.quantity) + ', price: ' + JSON.stringify(custom.unitPrice) + ')', custom, mode, false),
      evaluateOrderCase('demo-001', 'Valid order (qty: 2, unitPrice: 500)', { productId: 101, quantity: 2, unitPrice: 500 }, mode, false),
      evaluateOrderCase('demo-004', 'Negative quantity (qty: -1, unitPrice: 500)', { productId: 101, quantity: -1, unitPrice: 500 }, mode, false),
      evaluateOrderCase('demo-009', 'Ambiguous tax rule (taxExempt: true)', { productId: 101, quantity: 2, unitPrice: 500, taxExempt: true }, mode, true)
    ];
  }

  function buildCurl(item) {
    return (
      'curl -X ' + posixQuote('POST') + ' ' +
      posixQuote('https://apiforge-ofwf.onrender.com/api/demo/orders') + ' \\\n' +
      '  -H ' + posixQuote('Content-Type: application/json') + ' \\\n' +
      '  -H ' + posixQuote('Authorization: [REDACTED]') + ' \\\n' +
      '  -d ' + posixQuote(JSON.stringify(item.body))
    );
  }

  function buildJest(item) {
    var expected = item.expectedStatus || 400;
    return (
      'test(' + JSON.stringify(item.name) + ', async () => {\n' +
      '  const res = await fetch(`${BASE_URL}/api/demo/orders`, {\n' +
      "    method: 'POST',\n" +
      "    headers: { 'Content-Type': 'application/json' },\n" +
      '    body: JSON.stringify(' + JSON.stringify(item.body) + ')\n' +
      '  });\n' +
      '  expect(res.status).toBe(' + expected + ');\n' +
      '});'
    );
  }

  function buildPytest(item) {
    var expected = item.expectedStatus || 400;
    return (
      'def test_' + item.id.replace(/[^a-zA-Z0-9_]/g, '_') + '():\n' +
      '    payload = json.loads(r"""' + JSON.stringify(item.body) + '""")\n' +
      '    res = requests.post(f"{BASE_URL}/api/demo/orders", json=payload, timeout=10)\n' +
      '    assert res.status_code == ' + expected
    );
  }

  function currentInspectorText() {
    var item = currentCases[selectedIndex];
    if (!item) return '';
    if (activeTab === 'curl') return buildCurl(item);
    if (activeTab === 'jest') return buildJest(item);
    if (activeTab === 'pytest') return buildPytest(item);
    return item.assertions.map(function (a) {
      return a.check + ': expected ' + a.expected + ', actual ' + a.actual;
    }).join('\n');
  }

  function renderInspector(animateSwap) {
    var item = currentCases[selectedIndex];
    if (!item || !inspBody) return;

    var paint = function () {
      if (activeTab === 'diff') {
        var rows = item.assertions.map(function (a) {
          var badgeClass = a.ok === true ? 'badge-pass' : a.ok === false ? 'badge-fail' : 'badge-warn';
          var actualClass = a.ok === true ? 'diff-actual-pass' : a.ok === false ? 'diff-actual-fail' : 'diff-actual-warn';
          var verdict = a.ok === true ? 'PASS' : a.ok === false ? 'FAIL' : 'REVIEW';
          return (
            '<div class="diff-item">' +
            '<span class="diff-check">' + escapeHtml(a.check) + '</span>' +
            '<span class="badge ' + badgeClass + '">' + verdict + '</span>' +
            '<div class="diff-values">' +
            '<span>expected: <strong class="diff-expected">' + escapeHtml(a.expected) + '</strong></span>' +
            '<span>actual: <strong class="' + actualClass + '">' + escapeHtml(a.actual) + '</strong></span>' +
            '</div>' +
            '</div>'
          );
        }).join('');
        inspBody.innerHTML =
          '<div class="diff-list">' + rows + '</div>' +
          '<p class="insp-explain">' + escapeHtml(item.explain) + '</p>';
      } else {
        var snippet = activeTab === 'curl' ? buildCurl(item) : activeTab === 'jest' ? buildJest(item) : buildPytest(item);
        inspBody.innerHTML = '<pre class="insp-code">' + escapeHtml(snippet) + '</pre>';
      }
      inspBody.classList.remove('is-swapping');
    };

    if (animateSwap && !reducedMotion) {
      inspBody.classList.add('is-swapping');
      setTimeout(paint, 90);
    } else {
      paint();
    }
  }

  function clearSweepTimers() {
    while (sweepTimers.length) clearTimeout(sweepTimers.pop());
  }

  function renderWorkbench(animateSweep) {
    clearSweepTimers();
    sweepRunId += 1;
    var thisRun = sweepRunId;
    currentCases = buildCases();
    if (!rowsEl) return;
    rowsEl.innerHTML = '';

    var doSweep = animateSweep && !reducedMotion;
    var passed = 0;
    var failed = 0;
    var review = 0;
    var rowButtons = [];

    currentCases.forEach(function (item, idx) {
      if (!doSweep) {
        if (item.status === 'PASS') passed += 1;
        else if (item.status === 'FAIL') failed += 1;
        else review += 1;
      }

      var badgeClass = doSweep
        ? 'badge-pending'
        : (item.status === 'PASS' ? 'badge-pass' : item.status === 'FAIL' ? 'badge-fail' : 'badge-warn');
      var badgeText = doSweep ? 'RUNNING' : item.badge;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sim-row' + (idx === selectedIndex ? ' is-selected' : '');
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', idx === selectedIndex ? 'true' : 'false');
      btn.innerHTML =
        '<span class="sim-id">' + escapeHtml(item.id) + '</span>' +
        '<span class="sim-name">' + escapeHtml(item.name) + '</span>' +
        '<span class="sim-ms">' + escapeHtml(doSweep ? '...' : item.ms) + '</span>' +
        '<span class="badge ' + badgeClass + '">' + escapeHtml(badgeText) + '</span>';

      btn.addEventListener('click', function () {
        selectedIndex = idx;
        rowsEl.querySelectorAll('.sim-row').forEach(function (el, i) {
          el.classList.toggle('is-selected', i === idx);
          el.setAttribute('aria-selected', i === idx ? 'true' : 'false');
        });
        renderInspector(true);
      });

      rowsEl.appendChild(btn);
      rowButtons.push(btn);
    });

    if (!doSweep) {
      if (summaryEl) summaryEl.textContent = passed + ' passed · ' + failed + ' failed · ' + review + ' review';
      renderInspector(false);
      return;
    }

    if (summaryEl) summaryEl.textContent = 'Running 4 checks...';
    rowButtons.forEach(function (btn, idx) {
      var item = currentCases[idx];
      var startTimer = setTimeout(function () {
        if (thisRun !== sweepRunId) return;
        btn.classList.add('is-running');
      }, idx * 85);
      var settleTimer = setTimeout(function () {
        if (thisRun !== sweepRunId) return;
        btn.classList.remove('is-running');
        btn.classList.add('is-settled');
        var badge = btn.querySelector('.badge');
        var ms = btn.querySelector('.sim-ms');
        if (badge) {
          badge.className = 'badge ' + (item.status === 'PASS' ? 'badge-pass' : item.status === 'FAIL' ? 'badge-fail' : 'badge-warn');
          badge.textContent = item.badge;
        }
        if (ms) ms.textContent = item.ms;
        if (item.status === 'PASS') passed += 1;
        else if (item.status === 'FAIL') failed += 1;
        else review += 1;
        if (summaryEl) summaryEl.textContent = passed + ' passed · ' + failed + ' failed · ' + review + ' review';
        if (idx === selectedIndex) renderInspector(false);
      }, idx * 85 + 150);
      sweepTimers.push(startTimer, settleTimer);
    });
  }

  var modeBtns = document.querySelectorAll('.mode-btn');
  modeBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      mode = btn.getAttribute('data-mode') || 'vulnerable';
      modeBtns.forEach(function (other) {
        var active = other === btn;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-checked', active ? 'true' : 'false');
      });
      updateSlidingIndicator(btn.parentElement);
      renderWorkbench(true);
    });
  });

  var presetBtns = document.querySelectorAll('[data-preset]');
  presetBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var key = btn.getAttribute('data-preset');
      var preset = PRESETS[key];
      if (!preset) return;
      if (inpProduct) inpProduct.value = preset.productId;
      if (inpQty) inpQty.value = preset.quantity;
      if (inpPrice) inpPrice.value = preset.unitPrice;
      presetBtns.forEach(function (b) { b.classList.toggle('is-active', b === btn); });
      selectedIndex = 0;
      renderWorkbench(true);
    });
  });

  [inpProduct, inpQty, inpPrice].forEach(function (el) {
    if (!el) return;
    el.addEventListener('input', function () {
      presetBtns.forEach(function (b) { b.classList.remove('is-active'); });
      selectedIndex = 0;
      renderWorkbench(false);
    });
  });

  var payloadForm = document.getElementById('payload-form');
  if (payloadForm) {
    payloadForm.addEventListener('submit', function (e) {
      e.preventDefault();
      selectedIndex = 0;
      renderWorkbench(true);
    });
  }

  var runBtn = document.getElementById('sim-run');
  if (runBtn) {
    runBtn.addEventListener('click', function () {
      renderWorkbench(true);
    });
  }

  var inspTabs = document.querySelectorAll('.insp-tab');
  inspTabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      activeTab = tab.getAttribute('data-tab') || 'diff';
      inspTabs.forEach(function (other) {
        var active = other === tab;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      updateSlidingIndicator(tab.parentElement);
      renderInspector(true);
    });
  });

  /* =========================================================
   * 2. Depth & NDJSON Stream Simulator
   * ======================================================= */
  var DEPTH_SPECS = {
    quick: { label: 'Quick', range: '8–12', chunks: 1, tests: 10, deduped: 0, failIdx: [2, 6] },
    standard: { label: 'Standard', range: '18–22', chunks: 2, tests: 20, deduped: 3, failIdx: [3, 8, 15] },
    deep: { label: 'Deep', range: '35–42', chunks: 4, tests: 38, deduped: 7, failIdx: [4, 11, 19, 27, 33] }
  };

  var streamDepth = 'standard';
  var streamRunId = 0;
  var streamTimers = [];
  var streamClockId = null;

  var streamPhase = document.getElementById('stream-phase');
  var streamClock = document.getElementById('stream-clock');
  var streamFill = document.getElementById('stream-progress-fill');
  var streamBar = document.getElementById('stream-progressbar');
  var streamEta = document.getElementById('stream-eta');
  var streamCounts = document.getElementById('stream-counts');
  var streamLog = document.getElementById('stream-log');
  var streamStartBtn = document.getElementById('stream-start');
  var streamCancelBtn = document.getElementById('stream-cancel');

  function stopStreamTimers() {
    while (streamTimers.length) clearTimeout(streamTimers.pop());
    if (streamClockId) {
      clearInterval(streamClockId);
      streamClockId = null;
    }
  }

  function appendStreamLine(obj) {
    if (!streamLog) return;
    streamLog.textContent += JSON.stringify(obj) + '\n';
    streamLog.scrollTop = streamLog.scrollHeight;
  }

  function setStreamProgress(pct) {
    var clamped = Math.max(0, Math.min(100, pct));
    if (streamFill) streamFill.style.transform = 'scaleX(' + (clamped / 100) + ')';
    if (streamBar) streamBar.setAttribute('aria-valuenow', String(Math.round(clamped)));
  }

  function resetStreamIdle() {
    var spec = DEPTH_SPECS[streamDepth];
    if (streamPhase) streamPhase.textContent = 'Ready — ' + spec.label + ' targets ' + spec.range + ' cases across ' + spec.chunks + (spec.chunks === 1 ? ' chunk' : ' chunks');
    if (streamClock) streamClock.textContent = '0.0s';
    if (streamEta) streamEta.textContent = 'ETA: — (no ETA during AI generation)';
    if (streamCounts) streamCounts.textContent = '0 passed · 0 failed · 0 deduped';
    setStreamProgress(0);
    if (streamLog) streamLog.textContent = '';
    if (streamStartBtn) streamStartBtn.disabled = false;
    if (streamCancelBtn) streamCancelBtn.disabled = true;
  }

  function startStreamSim() {
    stopStreamTimers();
    streamRunId += 1;
    var thisRun = streamRunId;
    var spec = DEPTH_SPECS[streamDepth];
    var startedAt = Date.now();
    var stepMs = reducedMotion ? 10 : 120;

    if (streamLog) streamLog.textContent = '';
    if (streamStartBtn) streamStartBtn.disabled = true;
    if (streamCancelBtn) streamCancelBtn.disabled = false;
    setStreamProgress(0);

    streamClockId = setInterval(function () {
      if (thisRun !== streamRunId) return;
      if (streamClock) streamClock.textContent = ((Date.now() - startedAt) / 1000).toFixed(1) + 's';
    }, 100);

    appendStreamLine({ type: 'start', depth: streamDepth, totalChunks: spec.chunks, target: spec.range });
    var t = 0;
    var foundSoFar = 0;
    var chunkSize = Math.ceil((spec.tests + spec.deduped) / spec.chunks);

    for (var c = 1; c <= spec.chunks; c += 1) {
      (function (chunkIdx) {
        t += stepMs;
        streamTimers.push(setTimeout(function () {
          if (thisRun !== streamRunId) return;
          if (streamPhase) streamPhase.textContent = 'Generating chunk ' + chunkIdx + '/' + spec.chunks + ' (' + foundSoFar + ' found)';
          if (streamEta) streamEta.textContent = 'ETA: — (AI latency unpredictable)';
          appendStreamLine({ type: 'chunk_start', chunkIndex: chunkIdx, totalChunks: spec.chunks });
        }, t));

        t += stepMs * 2;
        streamTimers.push(setTimeout(function () {
          if (thisRun !== streamRunId) return;
          foundSoFar += chunkSize;
          if (streamPhase) streamPhase.textContent = 'Chunk ' + chunkIdx + '/' + spec.chunks + ' complete (' + foundSoFar + ' found)';
          setStreamProgress((chunkIdx / spec.chunks) * 35);
          appendStreamLine({ type: 'chunk_done', chunkIndex: chunkIdx, totalSoFar: foundSoFar, elapsedMs: Date.now() - startedAt });
        }, t));
      })(c);
    }

    t += stepMs * 2;
    streamTimers.push(setTimeout(function () {
      if (thisRun !== streamRunId) return;
      if (streamPhase) streamPhase.textContent = 'Deduplicated ' + spec.deduped + ' overlap(s) · Starting runner';
      if (streamCounts) streamCounts.textContent = '0 passed · 0 failed · ' + spec.deduped + ' deduped';
      appendStreamLine({ type: 'dedupe', beforeCount: foundSoFar, afterCount: spec.tests, deduplicatedCount: spec.deduped });
      setStreamProgress(40);
    }, t));

    var passed = 0;
    var failed = 0;
    var shownTests = Math.min(spec.tests, 8);
    var testGap = reducedMotion ? 10 : 180;

    for (var i = 1; i <= shownTests; i += 1) {
      (function (idx) {
        t += testGap;
        streamTimers.push(setTimeout(function () {
          if (thisRun !== streamRunId) return;
          var isFail = spec.failIdx.indexOf(idx) !== -1;
          if (isFail) failed += 1;
          else passed += 1;
          var remaining = shownTests - idx;
          var etaSec = ((remaining * testGap) / 1000).toFixed(1);
          if (streamPhase) streamPhase.textContent = 'Running test ' + idx + '/' + shownTests + ' (sampled)';
          if (streamEta) streamEta.textContent = 'ETA: ' + etaSec + 's (deterministic runner)';
          if (streamCounts) streamCounts.textContent = passed + ' passed · ' + failed + ' failed · ' + spec.deduped + ' deduped';
          setStreamProgress(40 + (idx / shownTests) * 60);
          appendStreamLine({ type: 'test_done', id: 'test-' + String(idx).padStart(3, '0'), status: isFail ? 'FAIL' : 'PASS', completed: idx, total: shownTests, etaMs: remaining * testGap });
        }, t));
      })(i);
    }

    t += stepMs;
    streamTimers.push(setTimeout(function () {
      if (thisRun !== streamRunId) return;
      stopStreamTimers();
      if (streamPhase) streamPhase.textContent = 'Complete — ' + passed + ' passed, ' + failed + ' failed (' + spec.deduped + ' deduped)';
      if (streamEta) streamEta.textContent = 'ETA: 0.0s';
      setStreamProgress(100);
      appendStreamLine({ type: 'complete', total: spec.tests, passed: passed, failed: failed });
      if (streamStartBtn) streamStartBtn.disabled = false;
      if (streamCancelBtn) streamCancelBtn.disabled = true;
    }, t));
  }

  var depthBtns = document.querySelectorAll('.depth-btn');
  depthBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      stopStreamTimers();
      streamRunId += 1;
      streamDepth = btn.getAttribute('data-depth') || 'standard';
      depthBtns.forEach(function (other) {
        var active = other === btn;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-checked', active ? 'true' : 'false');
      });
      updateSlidingIndicator(btn.parentElement);
      resetStreamIdle();
    });
  });

  if (streamStartBtn) streamStartBtn.addEventListener('click', startStreamSim);
  if (streamCancelBtn) {
    streamCancelBtn.addEventListener('click', function () {
      stopStreamTimers();
      streamRunId += 1;
      if (streamPhase) streamPhase.textContent = 'Cancelled cleanly via AbortController';
      if (streamEta) streamEta.textContent = 'ETA: stopped';
      appendStreamLine({ type: 'cancelled', reason: 'user_aborted' });
      if (streamStartBtn) streamStartBtn.disabled = false;
      if (streamCancelBtn) streamCancelBtn.disabled = true;
    });
  }

  /* =========================================================
   * 3. Literal SSRF Guard Tester (mirrors server/middleware/ssrfGuard.js)
   * ======================================================= */
  function isIpv4(str) {
    var m = str.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return false;
    return [1, 2, 3, 4].every(function (i) { return Number(m[i]) >= 0 && Number(m[i]) <= 255; });
  }

  function ipv4Reason(ip) {
    var p = ip.split('.').map(Number);
    var o1 = p[0], o2 = p[1], o3 = p[2];
    if (o1 === 0) return 'Reserved this-network (0.0.0.0/8)';
    if (o1 === 10) return 'Private RFC1918 (10.0.0.0/8)';
    if (o1 === 100 && o2 >= 64 && o2 <= 127) return 'CGNAT (100.64.0.0/10)';
    if (o1 === 127) return 'Loopback (127.0.0.0/8)';
    if (o1 === 169 && o2 === 254) return 'Link-local / cloud metadata (169.254.0.0/16)';
    if (o1 === 172 && o2 >= 16 && o2 <= 31) return 'Private RFC1918 (172.16.0.0/12)';
    if (o1 === 192 && o2 === 0 && o3 === 2) return 'Documentation TEST-NET-1 (192.0.2.0/24)';
    if (o1 === 192 && o2 === 168) return 'Private RFC1918 (192.168.0.0/16)';
    if (o1 === 198 && (o2 === 18 || o2 === 19)) return 'Benchmarking (198.18.0.0/15)';
    if (o1 === 198 && o2 === 51 && o3 === 100) return 'Documentation TEST-NET-2 (198.51.100.0/24)';
    if (o1 === 203 && o2 === 0 && o3 === 113) return 'Documentation TEST-NET-3 (203.0.113.0/24)';
    if (o1 >= 224 && o1 <= 239) return 'Multicast (224.0.0.0/4)';
    if (o1 >= 240) return 'Reserved / broadcast (240.0.0.0/4)';
    return null;
  }

  function expandIpv6(ip) {
    var addr = String(ip).toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
    if (!addr) return null;
    var lastColon = addr.lastIndexOf(':');
    if (lastColon !== -1 && addr.slice(lastColon + 1).indexOf('.') !== -1) {
      var v4 = addr.slice(lastColon + 1);
      if (!isIpv4(v4)) return null;
      var q = v4.split('.').map(Number);
      addr = addr.slice(0, lastColon + 1) + ((q[0] << 8) | q[1]).toString(16) + ':' + ((q[2] << 8) | q[3]).toString(16);
    }
    var halves = addr.split('::');
    if (halves.length > 2) return null;
    var groups;
    if (halves.length === 2) {
      var left = halves[0] ? halves[0].split(':') : [];
      var right = halves[1] ? halves[1].split(':') : [];
      var missing = 8 - (left.length + right.length);
      if (missing < 0) return null;
      groups = left.concat(Array(missing).fill('0'), right);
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
      return ipv4Reason(mapped) ? 'IPv4-mapped ' + ipv4Reason(mapped) : null;
    }
    if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
      return 'NAT64 reserved prefix (64:ff9b::/96)';
    }
    if (h[0] === 0x2001 && h[1] === 0x0db8) return 'Documentation IPv6 (2001:db8::/32)';
    if ((h[0] & 0xfe00) === 0xfc00) return 'Unique local IPv6 (fc00::/7)';
    if ((h[0] & 0xffc0) === 0xfe80) return 'Link-local IPv6 (fe80::/10)';
    if ((h[0] & 0xff00) === 0xff00) return 'Multicast IPv6 (ff00::/8)';
    return null;
  }

  function checkSsrfUrl(raw) {
    var val = String(raw || '').trim();
    if (!val) return { state: 'blocked', badge: 'BLOCKED', msg: 'Target URL is required.' };
    if (val.indexOf('/api/demo/') === 0) {
      return { state: 'demo', badge: 'ALLOWED (DEMO)', msg: 'Exempt relative /api/demo/ route runs inside the local sandbox.' };
    }
    var parsed;
    try { parsed = new URL(val); } catch (e) {
      return { state: 'blocked', badge: 'BLOCKED', msg: 'Invalid URL format.' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { state: 'blocked', badge: 'BLOCKED', msg: "Unsupported protocol '" + parsed.protocol + "'. Only http: and https: are allowed." };
    }
    var host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost')) {
      return { state: 'blocked', badge: 'BLOCKED', msg: 'Loopback hostname (' + host + ') is restricted.' };
    }
    if (host === 'metadata.google.internal' || host === 'metadata.internal') {
      return { state: 'blocked', badge: 'BLOCKED', msg: 'Cloud metadata endpoint (' + host + ') is restricted.' };
    }
    if (isIpv4(host)) {
      var r4 = ipv4Reason(host);
      if (r4) return { state: 'blocked', badge: 'BLOCKED', msg: r4 + '.' };
      return { state: 'allowed', badge: 'ALLOWED', msg: 'Public IPv4 literal passed. Server pins this IP on dispatch.' };
    }
    if (host.indexOf(':') !== -1) {
      var r6 = ipv6Reason(host);
      if (r6) return { state: 'blocked', badge: 'BLOCKED', msg: r6 + '.' };
      return { state: 'allowed', badge: 'ALLOWED', msg: 'Public IPv6 literal passed. Server pins this IP on dispatch.' };
    }
    return { state: 'allowed', badge: 'ALLOWED', msg: 'Literal check passed for ' + host + '. Server still resolves DNS and pins the IP.' };
  }

  var ssrfInput = document.getElementById('ssrf-input');
  var ssrfForm = document.getElementById('ssrf-form');
  var ssrfVerdict = document.getElementById('ssrf-verdict');
  var ssrfChips = document.querySelectorAll('[data-url]');

  function renderSsrf() {
    if (!ssrfInput || !ssrfVerdict) return;
    var res = checkSsrfUrl(ssrfInput.value);
    ssrfVerdict.className = 'ssrf-verdict ' + (res.state === 'blocked' ? 'is-blocked' : res.state === 'demo' ? 'is-demo' : 'is-allowed');
    var badgeClass = res.state === 'blocked' ? 'badge-fail' : res.state === 'demo' ? 'badge-warn' : 'badge-pass';
    ssrfVerdict.innerHTML = '';
    var badge = document.createElement('span');
    badge.className = 'badge ' + badgeClass;
    badge.textContent = res.badge;
    var msg = document.createElement('span');
    msg.className = 'ssrf-verdict-msg';
    msg.textContent = res.msg;
    ssrfVerdict.appendChild(badge);
    ssrfVerdict.appendChild(msg);
  }

  if (ssrfInput) ssrfInput.addEventListener('input', function () {
    ssrfChips.forEach(function (c) { c.classList.remove('is-active'); });
    renderSsrf();
  });
  if (ssrfForm) ssrfForm.addEventListener('submit', function (e) { e.preventDefault(); renderSsrf(); });
  ssrfChips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      if (ssrfInput) ssrfInput.value = chip.getAttribute('data-url') || '';
      ssrfChips.forEach(function (c) { c.classList.toggle('is-active', c === chip); });
      renderSsrf();
    });
  });

  /* =========================================================
   * 4. CLI Terminal + Interactive 7-Category Explorer
   * ======================================================= */
  var CLI_SNIPPETS = {
    init: {
      code:
        'npm run cli -- init \\\n' +
        '  --target https://api.example.com \\\n' +
        '  --env development,staging,production \\\n' +
        '  --secret API_KEY --yes',
      caption: 'Creates apiforge.config.json with named environment placeholders — secret values stay out of git.'
    },
    import: {
      code:
        'npm run cli -- import openapi.yaml \\\n' +
        '  --out apiforge.suite.json \\\n' +
        '  --depth standard',
      caption: 'Parses OpenAPI 3.0.x / 3.1.x / Swagger 2.0 into a versioned suite file (--max-tests 1–60).'
    },
    run: {
      code:
        'npm run cli -- run apiforge.suite.json \\\n' +
        '  --env staging --secret API_KEY \\\n' +
        '  --concurrency 3 --delay-ms 200 \\\n' +
        '  --ci --format junit',
      caption: 'Reuses the exact deterministic backend runner and SSRF guard. Supports text, json, junit, sarif, and summary.'
    },
    summary: {
      code:
        'npm run cli -- run apiforge.suite.json \\\n' +
        '  --env staging --format summary\n\n' +
        '| Status | Count |\n' +
        '| --- | ---: |\n' +
        '| Passed | 14 |\n' +
        '| Failed | 1 |',
      caption: 'Emits a clean Markdown summary table ready for GitHub Actions job summaries or PR comments.'
    }
  };

  var cliCode = document.getElementById('cli-code');
  var cliCaption = document.getElementById('cli-caption');
  var cliTabs = document.querySelectorAll('.cli-tab');
  var activeCli = 'init';

  function renderCli(animateSwap) {
    var entry = CLI_SNIPPETS[activeCli];
    if (!entry || !cliCode) return;
    var paint = function () {
      cliCode.textContent = entry.code;
      if (cliCaption) cliCaption.textContent = entry.caption;
      cliCode.classList.remove('is-swapping');
    };
    if (animateSwap && !reducedMotion) {
      cliCode.classList.add('is-swapping');
      setTimeout(paint, 90);
    } else {
      paint();
    }
  }

  cliTabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      activeCli = tab.getAttribute('data-cli') || 'init';
      cliTabs.forEach(function (other) {
        var active = other === tab;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      updateSlidingIndicator(tab.parentElement);
      renderCli(true);
    });
  });

  var CAT_EXAMPLES = {
    happy_path: { expect: 'Expected: 201', tone: 'badge-pass', body: { productId: 101, quantity: 2, unitPrice: 500 } },
    missing_field: { expect: 'Expected: 400', tone: 'badge-fail', body: { productId: 101, unitPrice: 500 } },
    type_validation: { expect: 'Expected: 400', tone: 'badge-fail', body: { productId: 101, quantity: 'two', unitPrice: 500 } },
    boundary: { expect: 'Expected: 400', tone: 'badge-fail', body: { productId: 101, quantity: 0, unitPrice: 500 } },
    business_rule: { expect: 'Expected: 400', tone: 'badge-fail', body: { productId: 101, quantity: -1, unitPrice: 500 } },
    malformed_input: { expect: 'Expected: 400', tone: 'badge-fail', body: {} },
    inconsistent_data: { expect: 'Needs review', tone: 'badge-warn', body: { productId: 101, quantity: 2, unitPrice: 500, totalPrice: 1 } }
  };

  var catBtns = document.querySelectorAll('[data-cat]');
  var catTitle = document.getElementById('cat-preview-title');
  var catExpect = document.getElementById('cat-preview-expect');
  var catBody = document.getElementById('cat-preview-body');

  function renderCat(key) {
    var ex = CAT_EXAMPLES[key];
    if (!ex) return;
    if (catTitle) catTitle.textContent = key;
    if (catExpect) {
      catExpect.className = 'badge ' + ex.tone;
      catExpect.textContent = ex.expect;
    }
    if (catBody) catBody.textContent = 'POST /api/demo/orders\n' + JSON.stringify(ex.body, null, 2);
  }

  catBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var key = btn.getAttribute('data-cat');
      catBtns.forEach(function (b) {
        var active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderCat(key);
    });
  });

  /* =========================================================
   * 5. Copy Helpers, Theme Toggle & Scroll Reveals
   * ======================================================= */
  function bindCopy(btnId, getText) {
    var btn = document.getElementById(btnId);
    if (!btn) return;
    btn.addEventListener('click', function () {
      var label = btn.querySelector('span');
      var text = getText();
      if (!navigator.clipboard || !navigator.clipboard.writeText) return;
      navigator.clipboard.writeText(text).then(function () {
        btn.classList.add('is-copied');
        if (label) label.textContent = 'Copied';
        setTimeout(function () {
          btn.classList.remove('is-copied');
          if (label) label.textContent = 'Copy';
        }, 1600);
      });
    });
  }

  bindCopy('insp-copy', currentInspectorText);
  bindCopy('cli-copy', function () { return (CLI_SNIPPETS[activeCli] && CLI_SNIPPETS[activeCli].code) || ''; });
  bindCopy('qs-copy', function () { var el = document.getElementById('qs-code'); return el ? el.textContent : ''; });

  var themeToggle = document.getElementById('theme-toggle');
  function syncThemeButton() {
    if (!themeToggle) return;
    var isLight = document.documentElement.dataset.theme === 'light';
    themeToggle.setAttribute('aria-checked', isLight ? 'true' : 'false');
    themeToggle.setAttribute('aria-label', isLight ? 'Switch to dark theme' : 'Switch to light theme');
  }

  if (themeToggle) {
    themeToggle.addEventListener('click', function () {
      var isLight = document.documentElement.dataset.theme === 'light';
      if (isLight) delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = 'light';
      try { localStorage.setItem('apiforge_docs_theme', isLight ? 'dark' : 'light'); } catch (e) {}
      syncThemeButton();
    });
  }

  // Progressive-enhancement scroll reveals (content stays visible without JS)
  if (!reducedMotion && 'IntersectionObserver' in window) {
    var sections = document.querySelectorAll('[data-reveal]');
    sections.forEach(function (sec) {
      var rect = sec.getBoundingClientRect();
      if (rect.top > window.innerHeight * 0.96) {
        sec.classList.add('reveal-ready');
      }
    });
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-revealed');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08 });
    sections.forEach(function (sec) {
      if (sec.classList.contains('reveal-ready')) observer.observe(sec);
    });
  }

  syncThemeButton();
  renderWorkbench(false);
  resetStreamIdle();
  renderSsrf();
  renderCli(false);
  renderCat('happy_path');
  requestAnimationFrame(initAllIndicators);
})();
