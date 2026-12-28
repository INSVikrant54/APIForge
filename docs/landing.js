(function () {
  var CASES = {
    vulnerable: [
      {
        id: 'demo-001',
        name: 'Valid order (qty: 2, unitPrice: 500)',
        ms: '14ms',
        status: 'PASS',
        badge: 'PASS · 201',
        expected: '201',
        actual: '201',
        mathExpected: '1000',
        mathActual: '1000',
        explain: 'Valid payload returns 201 Created with totalPrice matching quantity * unitPrice.',
        body: { productId: 101, quantity: 2, unitPrice: 500 },
        assertions: [
          { check: 'status', expected: '201', actual: '201', ok: true },
          { check: 'body.order.totalPrice', expected: '1000', actual: '1000', ok: true }
        ]
      },
      {
        id: 'demo-004',
        name: 'Negative quantity (qty: -1, unitPrice: 500)',
        ms: '11ms',
        status: 'FAIL',
        badge: 'FAIL · got 201',
        expected: '400',
        actual: '201',
        explain: 'Vulnerable handler accepted quantity: -1 and created an order with totalPrice: -500.',
        body: { productId: 101, quantity: -1, unitPrice: 500 },
        assertions: [
          { check: 'status', expected: '400', actual: '201', ok: false },
          { check: 'body.order.totalPrice', expected: 'rejected', actual: '-500', ok: false }
        ]
      },
      {
        id: 'demo-007',
        name: 'String type coercion (qty: "two")',
        ms: '9ms',
        status: 'FAIL',
        badge: 'FAIL · got 201',
        expected: '400',
        actual: '201',
        explain: 'Missing runtime type check allowed non-numeric quantity past request validation.',
        body: { productId: 101, quantity: 'two', unitPrice: 500 },
        assertions: [
          { check: 'status', expected: '400', actual: '201', ok: false }
        ]
      },
      {
        id: 'demo-009',
        name: 'Ambiguous tax rule (exempt: true)',
        ms: '--',
        status: 'WARN',
        badge: 'CONFIRM',
        expected: 'confirm',
        actual: 'gated',
        explain: 'Skipped automatically until a developer confirms the expected status code for tax-exempt orders.',
        body: { productId: 101, quantity: 2, unitPrice: 500, taxExempt: true },
        assertions: [
          { check: 'requiresReview', expected: 'confirmed', actual: 'unconfirmed', ok: null }
        ]
      }
    ],
    safe: [
      {
        id: 'demo-001',
        name: 'Valid order (qty: 2, unitPrice: 500)',
        ms: '12ms',
        status: 'PASS',
        badge: 'PASS · 201',
        explain: 'Valid payload returns 201 Created with totalPrice equal to 1000.',
        body: { productId: 101, quantity: 2, unitPrice: 500 },
        assertions: [
          { check: 'status', expected: '201', actual: '201', ok: true },
          { check: 'body.order.totalPrice', expected: '1000', actual: '1000', ok: true }
        ]
      },
      {
        id: 'demo-004',
        name: 'Negative quantity (qty: -1, unitPrice: 500)',
        ms: '8ms',
        status: 'PASS',
        badge: 'PASS · 400',
        explain: 'Server-side validation rejected quantity <= 0 with 400 Bad Request.',
        body: { productId: 101, quantity: -1, unitPrice: 500 },
        assertions: [
          { check: 'status', expected: '400', actual: '400', ok: true }
        ]
      },
      {
        id: 'demo-007',
        name: 'String type coercion (qty: "two")',
        ms: '7ms',
        status: 'PASS',
        badge: 'PASS · 400',
        explain: 'Strict type check rejected string quantity with 400 Bad Request.',
        body: { productId: 101, quantity: 'two', unitPrice: 500 },
        assertions: [
          { check: 'status', expected: '400', actual: '400', ok: true }
        ]
      },
      {
        id: 'demo-009',
        name: 'Ambiguous tax rule (exempt: true)',
        ms: '--',
        status: 'WARN',
        badge: 'CONFIRM',
        explain: 'Still gated until a developer confirms the expected status code for tax-exempt orders.',
        body: { productId: 101, quantity: 2, unitPrice: 500, taxExempt: true },
        assertions: [
          { check: 'requiresReview', expected: 'confirmed', actual: 'unconfirmed', ok: null }
        ]
      }
    ]
  };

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
      caption: 'Parses OpenAPI 3.0.x / 3.1.x / Swagger 2.0 into a versioned suite file with bounded caps (--max-tests 1–60).'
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

  var mode = 'vulnerable';
  var selectedIndex = 1;
  var activeTab = 'diff';

  var rowsEl = document.getElementById('sim-rows');
  var inspBody = document.getElementById('sim-inspector-body');
  var summaryEl = document.getElementById('sim-summary');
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
    var expectedStatus = item.assertions[0] && item.assertions[0].expected !== 'confirm'
      ? Number(item.assertions[0].expected)
      : 400;
    return (
      "test(" + JSON.stringify(item.name) + ", async () => {\n" +
      "  const res = await fetch(`${BASE_URL}/api/demo/orders`, {\n" +
      "    method: 'POST',\n" +
      "    headers: { 'Content-Type': 'application/json' },\n" +
      "    body: JSON.stringify(" + JSON.stringify(item.body) + ")\n" +
      "  });\n" +
      "  expect(res.status).toBe(" + expectedStatus + ");\n" +
      "});"
    );
  }

  function buildPytest(item) {
    var expectedStatus = item.assertions[0] && item.assertions[0].expected !== 'confirm'
      ? Number(item.assertions[0].expected)
      : 400;
    return (
      "def test_" + item.id.replace('-', '_') + "():\n" +
      "    payload = json.loads(r\"\"\"" + JSON.stringify(item.body) + "\"\"\")\n" +
      "    res = requests.post(f\"{BASE_URL}/api/demo/orders\", json=payload, timeout=10)\n" +
      "    assert res.status_code == " + expectedStatus
    );
  }

  function renderInspector() {
    var item = CASES[mode][selectedIndex];
    if (!item || !inspBody) return;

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
      return;
    }

    var snippet = activeTab === 'curl'
      ? buildCurl(item)
      : activeTab === 'jest'
        ? buildJest(item)
        : buildPytest(item);
    inspBody.innerHTML = '<pre class="insp-code">' + escapeHtml(snippet) + '</pre>';
  }

  function renderRows(animate) {
    if (!rowsEl) return;
    var list = CASES[mode];
    rowsEl.innerHTML = '';

    var passed = 0;
    var failed = 0;
    var review = 0;

    list.forEach(function (item, idx) {
      if (item.status === 'PASS') passed += 1;
      else if (item.status === 'FAIL') failed += 1;
      else review += 1;

      var badgeClass = item.status === 'PASS' ? 'badge-pass' : item.status === 'FAIL' ? 'badge-fail' : 'badge-warn';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sim-row' + (idx === selectedIndex ? ' is-selected' : '') + (animate && !reducedMotion ? ' is-entering' : '');
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', idx === selectedIndex ? 'true' : 'false');
      btn.innerHTML =
        '<span class="sim-id">' + escapeHtml(item.id) + '</span>' +
        '<span class="sim-name">' + escapeHtml(item.name) + '</span>' +
        '<span class="sim-ms">' + escapeHtml(item.ms) + '</span>' +
        '<span class="badge ' + badgeClass + '">' + escapeHtml(item.badge) + '</span>';

      btn.addEventListener('click', function () {
        selectedIndex = idx;
        renderRows(false);
        renderInspector();
      });

      rowsEl.appendChild(btn);

      if (animate && !reducedMotion) {
        setTimeout(function () {
          btn.classList.remove('is-entering');
        }, 45 + idx * 55);
      }
    });

    if (summaryEl) {
      summaryEl.textContent = passed + ' passed · ' + failed + ' failed · ' + review + ' review';
    }
    renderInspector();
  }

  // Sandbox mode toggle
  var modeBtns = document.querySelectorAll('.mode-btn');
  modeBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      mode = btn.getAttribute('data-mode') || 'vulnerable';
      modeBtns.forEach(function (other) {
        var active = other === btn;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-checked', active ? 'true' : 'false');
      });
      renderRows(true);
    });
  });

  var rerunBtn = document.getElementById('sim-run');
  if (rerunBtn) {
    rerunBtn.addEventListener('click', function () {
      renderRows(true);
    });
  }

  // Inspector tabs
  var inspTabs = document.querySelectorAll('.insp-tab');
  inspTabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      activeTab = tab.getAttribute('data-tab') || 'diff';
      inspTabs.forEach(function (other) {
        var active = other === tab;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderInspector();
    });
  });

  // CLI tabs
  var cliCode = document.getElementById('cli-code');
  var cliCaption = document.getElementById('cli-caption');
  var cliTabs = document.querySelectorAll('.cli-tab');
  var activeCli = 'init';

  function renderCli() {
    var entry = CLI_SNIPPETS[activeCli];
    if (!entry) return;
    if (cliCode) cliCode.textContent = entry.code;
    if (cliCaption) cliCaption.textContent = entry.caption;
  }

  cliTabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      activeCli = tab.getAttribute('data-cli') || 'init';
      cliTabs.forEach(function (other) {
        var active = other === tab;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderCli();
    });
  });

  // Copy helpers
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

  bindCopy('cli-copy', function () {
    return (CLI_SNIPPETS[activeCli] && CLI_SNIPPETS[activeCli].code) || '';
  });
  bindCopy('qs-copy', function () {
    var qs = document.getElementById('qs-code');
    return qs ? qs.textContent : '';
  });

  // Theme toggle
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
      if (isLight) {
        delete document.documentElement.dataset.theme;
      } else {
        document.documentElement.dataset.theme = 'light';
      }
      try {
        localStorage.setItem('apiforge_docs_theme', isLight ? 'dark' : 'light');
      } catch (e) {}
      syncThemeButton();
    });
  }

  syncThemeButton();
  renderRows(false);
  renderCli();
})();
