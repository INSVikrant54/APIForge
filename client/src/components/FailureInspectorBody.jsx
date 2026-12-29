import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Cpu,
  Maximize2,
  Play,
  Shield,
  Terminal,
  X
} from 'lucide-react';
import { isSensitiveHeader } from '../../../server/utils/redactHeaders.js';
import { generateCurlCommand } from '../../../server/utils/curlGenerator.js';

const INSPECTOR_TABS = ['assertions', 'request', 'response', 'curl'];

function formatAssertionValue(val) {
  if (val === undefined) return 'undefined';
  if (val === null) return 'null';
  if (typeof val === 'string') return val;
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

/** Shared failure inspection body used inside both Docked Inspector and FailureDetailModal. */
export default function FailureInspectorBody({
  test,
  result,
  onClose,
  onOpenInDialog,
  onExplainFailure,
  explaining = false,
  explanation = null,
  activeModel = 'gemini-3.5-flash-lite',
  onRunSingle,
  runningTests = false,
  onNotify,
  titleId = 'failure-inspector-title',
  descId = 'failure-inspector-desc',
  variant = 'docked'
}) {
  const [activeTab, setActiveTab] = useState('assertions');
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const tabListRef = useRef(null);

  useEffect(() => {
    setActiveTab('assertions');
    setCopiedCurl(false);
    setCopiedSnippet(false);
  }, [test?.id]);

  if (!test || !result) return null;

  const isError = result.status === 'ERROR';
  const assertions = Array.isArray(result.assertions) ? result.assertions : [];
  const safeCurl = result.curl || generateCurlCommand(
    test.request?.method || 'POST',
    test.request?.path || '',
    test.request?.headers || {},
    test.request?.body ?? null
  );
  const rawResponseText = result.actual?.body != null ? JSON.stringify(result.actual.body, null, 2) : '';
  const responseBytes = rawResponseText ? new TextEncoder().encode(rawResponseText).byteLength : 0;
  const reqHeaders = test.request?.headers && typeof test.request.headers === 'object' ? test.request.headers : {};

  const handleCopyCurl = () => {
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(safeCurl).then(() => {
      setCopiedCurl(true);
      onNotify?.('Copied POSIX cURL command');
      window.setTimeout(() => setCopiedCurl(false), 2000);
    }).catch(() => {
      onNotify?.('Clipboard blocked — select and copy from the code block');
    });
  };

  const handleCopySnippet = (snippet) => {
    if (!snippet || !navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(snippet).then(() => {
      setCopiedSnippet(true);
      onNotify?.('Copied suggested code snippet');
      window.setTimeout(() => setCopiedSnippet(false), 2000);
    }).catch(() => {
      onNotify?.('Clipboard blocked — select and copy from the code block');
    });
  };

  const handleTabKeyDown = (event) => {
    const idx = INSPECTOR_TABS.indexOf(activeTab);
    let next = -1;
    if (event.key === 'ArrowRight') next = (idx + 1) % INSPECTOR_TABS.length;
    else if (event.key === 'ArrowLeft') next = (idx - 1 + INSPECTOR_TABS.length) % INSPECTOR_TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = INSPECTOR_TABS.length - 1;
    if (next === -1) return;
    event.preventDefault();
    setActiveTab(INSPECTOR_TABS[next]);
    tabListRef.current?.querySelectorAll('[role="tab"]')?.[next]?.focus();
  };

  return (
    <div className={`inspector-shell inspector-shell-${variant}`}>
      <div className={`modal-header ${isError ? 'modal-header-error' : 'modal-header-fail'}`}>
        <div className="modal-header-lead">
          <div className={`modal-icon-box ${isError ? 'modal-icon-box-error' : 'modal-icon-box-fail'}`}>
            <AlertTriangle size={16} className={isError ? 'inline-icon-warn' : 'inline-icon-fail'} aria-hidden="true" />
          </div>
          <div className="inspector-heading-text">
            <h3 id={titleId} className="modal-title">
              {isError ? 'Could not run' : 'Test failed'}: {test.name}
            </h3>
            <p className="modal-subtitle">
              {isError
                ? 'The request never completed, so no assertion was evaluated.'
                : 'The endpoint did not match the expected result.'}
            </p>
          </div>
        </div>

        <div className="modal-header-actions">
          {onRunSingle && (
            <button
              type="button"
              onClick={() => onRunSingle(test)}
              disabled={runningTests}
              className="btn btn-secondary btn-sm"
              title="Re-run this test against the backend"
            >
              <Play size={12} className="inline-icon-ember" aria-hidden="true" />
              <span>{runningTests ? 'Re-testing…' : 'Re-test'}</span>
            </button>
          )}
          {variant === 'docked' && onOpenInDialog && (
            <button
              type="button"
              onClick={onOpenInDialog}
              className="btn btn-secondary btn-sm"
              aria-label="Open failure inspector in dialog"
              title="Open in dialog"
            >
              <Maximize2 size={13} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close failure analysis dialog"
            className="modal-close-btn"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Metrics Summary Strip */}
      <div className="failure-summary-grid inspector-metrics">
        <div>
          <div className="failure-metric-label">EXPECTED</div>
          <div className="failure-metric-value failure-metric-expected tabular-nums">
            HTTP {test.expected?.statusCodes?.join(', ') || 400}
          </div>
        </div>
        <div>
          <div className="failure-metric-label">ACTUAL</div>
          <div className={`failure-metric-value tabular-nums ${isError ? 'failure-metric-error' : 'failure-metric-fail'}`}>
            {isError ? 'No response' : `HTTP ${result.actual?.status} ${result.actual?.statusText || ''}`}
          </div>
        </div>
        <div>
          <div className="failure-metric-label">RESPONSE TIME</div>
          <div className="failure-metric-value failure-metric-time tabular-nums">
            <Clock size={13} aria-hidden="true" /> {result.durationMs}ms
          </div>
        </div>
      </div>

      {/* Inspector Tabs */}
      <div
        ref={tabListRef}
        role="tablist"
        aria-label="Failure inspector tabs"
        className="inspector-tablist"
        onKeyDown={handleTabKeyDown}
      >
        {[
          ['assertions', 'Assertions'],
          ['request', 'Request'],
          ['response', 'Response'],
          ['curl', 'cURL']
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`${titleId}-tab-${id}`}
            aria-selected={activeTab === id}
            aria-controls={`${titleId}-panel-${id}`}
            tabIndex={activeTab === id ? 0 : -1}
            onClick={() => setActiveTab(id)}
            className="request-tab"
          >
            {label}
          </button>
        ))}
      </div>

      <div key={test.id} className="modal-body inspector-body-swap">
        <div
          role="tabpanel"
          id={`${titleId}-panel-assertions`}
          aria-labelledby={`${titleId}-tab-assertions`}
          hidden={activeTab !== 'assertions'}
          className="inspector-tabpanel"
        >
          <div className={`failure-callout ${isError ? 'failure-callout-error' : ''}`}>
            <div className="failure-callout-label">What happened</div>
            <div id={descId} className="failure-callout-text">
              {result.failureReason
                || result.error
                || `Expected HTTP status ${test.expected?.statusCodes?.join('/')}, but the endpoint responded with ${result.actual?.status}.`}
            </div>
          </div>

          {!isError && assertions.length > 0 && (
            <div className="failure-diff-wrap" aria-label="Assertion expected versus actual diff">
              <div className="failure-section-label">Expected vs Actual Assertions</div>
              <div className="failure-diff-scroll">
                <table className="failure-diff-table">
                  <thead>
                    <tr>
                      <th scope="col">Check</th>
                      <th scope="col">Expected</th>
                      <th scope="col">Actual</th>
                      <th scope="col">Verdict</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assertions.map((assertion, idx) => (
                      <tr
                        key={assertion.id || `assertion-${idx}`}
                        className={assertion.passed ? 'failure-diff-row-pass' : 'failure-diff-row-fail'}
                      >
                        <td className="failure-diff-check">
                          <div className="failure-diff-target">{assertion.target || assertion.type || 'assertion'}</div>
                          {assertion.description && (
                            <div className="failure-diff-desc">{assertion.description}</div>
                          )}
                        </td>
                        <td className="failure-diff-value failure-diff-expected tabular-nums">
                          <code>{formatAssertionValue(assertion.expected)}</code>
                        </td>
                        <td className="failure-diff-value failure-diff-actual tabular-nums">
                          <code>{formatAssertionValue(assertion.actual)}</code>
                        </td>
                        <td className="failure-diff-verdict">
                          <span className={`failure-diff-badge ${assertion.passed ? 'failure-diff-badge-pass' : 'failure-diff-badge-fail'}`}>
                            {assertion.passed ? 'PASS' : 'FAIL'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Optional Suggested Fix */}
          <div className="failure-fix-card">
            <div className="failure-fix-head">
              <div className="failure-fix-title-row">
                <Cpu size={15} className="inline-icon-ember" aria-hidden="true" />
                <h4 className="failure-fix-title">Suggested fix</h4>
              </div>
              {!explanation && (
                <button
                  type="button"
                  onClick={() => onExplainFailure(test, result)}
                  disabled={explaining}
                  className="btn btn-primary btn-sm"
                >
                  <Cpu size={13} aria-hidden="true" />
                  <span>{explaining ? 'Explaining…' : 'Explain failure'}</span>
                </button>
              )}
            </div>

            {explanation ? (
              <div className="failure-fix-body">
                <div>
                  <strong>Suggested change: </strong>
                  {explanation.recommendedFix}
                </div>
                {explanation.suggestedCodeSnippet && (
                  <div>
                    <div className="failure-section-head">
                      <span className="failure-section-label">Recommended Server Validation Code:</span>
                      <button
                        type="button"
                        onClick={() => handleCopySnippet(explanation.suggestedCodeSnippet)}
                        className="btn btn-secondary btn-sm"
                      >
                        {copiedSnippet ? <Check size={12} className="inline-icon-pass" aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                        <span>{copiedSnippet ? 'Copied' : 'Copy Code'}</span>
                      </button>
                    </div>
                    <pre className="code-block code-block-pass code-block-tall">
                      {explanation.suggestedCodeSnippet}
                    </pre>
                  </div>
                )}
                <div className="failure-fix-disclaimer">
                  * AI-generated suggestion by {explanation.modelUsed || activeModel}. Verify against your codebase requirements before committing.
                </div>
              </div>
            ) : (
              <p className="failure-fix-placeholder">
                Use {activeModel} to explain this failure and suggest a fix based on the configured expected behavior.
              </p>
            )}
          </div>
        </div>

        <div
          role="tabpanel"
          id={`${titleId}-panel-request`}
          aria-labelledby={`${titleId}-tab-request`}
          hidden={activeTab !== 'request'}
          className="inspector-tabpanel"
        >
          <div className="failure-request-meta">
            <span className={`method-pill failure-method-pill method-${test.request?.method?.toLowerCase() || 'get'}`}>
              {test.request?.method}
            </span>
            <span className="failure-request-path">{test.request?.path}</span>
          </div>
          {Object.keys(reqHeaders).length > 0 && (
            <div className="inspector-headers-list">
              {Object.entries(reqHeaders).map(([key, value]) => (
                <div key={key} className="inspector-header-row">
                  <code>{key}</code>
                  <span>
                    {isSensitiveHeader(key) ? (
                      <span className="redacted-chip"><Shield size={11} aria-hidden="true" /> [REDACTED]</span>
                    ) : (
                      <code>{String(value)}</code>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
          <pre className="code-block code-block-tall">
            {JSON.stringify(test.request?.body, null, 2) || '// Empty Body'}
          </pre>
        </div>

        <div
          role="tabpanel"
          id={`${titleId}-panel-response`}
          aria-labelledby={`${titleId}-tab-response`}
          hidden={activeTab !== 'response'}
          className="inspector-tabpanel"
        >
          <div className="inspector-resp-meta tabular-nums">
            <span>{responseBytes} bytes</span>
            {(result.truncated || result.actual?.truncated) && (
              <span className="redacted-chip">Truncated at 100 KB cap</span>
            )}
          </div>
          <pre className={`code-block code-block-tall ${isError ? 'code-block-warn' : 'code-block-fail'}`}>
            {rawResponseText || '// No response body'}
          </pre>
        </div>

        <div
          role="tabpanel"
          id={`${titleId}-panel-curl`}
          aria-labelledby={`${titleId}-tab-curl`}
          hidden={activeTab !== 'curl'}
          className="inspector-tabpanel"
        >
          <div className="failure-section-head">
            <div className="failure-section-label">
              <Terminal size={14} className="inline-icon-ember" aria-hidden="true" />
              <span>Exact cURL Reproduction Command</span>
            </div>
            <button type="button" onClick={handleCopyCurl} className="btn btn-secondary btn-sm">
              {copiedCurl ? <Check size={12} className="inline-icon-pass" aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
              <span>{copiedCurl ? 'Copied' : 'Copy cURL'}</span>
            </button>
          </div>
          <pre className="code-block code-block-compact">{safeCurl}</pre>
        </div>
      </div>
    </div>
  );
}
