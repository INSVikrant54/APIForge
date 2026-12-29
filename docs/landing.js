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

  /* Safe token-based highlighter (zero purple; escapes raw text before wrapping) */
  function highlightCode(text, lang) {
    var src = String(text || '');
    if (lang === 'json') {
      return escapeHtml(src).replace(
        /("(\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?)/g,
        function (match) {
          if (match.charAt(0) === '"') {
            return match.slice(-1) === ':'
              ? '<span class="tok-key">' + match + '</span>'
              : '<span class="tok-str">' + match + '</span>';
          }
          if (match === 'true' || match === 'false' || match === 'null') {
            return '<span class="tok-kw">' + match + '</span>';
          }
          return '<span class="tok-num">' + match + '</span>';
        }
      );
    }

    if (lang === 'xml') {
      return escapeHtml(src).replace(
        /(&lt;\/?[\w:-]+|\/?&gt;|\b[\w:-]+=(?=&quot;|")|&quot;[^&]*&quot;|"[^"]*")/g,
        function (match) {
          if (match.indexOf('&lt;') === 0 || match === '&gt;' || match === '/&gt;') {
            return '<span class="tok-kw">' + match + '</span>';
          }
          if (match.charAt(0) === '"' || match.indexOf('&quot;') === 0) {
            return '<span class="tok-str">' + match + '</span>';
          }
          return '<span class="tok-key">' + match + '</span>';
        }
      );
    }

    if (lang === 'shell') {
      return src.split('\n').map(function (line) {
        if (/^\s*#/.test(line)) return '<span class="tok-com">' + escapeHtml(line) + '</span>';
        return escapeHtml(line).replace(
          /('[^']*'|\s--?[\w-]+|\b(?:curl|npm|node|apiforge|git|cd|export)\b)/g,
          function (match) {
            if (match.charAt(0) === "'") return '<span class="tok-str">' + match + '</span>';
            if (match.trim().charAt(0) === '-') return '<span class="tok-key">' + match + '</span>';
            return '<span class="tok-kw">' + match + '</span>';
          }
        );
      }).join('\n');
    }

    if (lang === 'js' || lang === 'py') {
      var kwRe = lang === 'js'
        ? /\b(const|let|await|async|test|expect|process|env|return|true|false|null|JSON|stringify)\b/g
        : /\b(import|def|assert|os|environ|get|json|loads|requests|post|timeout|True|False|None|in)\b/g;
      var tokenRe = lang === 'py'
        ? /(r?"""(?:[^"\\]|\\.|"(?!""))*"""|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|[a-zA-Z_]\w*)/g
        : /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|[a-zA-Z_]\w*)/g;
      return src.split('\n').map(function (line) {
        if ((lang === 'js' && /^\s*\/\//.test(line)) || (lang === 'py' && /^\s*#/.test(line))) {
          return '<span class="tok-com">' + escapeHtml(line) + '</span>';
        }
        return escapeHtml(line).replace(
          tokenRe,
          function (match) {
            if (match.charAt(0) === '"' || match.charAt(0) === "'" || match.indexOf('r"""') === 0) {
              return '<span class="tok-str">' + match + '</span>';
            }
            if (/^\d/.test(match)) {
              return '<span class="tok-num">' + match + '</span>';
            }
            kwRe.lastIndex = 0;
            return kwRe.test(match) ? '<span class="tok-kw">' + match + '</span>' : match;
          }
        );
      }).join('\n');
    }

    return escapeHtml(src);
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

  /* Roving keyboard support for horizontal radio/tab groups */
  function bindRovingKeys(selector) {
    document.querySelectorAll(selector).forEach(function (group) {
      group.addEventListener('keydown', function (e) {
        var keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
        if (keys.indexOf(e.key) === -1) return;
        var items = Array.prototype.slice.call(group.querySelectorAll('button'));
        var idx = items.indexOf(document.activeElement);
        if (idx === -1) return;
        e.preventDefault();
        var next = idx;
        if (e.key === 'ArrowRight') next = (idx + 1) % items.length;
        else if (e.key === 'ArrowLeft') next = (idx - 1 + items.length) % items.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = items.length - 1;
        items[next].focus();
        items[next].click();
      });
    });
  }

  /* =========================================================
   * 0. Mobile Navigation Drawer
   * ======================================================= */
  var navMenuBtn = document.getElementById('nav-menu-btn');
  var mobileNav = document.getElementById('mobile-nav');
  if (navMenuBtn && mobileNav) {
    navMenuBtn.addEventListener('click', function () {
      var open = navMenuBtn.getAttribute('aria-expanded') === 'true';
      navMenuBtn.setAttribute('aria-expanded', open ? 'false' : 'true');
      mobileNav.hidden = open;
    });
    mobileNav.querySelectorAll('a').forEach(function (link) {
      link.addEventListener('click', function () {
        navMenuBtn.setAttribute('aria-expanded', 'false');
        mobileNav.hidden = true;
      });
    });
  }

  var heroTryBtn = document.getElementById('hero-try-btn');
  if (heroTryBtn) {
    heroTryBtn.addEventListener('click', function () {
      var workbenchEl = document.querySelector('.workbench');
      var qtyInput = document.getElementById('inp-qty');
      if (workbenchEl) {
        var rect = workbenchEl.getBoundingClientRect();
        var needsScroll = rect.top < 72 || rect.bottom > window.innerHeight;
        if (needsScroll) {
          workbenchEl.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
        }
      }
      if (typeof runWorkbenchWithFeedback === 'function') {
        runWorkbenchWithFeedback(true);
      }
      if (qtyInput) {
        setTimeout(function () {
          qtyInput.focus({ preventScroll: true });
          qtyInput.select();
        }, reducedMotion ? 0 : 140);
      }
    });
  }

  /* =========================================================
   * 1. Editable Hero Order API Workbench
   * ======================================================= */
  var ENV_URLS = {
    local: { base: 'http://localhost:5000', path: '/api/demo/orders' },
    staging: { base: 'https://staging.api.example.com', path: '/orders' }
  };

  var PRESETS = {
    valid: { productId: '101', quantity: '2', unitPrice: '500' },
    negative: { productId: '101', quantity: '-1', unitPrice: '500' },
    string: { productId: '101', quantity: 'two', unitPrice: '500' },
    zero: { productId: '101', quantity: '0', unitPrice: '500' }
  };

  var mode = 'vulnerable';
  var envTarget = 'local';
  var reviewConfirmed = false;
  var selectedIndex = 0;
  var activeTab = 'diff';
  var currentCases = [];

  function parseInputValue(raw) {
    var trimmed = String(raw == null ? '' : raw).trim();
    if (trimmed === '') return '';
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
    return trimmed;
  }

  function evaluateOrderCase(id, name, body, backendMode, gated) {
    if (gated && !reviewConfirmed) {
      return {
        id: id,
        name: name,
        ms: '--',
        status: 'WARN',
        badge: 'REVIEW',
        body: body,
        gated: true,
        expectedStatus: 400,
        explain: 'Ambiguous contract behavior stays paused behind requiresReview until confirmed.',
        assertions: [{ check: 'requiresReview', expected: 'confirmed', actual: 'unconfirmed', ok: null }]
      };
    }

    if (gated && reviewConfirmed) {
      var actualGated = backendMode === 'safe' ? 400 : 201;
      var okGated = actualGated === 400;
      return {
        id: id,
        name: name,
        ms: okGated ? '9ms' : '12ms',
        status: okGated ? 'PASS' : 'FAIL',
        badge: (okGated ? 'PASS · ' : 'FAIL · ') + actualGated,
        body: body,
        gated: true,
        expectedStatus: 400,
        explain: okGated
          ? 'Confirmed expectation enforced: safe handler rejected taxExempt without exemption ID (400).'
          : 'Confirmed expectation caught defect: vulnerable handler accepted taxExempt without verification (201).',
        assertions: [{ check: 'status', expected: '400', actual: String(actualGated), ok: okGated }]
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
      assertions.push(
        isValidInput
          ? { check: 'body.order.totalPrice', expected: String(computedTotal), actual: String(computedTotal), ok: true }
          : { check: 'body.order.totalPrice', expected: 'rejected', actual: String(computedTotal), ok: false }
      );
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
      badge: (passed ? 'PASS · ' : 'FAIL · ') + actualStatus,
      body: body,
      gated: false,
      expectedStatus: expectedStatus,
      explain: explain,
      assertions: assertions
    };
  }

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
    // Matches server/utils/curlGenerator.js: POSIX single quotes + REDACTED_FOR_SECURITY
    var target = ENV_URLS[envTarget];
    return (
      'curl -X ' + posixQuote('POST') + ' ' +
      posixQuote(target.base + target.path) + ' \\\n' +
      '  -H ' + posixQuote('Content-Type: application/json') + ' \\\n' +
      '  -H ' + posixQuote('Authorization: REDACTED_FOR_SECURITY') + ' \\\n' +
      '  -d ' + posixQuote(JSON.stringify(item.body))
    );
  }

  function buildJest(item) {
    // Matches client/src/utils/exportJest.js: TEST_API_BASE_URL
    var target = ENV_URLS[envTarget];
    var expected = item.expectedStatus || 400;
    return (
      "const BASE_URL = process.env.TEST_API_BASE_URL || '" + target.base + "';\n\n" +
      'test(' + JSON.stringify(item.name) + ', async () => {\n' +
      '  const res = await fetch(`${BASE_URL}' + target.path + '`, {\n' +
      "    method: 'POST',\n" +
      "    headers: { 'Content-Type': 'application/json' },\n" +
      '    body: JSON.stringify(' + JSON.stringify(item.body) + ')\n' +
      '  });\n' +
      '  expect(res.status).toBe(' + expected + ');\n' +
      '});'
    );
  }

  function buildPytest(item) {
    // Matches client/src/utils/exportPytest.js: TEST_API_BASE_URL + json.loads(r"""...""")
    var target = ENV_URLS[envTarget];
    var expected = item.expectedStatus || 400;
    return (
      'BASE_URL = os.environ.get("TEST_API_BASE_URL", "' + target.base + '")\n\n' +
      'def test_' + item.id.replace(/[^a-zA-Z0-9_]/g, '_') + '():\n' +
      '    payload = json.loads(r"""' + JSON.stringify(item.body) + '""")\n' +
      '    res = requests.post(f"{BASE_URL}' + target.path + '", json=payload, timeout=10)\n' +
      '    assert res.status_code == ' + expected
    );
  }

  function buildPostman(item) {
    // Matches client/src/utils/exportPostman.js: keeps {{var}} templates, strips literal secrets
    var target = ENV_URLS[envTarget];
    return JSON.stringify({
      info: {
        name: 'APIForge Verification Suite',
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
      },
      item: [{
        name: item.name,
        request: {
          method: 'POST',
          header: [
            { key: 'Content-Type', value: 'application/json' },
            { key: 'Authorization', value: 'Bearer {{apiToken}}' }
          ],
          url: { raw: '{{baseUrl}}' + target.path },
          body: { mode: 'raw', raw: JSON.stringify(item.body) }
        }
      }],
      variable: [{ key: 'baseUrl', value: target.base, type: 'string' }]
    }, null, 2);
  }

  function currentInspectorText() {
    var item = currentCases[selectedIndex];
    if (!item) return '';
    if (activeTab === 'curl') return buildCurl(item);
    if (activeTab === 'jest') return buildJest(item);
    if (activeTab === 'pytest') return buildPytest(item);
    if (activeTab === 'postman') return buildPostman(item);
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

        var reviewHtml = '';
        if (item.gated) {
          reviewHtml =
            '<div class="review-action">' +
            '<span>' + (reviewConfirmed
              ? 'Expectation confirmed &mdash; included in deterministic suite.'
              : 'Gated behind <code>requiresReview</code> until confirmed.') + '</span>' +
            '<button type="button" id="confirm-review-btn" class="btn-run' + (reviewConfirmed ? '' : ' btn-run-accent') + '">' +
            (reviewConfirmed ? 'Reset to review' : 'Confirm expectation (400)') +
            '</button>' +
            '</div>';
        }

        inspBody.innerHTML =
          '<div class="diff-list">' + rows + '</div>' +
          '<p class="insp-explain">' + escapeHtml(item.explain) + '</p>' +
          reviewHtml;

        var confirmBtn = document.getElementById('confirm-review-btn');
        if (confirmBtn) {
          confirmBtn.addEventListener('click', function () {
            reviewConfirmed = !reviewConfirmed;
            renderWorkbench();
          });
        }
      } else {
        var lang = activeTab === 'curl' ? 'shell' : activeTab === 'jest' ? 'js' : activeTab === 'pytest' ? 'py' : 'json';
        var snippet = activeTab === 'curl'
          ? buildCurl(item)
          : activeTab === 'jest'
            ? buildJest(item)
            : activeTab === 'pytest'
              ? buildPytest(item)
              : buildPostman(item);
        inspBody.innerHTML = '<pre class="insp-code">' + highlightCode(snippet, lang) + '</pre>';
      }
      inspBody.classList.remove('is-swapping');
    };

    if (animateSwap && !reducedMotion) {
      inspBody.classList.add('is-swapping');
      setTimeout(paint, 70);
    } else {
      paint();
    }
  }

  var runTimers = [];
  var workbenchHighlightTimer = null;
  var runSeq = 0;

  function clearRunTimers() {
    runSeq += 1;
    while (runTimers.length) clearTimeout(runTimers.pop());
  }

  function highlightWorkbench() {
    var wb = document.querySelector('.workbench');
    if (!wb) return;
    wb.classList.add('is-highlighted');
    if (workbenchHighlightTimer) clearTimeout(workbenchHighlightTimer);
    workbenchHighlightTimer = setTimeout(function () {
      wb.classList.remove('is-highlighted');
    }, reducedMotion ? 300 : 550);
  }

  function renderWorkbench() {
    clearRunTimers();
    currentCases = buildCases();
    if (!rowsEl) return;
    rowsEl.innerHTML = '';

    var passed = 0;
    var failed = 0;
    var review = 0;

    currentCases.forEach(function (item, idx) {
      if (item.status === 'PASS') passed += 1;
      else if (item.status === 'FAIL') failed += 1;
      else review += 1;

      var badgeClass = item.status === 'PASS' ? 'badge-pass' : item.status === 'FAIL' ? 'badge-fail' : 'badge-warn';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sim-row' + (idx === selectedIndex ? ' is-selected' : '');
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', idx === selectedIndex ? 'true' : 'false');
      btn.innerHTML =
        '<span class="sim-id">' + escapeHtml(item.id) + '</span>' +
        '<span class="sim-name">' + escapeHtml(item.name) + '</span>' +
        '<span class="sim-ms">' + escapeHtml(item.ms) + '</span>' +
        '<span class="badge ' + badgeClass + '">' + escapeHtml(item.badge) + '</span>';

      btn.addEventListener('click', function () {
        selectedIndex = idx;
        rowsEl.querySelectorAll('.sim-row').forEach(function (el, i) {
          el.classList.toggle('is-selected', i === idx);
          el.setAttribute('aria-selected', i === idx ? 'true' : 'false');
        });
        renderInspector(true);
      });

      rowsEl.appendChild(btn);
    });

    if (summaryEl) {
      summaryEl.textContent = passed + ' passed · ' + failed + ' failed · ' + review + ' review';
    }
    renderInspector(false);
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
      renderWorkbench();
    });
  });

  var envBtns = document.querySelectorAll('.env-btn');
  envBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      envTarget = btn.getAttribute('data-env') || 'local';
      envBtns.forEach(function (other) {
        var active = other === btn;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-checked', active ? 'true' : 'false');
      });
      updateSlidingIndicator(btn.parentElement);
      renderInspector(true);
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
      renderWorkbench();
    });
  });

  [inpProduct, inpQty, inpPrice].forEach(function (el) {
    if (!el) return;
    el.addEventListener('input', function () {
      presetBtns.forEach(function (b) { b.classList.remove('is-active'); });
      selectedIndex = 0;
      renderWorkbench();
    });
  });

  var payloadForm = document.getElementById('payload-form');
  if (payloadForm) {
    payloadForm.addEventListener('submit', function (e) {
      e.preventDefault();
      selectedIndex = 0;
      renderWorkbench();
    });
  }

  var summaryPulseTimer = null;
  function pulseSummary() {
    if (!summaryEl || reducedMotion) return;
    summaryEl.classList.add('is-updated');
    if (summaryPulseTimer) clearTimeout(summaryPulseTimer);
    summaryPulseTimer = setTimeout(function () {
      summaryEl.classList.remove('is-updated');
    }, 550);
  }

  function runWorkbenchWithFeedback(withHighlight) {
    renderWorkbench();
    if (withHighlight) highlightWorkbench();
    if (reducedMotion || !rowsEl) {
      pulseSummary();
      return;
    }

    var thisRun = runSeq;
    var rowBtns = Array.prototype.slice.call(rowsEl.querySelectorAll('.sim-row'));
    var casesSnapshot = currentCases.slice();
    var passed = 0;
    var failed = 0;
    var review = 0;

    if (summaryEl) summaryEl.textContent = 'Running ' + rowBtns.length + ' checks...';
    rowBtns.forEach(function (btn, idx) {
      var item = casesSnapshot[idx];
      var badge = btn.querySelector('.badge');
      var ms = btn.querySelector('.sim-ms');
      if (!item) return;

      btn.classList.add('is-checking');
      if (badge) {
        badge.className = 'badge badge-pending';
        badge.textContent = 'CHECKING';
      }
      if (ms) ms.textContent = '...';

      var settle = setTimeout(function () {
        if (thisRun !== runSeq) return;
        btn.classList.remove('is-checking');
        if (badge) {
          badge.className = 'badge ' + (item.status === 'PASS' ? 'badge-pass' : item.status === 'FAIL' ? 'badge-fail' : 'badge-warn');
          badge.textContent = item.badge;
        }
        if (ms) ms.textContent = item.ms;
        if (item.status === 'PASS') passed += 1;
        else if (item.status === 'FAIL') failed += 1;
        else review += 1;
        if (idx === rowBtns.length - 1 && summaryEl) {
          summaryEl.textContent = passed + ' passed · ' + failed + ' failed · ' + review + ' review';
          pulseSummary();
        }
      }, (idx + 1) * 75);
      runTimers.push(settle);
    });
  }

  var runBtn = document.getElementById('sim-run');
  if (runBtn) {
    runBtn.addEventListener('click', function () {
      runWorkbenchWithFeedback(true);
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
   * 2. Depth & NDJSON Stream Simulator (matches depthConfig.js!)
   *    Math.ceil(targetMax / 15): quick=1, standard=2, deep=3
   * ======================================================= */
  var DEPTH_SPECS = {
    quick: { label: 'Quick', range: '8–12', chunks: 1, tests: 10, deduped: 0, failIdx: [2, 6] },
    standard: { label: 'Standard', range: '18–22', chunks: 2, tests: 20, deduped: 3, failIdx: [3, 8, 15] },
    deep: { label: 'Deep', range: '35–42', chunks: 3, tests: 38, deduped: 7, failIdx: [4, 11, 19, 27, 33] }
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

  function setIndeterminate(on) {
    if (!streamBar || !streamFill) return;
    streamBar.classList.toggle('is-indeterminate', on);
    if (on) {
      streamFill.style.transform = '';
      streamBar.removeAttribute('aria-valuenow');
    }
  }

  function setStreamProgress(pct) {
    setIndeterminate(false);
    var clamped = Math.max(0, Math.min(100, pct));
    if (streamFill) streamFill.style.transform = 'scaleX(' + (clamped / 100) + ')';
    if (streamBar) streamBar.setAttribute('aria-valuenow', String(Math.round(clamped)));
  }

  function resetStreamIdle() {
    var spec = DEPTH_SPECS[streamDepth];
    if (streamPhase) {
      streamPhase.textContent = 'Ready — ' + spec.label + ' targets ' + spec.range + ' cases across ' + spec.chunks + (spec.chunks === 1 ? ' chunk' : ' chunks');
    }
    if (streamClock) streamClock.textContent = '0.0s';
    if (streamEta) streamEta.textContent = 'ETA: — (no ETA during AI generation)';
    if (streamCounts) streamCounts.textContent = '0 passed · 0 failed · 0 deduped';
    setStreamProgress(0);
    if (streamLog) {
      streamLog.classList.add('is-idle');
      streamLog.innerHTML = '<span class="tok-com">' +
        escapeHtml('// Click "Simulate run" to replay NDJSON events for ' + spec.label + ' (' + spec.chunks + (spec.chunks === 1 ? ' chunk' : ' chunks') + ')') +
        '</span>\n';
    }
    if (streamStartBtn) streamStartBtn.disabled = false;
    if (streamCancelBtn) streamCancelBtn.disabled = true;
  }

  function startStreamSim() {
    stopStreamTimers();
    streamRunId += 1;
    var thisRun = streamRunId;
    var spec = DEPTH_SPECS[streamDepth];
    var startedAt = Date.now();
    var stepMs = reducedMotion ? 10 : 140;

    if (streamLog) {
      streamLog.classList.remove('is-idle');
      streamLog.textContent = '';
    }
    if (streamStartBtn) streamStartBtn.disabled = true;
    if (streamCancelBtn) streamCancelBtn.disabled = false;
    setIndeterminate(true);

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
          if (streamPhase) streamPhase.textContent = 'Phase 1/2 · Chunk ' + chunkIdx + '/' + spec.chunks + ' (' + foundSoFar + ' found)';
          if (streamEta) streamEta.textContent = 'ETA: — (AI latency unpredictable)';
          appendStreamLine({ type: 'chunk_start', chunkIndex: chunkIdx, totalChunks: spec.chunks });
        }, t));

        t += stepMs * 2;
        streamTimers.push(setTimeout(function () {
          if (thisRun !== streamRunId) return;
          foundSoFar += chunkSize;
          if (streamPhase) streamPhase.textContent = 'Phase 1/2 · Chunk ' + chunkIdx + '/' + spec.chunks + ' done (' + foundSoFar + ' found)';
          appendStreamLine({ type: 'chunk_done', chunkIndex: chunkIdx, totalSoFar: foundSoFar, elapsedMs: Date.now() - startedAt });
        }, t));
      })(c);
    }

    t += stepMs * 2;
    streamTimers.push(setTimeout(function () {
      if (thisRun !== streamRunId) return;
      if (streamPhase) streamPhase.textContent = 'Deduplicated ' + spec.deduped + ' overlap(s) · Phase 2/2 starting';
      if (streamCounts) streamCounts.textContent = '0 passed · 0 failed · ' + spec.deduped + ' deduped';
      appendStreamLine({ type: 'dedupe', beforeCount: foundSoFar, afterCount: spec.tests, deduplicatedCount: spec.deduped });
      setStreamProgress(0);
    }, t));

    var passed = 0;
    var failed = 0;
    var shownTests = Math.min(spec.tests, 8);
    var testGap = reducedMotion ? 10 : 170;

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
          if (streamPhase) streamPhase.textContent = 'Phase 2/2 · Test ' + idx + '/' + shownTests + ' (sampled)';
          if (streamEta) streamEta.textContent = 'ETA: ' + etaSec + 's (deterministic runner)';
          if (streamCounts) streamCounts.textContent = passed + ' passed · ' + failed + ' failed · ' + spec.deduped + ' deduped';
          setStreamProgress((idx / shownTests) * 100);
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
      setIndeterminate(false);
      if (streamPhase) streamPhase.textContent = 'Cancelled cleanly via AbortController';
      if (streamEta) streamEta.textContent = 'ETA: stopped';
      appendStreamLine({ type: 'cancelled', reason: 'user_aborted' });
      if (streamStartBtn) streamStartBtn.disabled = false;
      if (streamCancelBtn) streamCancelBtn.disabled = true;
    });
  }

  /* =========================================================
   * 3. Security Probes: Literal SSRF Tester + Redaction / Cap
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
      return { state: 'demo', badge: 'ALLOWED (DEMO)', msg: 'Exempt relative /api/demo/ route dispatches to 127.0.0.1:5000.' };
    }
    var parsed;
    try { parsed = new URL(val); } catch (e) {
      return { state: 'blocked', badge: 'BLOCKED', msg: 'Invalid URL format.' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { state: 'blocked', badge: 'BLOCKED', msg: "Unsupported protocol '" + parsed.protocol + "'. Only http: and https: are allowed." };
    }
    var host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    var port = String(parsed.port || (parsed.protocol === 'http:' ? '80' : '443'));
    if ((host === 'localhost' || host === '127.0.0.1' || host === '::1') && port === '5000' && parsed.pathname.indexOf('/api/demo/') === 0) {
      return { state: 'demo', badge: 'ALLOWED (DEMO)', msg: 'Local demo route on matching localPort (5000) is permitted.' };
    }
    if (host === 'localhost' || host.endsWith('.localhost')) {
      return { state: 'blocked', badge: 'BLOCKED', msg: 'Loopback hostname (' + host + ':' + port + ') is blocked unless /api/demo/ on localPort 5000.' };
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

  var secTabs = document.querySelectorAll('.sec-tab');
  var secSsrfPanel = document.getElementById('sec-panel-ssrf');
  var secRedactPanel = document.getElementById('sec-panel-redact');
  secTabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      var target = tab.getAttribute('data-sec');
      secTabs.forEach(function (other) {
        var active = other === tab;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      updateSlidingIndicator(tab.parentElement);
      if (secSsrfPanel) secSsrfPanel.hidden = target !== 'ssrf';
      if (secRedactPanel) secRedactPanel.hidden = target !== 'redact';
    });
  });

  var showRawHeaders = false;
  var redactToggle = document.getElementById('redact-toggle');
  var redactCode = document.getElementById('redact-code');
  var capCode = document.getElementById('cap-code');

  function renderRedactPreview() {
    if (!redactCode) return;
    var val = function (raw) { return showRawHeaders ? raw : '[REDACTED]'; };
    var sample = {
      'content-type': 'application/json',
      authorization: val('Bearer demo_example_token'),
      cookie: val('session=demo_cookie'),
      'set-cookie': val('session=demo_next; HttpOnly'),
      'x-api-key': val('demo_key_placeholder'),
      'proxy-authorization': val('Basic ZGVtbzpkZW1v'),
      'x-auth-token': val('demo_auth_token'),
      'x-access-token': val('demo_access_token'),
      'api-key': val('demo_api_key'),
      'x-gemini-api-key': val('demo_byok_placeholder')
    };
    redactCode.innerHTML = highlightCode(JSON.stringify(sample, null, 2), 'json');
    if (redactToggle) redactToggle.textContent = showRawHeaders ? 'Show redacted' : 'Show placeholder raw';
  }

  if (redactToggle) {
    redactToggle.addEventListener('click', function () {
      showRawHeaders = !showRawHeaders;
      renderRedactPreview();
    });
  }

  if (capCode) {
    capCode.innerHTML = highlightCode(
      '// server/services/httpExecutor.js\n' +
      'export const MAX_RESPONSE_BYTES = 100 * 1024; // 102,400 bytes\n\n' +
      '// Chunk 1: 65,536 bytes -> buffered (total: 65,536)\n' +
      '// Chunk 2: 65,536 bytes -> sliced to 36,864 (total: 102,400)\n' +
      '// res.destroy(); req.destroy(); -> { truncated: true }',
      'js'
    );
  }

  /* =========================================================
   * 4. Compact 7-Category Explorer
   * ======================================================= */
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
    if (catBody) {
      catBody.innerHTML =
        '<span class="tok-kw">POST</span> /api/demo/orders\n' +
        highlightCode(JSON.stringify(ex.body, null, 2), 'json');
    }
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
   * 5. CLI Commands + All 5 Output Reporter Previews
   * ======================================================= */
  var CLI_SNIPPETS = {
    init: {
      code:
        'apiforge init \\\n' +
        '  --target https://staging.api.example.com \\\n' +
        '  --env development,staging,production \\\n' +
        '  --secret API_KEY --yes',
      caption: 'Creates apiforge.config.json with placeholder names only — secret values stay out of git.'
    },
    import: {
      code:
        'apiforge import openapi.yaml \\\n' +
        '  --out apiforge.suite.json \\\n' +
        '  --depth deep --max-tests 45',
      caption: 'Converts OpenAPI 3.0.x / 3.1.x / Swagger 2.0 into a suite file (--max-tests 1–60).'
    },
    run: {
      code:
        'apiforge run apiforge.suite.json \\\n' +
        '  --env staging --secret API_KEY \\\n' +
        '  --concurrency 3 --delay-ms 200 \\\n' +
        '  --ci --format sarif',
      caption: 'Runs the shared deterministic runner + SSRF guard (no bypass flag). --ci defaults to junit.'
    }
  };

  var FMT_SNIPPETS = {
    text: {
      lang: 'plain',
      code:
        'APIForge run - suite: Orders API - environment: staging\n' +
        'Total: 3  Passed: 1  Failed: 1  Errors: 0  Needs review: 1  Skipped: 0  Duration: 34ms\n\n' +
        'Issues:\n' +
        '  [FAIL] demo-004 - Negative quantity: Expected HTTP 400, but received 201\n' +
        '  [NEEDS REVIEW] demo-009 - Tax exempt rule: Expected behavior must be confirmed',
      caption: 'Human-readable summary with explicit FAIL, ERROR, and NEEDS REVIEW sections.'
    },
    json: {
      lang: 'json',
      code: JSON.stringify({
        suite: 'Orders API',
        environment: 'staging',
        summary: { total: 3, passed: 1, failed: 1, errors: 0, skipped: 0, needsReview: 1, durationMs: 34 },
        results: [{ id: 'demo-004', status: 'FAIL', failureReason: 'Expected HTTP 400, but received 201' }]
      }, null, 2),
      caption: 'Machine-parseable JSON document for custom CI gates and scripts.'
    },
    junit: {
      lang: 'xml',
      code:
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<testsuite name="Orders API" tests="3" failures="2" errors="0" skipped="0" time="0.034">\n' +
        '  <testcase name="Valid order" classname="demo-001" time="0.008">\n' +
        '  </testcase>\n' +
        '  <testcase name="Negative quantity" classname="demo-004" time="0.011">\n' +
        '    <failure message="Expected HTTP 400, but received 201">Expected HTTP 400, but received 201</failure>\n' +
        '  </testcase>\n' +
        '  <testcase name="Tax exempt rule" classname="demo-009" time="0.000">\n' +
        '    <failure message="Expected behavior must be confirmed">Expected behavior must be confirmed</failure>\n' +
        '  </testcase>\n' +
        '</testsuite>',
      caption: 'Standard JUnit XML (default when --ci is passed) for GitHub/GitLab/Jenkins.'
    },
    sarif: {
      lang: 'json',
      code: JSON.stringify({
        version: '2.1.0',
        '$schema': 'https://json.schemastore.org/sarif-2.1.0.json',
        runs: [{
          tool: {
            driver: {
              name: 'APIForge',
              version: '2.2.0',
              rules: [
                { id: 'FAIL', name: 'Test failed', shortDescription: { text: 'An API test assertion failed' }, defaultConfiguration: { level: 'error' } },
                { id: 'ERROR', name: 'Execution error', shortDescription: { text: 'An API test could not be executed' }, defaultConfiguration: { level: 'error' } },
                { id: 'NEEDS-REVIEW', name: 'Needs review', shortDescription: { text: 'Expected behavior must be confirmed before execution' }, defaultConfiguration: { level: 'warning' } }
              ]
            }
          },
          results: [
            {
              ruleId: 'FAIL',
              level: 'error',
              message: { text: 'Negative quantity: Expected HTTP 400, but received 201' },
              locations: [{ physicalLocation: { artifactLocation: { uri: 'demo-004' }, region: { startLine: 1, startColumn: 1 } } }]
            },
            {
              ruleId: 'NEEDS-REVIEW',
              level: 'warning',
              message: { text: 'Tax exempt rule: Expected behavior must be confirmed' },
              locations: [{ physicalLocation: { artifactLocation: { uri: 'demo-009' }, region: { startLine: 1, startColumn: 1 } } }]
            }
          ]
        }]
      }, null, 2),
      caption: 'SARIF 2.1.0 output matching cli/lib/output.js for GitHub Code Scanning.'
    },
    summary: {
      lang: 'plain',
      code:
        '### APIForge Run Summary\n\n' +
        '**Suite:** Orders API · **Environment:** staging\n\n' +
        '| Metric | Count |\n' +
        '| --- | ---: |\n' +
        '| Total | 3 |\n' +
        '| Passed | 1 |\n' +
        '| Failed | 1 |\n' +
        '| Needs review | 1 |',
      caption: 'Markdown table formatted for $GITHUB_STEP_SUMMARY or PR comments.'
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
      cliCode.innerHTML = highlightCode(entry.code, 'shell');
      if (cliCaption) cliCaption.textContent = entry.caption;
      cliCode.classList.remove('is-swapping');
    };
    if (animateSwap && !reducedMotion) {
      cliCode.classList.add('is-swapping');
      setTimeout(paint, 70);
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

  var fmtCode = document.getElementById('fmt-code');
  var fmtCaption = document.getElementById('fmt-caption');
  var fmtTabs = document.querySelectorAll('.fmt-tab');
  var activeFmt = 'text';

  function renderFmt(animateSwap) {
    var entry = FMT_SNIPPETS[activeFmt];
    if (!entry || !fmtCode) return;
    var paint = function () {
      fmtCode.classList.toggle('is-wrap', entry.lang === 'plain');
      fmtCode.innerHTML = entry.lang === 'plain'
        ? escapeHtml(entry.code)
        : highlightCode(entry.code, entry.lang);
      if (fmtCaption) fmtCaption.textContent = entry.caption;
      fmtCode.classList.remove('is-swapping');
    };
    if (animateSwap && !reducedMotion) {
      fmtCode.classList.add('is-swapping');
      setTimeout(paint, 70);
    } else {
      paint();
    }
  }

  fmtTabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      activeFmt = tab.getAttribute('data-fmt') || 'text';
      fmtTabs.forEach(function (other) {
        var active = other === tab;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      updateSlidingIndicator(tab.parentElement);
      renderFmt(true);
    });
  });

  /* Comparison table row highlight */
  var compareRows = document.querySelectorAll('#compare-table tbody tr');
  compareRows.forEach(function (row) {
    row.addEventListener('mouseenter', function () { row.classList.add('is-row-hover'); });
    row.addEventListener('mouseleave', function () { row.classList.remove('is-row-hover'); });
  });

  /* =========================================================
   * 6. Copy Helpers & Zero-FOUC Theme Toggle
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
  bindCopy('fmt-copy', function () { return (FMT_SNIPPETS[activeFmt] && FMT_SNIPPETS[activeFmt].code) || ''; });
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

  bindRovingKeys('[data-sliding]');
  syncThemeButton();
  renderWorkbench();
  resetStreamIdle();
  renderSsrf();
  renderRedactPreview();
  renderCat('happy_path');
  renderCli(false);
  renderFmt(false);
  requestAnimationFrame(initAllIndicators);
})();
