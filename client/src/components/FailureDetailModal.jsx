import React, { useState, useEffect } from 'react';
import {
  X,
  AlertTriangle,
  Copy,
  Check,
  Cpu,
  Clock,
  Terminal,
  Play
} from 'lucide-react';

export default function FailureDetailModal({
  test,
  result,
  businessRules,
  onClose,
  onExplainFailure,
  explaining,
  explanation,
  activeModel = 'gemini-3.5-flash-lite',
  onRunSingle,
  runningTests = false
}) {
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!test || !result) return null;

  const isError = result.status === 'ERROR';
  const assertions = Array.isArray(result.assertions) ? result.assertions : [];

  const formatAssertionValue = (val) => {
    if (val === undefined) return 'undefined';
    if (val === null) return 'null';
    if (typeof val === 'string') return val;
    try {
      return JSON.stringify(val);
    } catch {
      return String(val);
    }
  };

  const handleCopyCurl = () => {
    if (result.curl) {
      navigator.clipboard.writeText(result.curl);
      setCopiedCurl(true);
      setTimeout(() => setCopiedCurl(false), 2000);
    }
  };

  const handleCopySnippet = (snippet) => {
    if (!snippet) return;
    navigator.clipboard.writeText(snippet);
    setCopiedSnippet(true);
    setTimeout(() => setCopiedSnippet(false), 2000);
  };

  return (
    <div onClick={onClose} className="modal-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="failure-dialog-title"
        aria-describedby="failure-dialog-desc"
        onClick={(e) => e.stopPropagation()}
        className={`modal-dialog modal-dialog-wide ${isError ? 'modal-dialog-error' : 'modal-dialog-fail'}`}
      >
        {/* Modal Header */}
        <div className={`modal-header ${isError ? 'modal-header-error' : 'modal-header-fail'}`}>
          <div className="modal-header-lead">
            <div className={`modal-icon-box ${isError ? 'modal-icon-box-error' : 'modal-icon-box-fail'}`}>
              <AlertTriangle size={18} className={isError ? 'inline-icon-warn' : 'inline-icon-fail'} aria-hidden="true" />
            </div>
            <div>
              <h3 id="failure-dialog-title" className="modal-title">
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
                title="Re-run this test against the backend to verify your fix"
              >
                {runningTests ? (
                  <span>Re-testing…</span>
                ) : (
                  <>
                    <Play size={12} className="inline-icon-ember" aria-hidden="true" />
                    <span>Re-test Endpoint</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close failure analysis dialog"
              className="modal-close-btn"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="modal-body">
          {/* Result Summary */}
          <div className="failure-summary-grid">
            <div>
              <div className="failure-metric-label">EXPECTED</div>
              <div className="failure-metric-value failure-metric-expected">
                HTTP {test.expected?.statusCodes?.join(', ') || 400}
              </div>
            </div>
            <div>
              <div className="failure-metric-label">ACTUAL</div>
              <div className={`failure-metric-value ${isError ? 'failure-metric-error' : 'failure-metric-fail'}`}>
                {isError ? 'No response' : `HTTP ${result.actual?.status} ${result.actual?.statusText || ''}`}
              </div>
            </div>
            <div>
              <div className="failure-metric-label">RESPONSE TIME</div>
              <div className="failure-metric-value failure-metric-time">
                <Clock size={13} aria-hidden="true" /> {result.durationMs}ms
              </div>
            </div>
          </div>

          {/* What happened */}
          <div className={`failure-callout ${isError ? 'failure-callout-error' : ''}`}>
            <div className="failure-callout-label">What happened</div>
            <div id="failure-dialog-desc" className="failure-callout-text">
              {result.failureReason
                || result.error
                || `Expected HTTP status ${test.expected?.statusCodes?.join('/')}, but the endpoint responded with ${result.actual?.status}.`}
            </div>
          </div>

          {/* Expected vs Actual assertion diff */}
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
                        <td className="failure-diff-value failure-diff-expected">
                          <code>{formatAssertionValue(assertion.expected)}</code>
                        </td>
                        <td className="failure-diff-value failure-diff-actual">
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

          {/* Side by side: Request Input vs Actual Response */}
          <div className="test-detail-grid">
            <div>
              <div className="failure-request-meta">
                <span className={`method-pill failure-method-pill method-${test.request?.method?.toLowerCase() || 'get'}`}>
                  {test.request?.method}
                </span>
                <span className="failure-request-path">
                  {test.request?.path}
                </span>
              </div>
              <pre className="code-block code-block-tall">
                {JSON.stringify(test.request?.body, null, 2) || '// Empty Body'}
              </pre>
            </div>

            <div>
              <div className="failure-section-label">Actual Response Body</div>
              <pre className={`code-block code-block-tall ${isError ? 'code-block-warn' : 'code-block-fail'}`}>
                {result.actual?.body != null ? JSON.stringify(result.actual.body, null, 2) : '// No response body'}
              </pre>
            </div>
          </div>

          {/* Reproduction Command */}
          <div>
            <div className="failure-section-head">
              <div className="failure-section-label">
                <Terminal size={14} className="inline-icon-ember" aria-hidden="true" />
                <span>Exact cURL Reproduction Command</span>
              </div>
              <button
                type="button"
                onClick={handleCopyCurl}
                className="btn btn-secondary btn-sm"
              >
                {copiedCurl ? <Check size={12} className="inline-icon-pass" aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                <span>{copiedCurl ? 'Copied' : 'Copy cURL'}</span>
              </button>
            </div>
            <pre className="code-block code-block-compact">
              {result.curl}
            </pre>
          </div>

          {/* Optional Suggested Fix */}
          <div className="failure-fix-card">
            <div className="failure-fix-head">
              <div className="failure-fix-title-row">
                <Cpu size={16} className="inline-icon-ember" aria-hidden="true" />
                <h4 className="failure-fix-title">Suggested fix</h4>
              </div>

              {!explanation && (
                <button
                  type="button"
                  onClick={() => onExplainFailure(test, result)}
                  disabled={explaining}
                  className="btn btn-primary btn-sm"
                >
                  {explaining ? (
                    <span>Explaining…</span>
                  ) : (
                    <>
                      <Cpu size={13} aria-hidden="true" />
                      <span>Explain failure</span>
                    </>
                  )}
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
      </div>
    </div>
  );
}
