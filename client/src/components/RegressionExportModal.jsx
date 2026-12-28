import React, { useState, useEffect } from 'react';
import { X, Copy, Check, Download, FileCode, AlertTriangle } from 'lucide-react';
import { generateJestSuite } from '../utils/exportJest.js';
import { generatePytestSuite } from '../utils/exportPytest.js';
import { generatePostmanCollection } from '../utils/exportPostman.js';
import { redactSecrets } from '../../../server/utils/environmentResolver.js';

export default function RegressionExportModal({
  testSuite,
  results,
  secretValues = [],
  onClose
}) {
  const [format, setFormat] = useState('jest'); // 'jest' | 'pytest' | 'postman'
  const [failuresOnly, setFailuresOnly] = useState(false);
  const [copied, setCopied] = useState(false);

  // Keyboard accessibility: dismiss on Escape
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!testSuite) return null;

  // Exports are generated from redacted copies so secret values can never be
  // copied or downloaded, even if a generated test contains one.
  const safeSuite = redactSecrets(testSuite, secretValues);
  const safeResults = redactSecrets(results || [], secretValues);

  // Filter if failures only requested
  const filteredTests = failuresOnly
    ? safeSuite.tests.filter(t => {
        const res = safeResults.find(r => r.id === t.id);
        return res?.status === 'FAIL';
      })
    : safeSuite.tests;

  const isEmptyExport = filteredTests.length === 0;
  const filteredSuite = { ...safeSuite, tests: filteredTests };

  const generatedCode = isEmptyExport
    ? ''
    : format === 'jest'
      ? generateJestSuite(filteredSuite, safeResults)
      : format === 'pytest'
        ? generatePytestSuite(filteredSuite, safeResults)
        : JSON.stringify(generatePostmanCollection(filteredSuite, safeResults, secretValues), null, 2);

  const fileName = format === 'jest'
    ? 'api_regression.test.js'
    : format === 'pytest'
      ? 'test_api_regression.py'
      : 'api_regression.postman_collection.json';

  const handleCopy = () => {
    if (isEmptyExport) return;
    navigator.clipboard.writeText(generatedCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    if (isEmptyExport) return;
    const blob = new Blob([generatedCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleBackdropClick = (e) => {
    if (e.target === e.currentTarget) {
      onClose?.();
    }
  };

  return (
    <div role="presentation" onClick={handleBackdropClick} className="modal-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="regression-export-title"
        className="modal-dialog"
      >
        {/* Header */}
        <div className="modal-header">
          <div className="modal-header-lead">
            <FileCode size={20} className="inline-icon-ember" aria-hidden="true" />
            <div>
              <h3 id="regression-export-title" className="modal-title">
                Export Regression Test Suite
              </h3>
              <p className="modal-subtitle">
                Generate reproducible starter test suites for continuous integration (sensitive headers are redacted)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close export dialog"
            className="modal-close-btn"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Controls Bar */}
        <div className="export-controls-bar">
          {/* Format Toggle */}
          <div role="tablist" aria-label="Export format selection" className="segment-tablist">
            <button
              type="button"
              role="tab"
              aria-selected={format === 'jest'}
              onClick={() => setFormat('jest')}
              className="btn btn-sm segment-tab"
            >
              Jest (JavaScript)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={format === 'pytest'}
              onClick={() => setFormat('pytest')}
              className="btn btn-sm segment-tab"
            >
              Pytest (Python)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={format === 'postman'}
              onClick={() => setFormat('postman')}
              className="btn btn-sm segment-tab"
            >
              Postman v2.1
            </button>
          </div>

          {/* Failures Only Checkbox */}
          <label className="checkbox-label checkbox-label-main">
            <input
              type="checkbox"
              checked={failuresOnly}
              onChange={(e) => setFailuresOnly(e.target.checked)}
            />
            <span>Export Verified Failures Only</span>
          </label>

          {/* Action Buttons */}
          <div className="export-actions">
            <button
              type="button"
              onClick={handleCopy}
              disabled={isEmptyExport}
              className="btn btn-secondary btn-sm"
            >
              {copied ? <Check size={13} className="inline-icon-pass" aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
              <span>{copied ? 'Copied!' : 'Copy Code'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={isEmptyExport}
              className="btn btn-primary btn-sm"
            >
              <Download size={13} aria-hidden="true" />
              <span>Download {fileName}</span>
            </button>
          </div>
        </div>

        {/* Code Preview or Empty-Export Guard */}
        <div className="modal-body-compact">
          {isEmptyExport ? (
            <div className="suite-notice suite-notice-warn export-empty-notice" role="status">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>
                No verified failures matched this run. Uncheck &ldquo;Export Verified Failures Only&rdquo; to export all {safeSuite.tests.length} tests.
              </span>
            </div>
          ) : (
            <pre
              tabIndex={0}
              role="region"
              aria-label="Generated regression code preview"
              className="code-block code-block-export"
            >
              {generatedCode}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
