import React, { useState } from 'react';
import {
  Play,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Layers,
  CheckSquare,
  Square,
  Download,
  Loader2,
  ChevronDown,
  ChevronRight,
  Info,
  RotateCcw
} from 'lucide-react';
import TestCaseCard from './TestCaseCard.jsx';
import { generateCurlCommand } from '../../../server/utils/curlGenerator.js';

const CATEGORY_LABELS = {
  happy_path: 'Happy path',
  missing_field: 'Missing field',
  type_validation: 'Type validation',
  boundary: 'Boundary',
  business_rule: 'Business rule',
  malformed_input: 'Malformed input',
  inconsistent_data: 'Inconsistent data'
};

const STATUS_PILLS = [
  ['all', 'All'],
  ['review', 'Needs review'],
  ['selected', 'Selected'],
  ['passed', 'Passed'],
  ['failed', 'Failed']
];

const SEVERITY_ORDER = ['high', 'medium', 'low'];

export default function TestSuitePanel({
  testSuite,
  results,
  summary,
  targetPath = '',
  onToggleSelect,
  onSelectAll,
  onDeselectAll,
  onUpdateTest,
  onRunSelected,
  onRunSingle,
  onInspectFailure,
  onOpenExport,
  onConfirmTests,
  running,
  onNotify
}) {
  const [filterCategory, setFilterCategory] = useState('all');
  const [filterSeverity, setFilterSeverity] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [expandAll, setExpandAll] = useState(false);
  const [collapsedCategories, setCollapsedCategories] = useState([]);
  const [focusedTestId, setFocusedTestId] = useState(null);
  const suiteRef = React.useRef(null);
  const cardRefs = React.useRef(new Map());

  if (!testSuite?.tests?.length) {
    return (
      <div className="card empty-state">
        <Layers size={40} aria-hidden="true" />
        <h3>No tests generated yet</h3>
        <p>Describe the endpoint, then generate a test plan.</p>
      </div>
    );
  }

  const tests = testSuite.tests;
  const selectedCount = tests.filter(t => t.selected !== false).length;
  const categories = Array.from(new Set(tests.map(t => t.category)));
  const severities = Array.from(new Set(tests.map(t => t.severity || 'medium')))
    .sort((a, b) => {
      const rank = (v) => {
        const i = SEVERITY_ORDER.indexOf(v);
        return i === -1 ? SEVERITY_ORDER.length : i;
      };
      return rank(a) - rank(b);
    });

  const filteredTests = tests.filter(test => {
    if (filterCategory !== 'all' && test.category !== filterCategory) return false;
    if (filterSeverity !== 'all' && (test.severity || 'medium') !== filterSeverity) return false;
    if (statusFilter === 'all') return true;
    if (statusFilter === 'selected') return test.selected !== false;
    if (statusFilter === 'review') return test.requiresReview && !test.confirmed;

    const testResult = results?.find(result => result.id === test.id);
    if (statusFilter === 'failed') return testResult?.status === 'FAIL' || testResult?.status === 'ERROR';
    if (statusFilter === 'passed') return testResult?.status === 'PASS';
    return true;
  });

  // Group the visible tests by category, preserving first-appearance order.
  const groupedTests = [];
  for (const test of filteredTests) {
    const group = groupedTests.find(g => g.category === test.category);
    if (group) group.tests.push(test);
    else groupedTests.push({ category: test.category, tests: [test] });
  }

  const visibleReviewTests = filteredTests.filter(t => t.requiresReview && !t.confirmed);
  const totalReviewTests = tests.filter(t => t.requiresReview && !t.confirmed).length;
  const statusCounts = {
    all: tests.length,
    review: totalReviewTests,
    selected: selectedCount,
    passed: tests.filter(t => results?.find(r => r.id === t.id)?.status === 'PASS').length,
    failed: tests.filter(t => {
      const st = results?.find(r => r.id === t.id)?.status;
      return st === 'FAIL' || st === 'ERROR';
    }).length
  };
  const failedTestIds = tests
    .filter(test => {
      if (test.requiresReview && !test.confirmed) return false;
      const testResult = results?.find(result => result.id === test.id);
      return testResult?.status === 'FAIL' || testResult?.status === 'ERROR';
    })
    .map(test => test.id);

  const toggleCategory = (category) => {
    setCollapsedCategories(prev =>
      prev.includes(category) ? prev.filter(c => c !== category) : [...prev, category]
    );
  };

  const handleConfirmVisible = () => {
    const ids = visibleReviewTests.map(t => t.id);
    if (ids.length === 0) return;
    if (typeof onConfirmTests === 'function') {
      onConfirmTests(ids);
    } else {
      for (const id of ids) onUpdateTest(id, { confirmed: true });
    }
    onNotify?.(`Confirmed ${ids.length} ${ids.length === 1 ? 'test' : 'tests'} for execution`);
  };

  // Keyboard triage: J/K/Arrow, Enter (wrapper only), C (cURL), R (re-run), X (toggle select), F (next fail).
  // Strictly guarded against inputs/textareas/selects/contenteditable, interactive controls, and modifier combos.
  const handleSuiteKeyDown = (event) => {
    if (event.defaultPrevented) return;
    const tag = event.target?.tagName?.toLowerCase();
    if (
      event.ctrlKey || event.metaKey || event.altKey
      || tag === 'input' || tag === 'textarea' || tag === 'select'
      || event.target?.isContentEditable
    ) return;

    const visibleIds = filteredTests.map((t) => t.id);
    if (visibleIds.length === 0) return;
    const key = event.key.toLowerCase();
    const focusedIdx = visibleIds.indexOf(focusedTestId);
    const currentTest = focusedIdx !== -1 ? filteredTests[focusedIdx] : null;
    const currentResult = currentTest ? results?.find((r) => r.id === currentTest.id) : null;
    const isInteractiveTarget = Boolean(event.target?.closest?.('button, a, summary, [role="tab"], [role="button"]'));

    if (key === 'j' || event.key === 'ArrowDown') {
      event.preventDefault();
      const next = focusedIdx === -1 ? 0 : (focusedIdx + 1) % visibleIds.length;
      const nextId = visibleIds[next];
      setFocusedTestId(nextId);
      cardRefs.current.get(nextId)?.focus?.();
    } else if (key === 'k' || event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = focusedIdx === -1 ? visibleIds.length - 1 : (focusedIdx - 1 + visibleIds.length) % visibleIds.length;
      const prevId = visibleIds[prev];
      setFocusedTestId(prevId);
      cardRefs.current.get(prevId)?.focus?.();
    } else if (key === 'f') {
      const failTests = filteredTests.filter((t) => {
        const st = results?.find((r) => r.id === t.id)?.status;
        return st === 'FAIL' || st === 'ERROR';
      });
      if (failTests.length === 0) return;
      event.preventDefault();
      const curFailIdx = failTests.findIndex((t) => t.id === focusedTestId);
      const target = failTests[(curFailIdx + 1) % failTests.length];
      setFocusedTestId(target.id);
      const targetRes = results?.find((r) => r.id === target.id);
      if (targetRes) onInspectFailure?.(target, targetRes);
    } else if (key === 'c' && currentTest && !isInteractiveTarget) {
      event.preventDefault();
      const curl = currentResult?.curl || generateCurlCommand(
        currentTest.request?.method || 'POST',
        currentTest.request?.path || '',
        currentTest.request?.headers || {},
        currentTest.request?.body ?? null
      );
      navigator.clipboard?.writeText?.(curl)?.then(() => {
        onNotify?.(`Copied POSIX cURL for "${currentTest.name}"`);
      }).catch(() => {
        onNotify?.('Clipboard blocked — copy from the inspector cURL tab');
      });
    } else if (key === 'x' && currentTest && !running && !isInteractiveTarget) {
      event.preventDefault();
      onToggleSelect?.(currentTest.id);
    } else if (key === 'r' && currentTest && !running && !isInteractiveTarget) {
      event.preventDefault();
      onRunSingle?.(currentTest);
    } else if (
      event.key === 'Enter'
      && currentTest
      && !isInteractiveTarget
      && event.target === cardRefs.current.get(currentTest.id)
      && currentResult
      && (currentResult.status === 'FAIL' || currentResult.status === 'ERROR')
    ) {
      event.preventDefault();
      onInspectFailure?.(currentTest, currentResult);
    }
  };

  return (
    <div ref={suiteRef} className="card" onKeyDown={handleSuiteKeyDown}>
      <div className="suite-header">
        <div className="suite-heading">
          <h3 className="suite-title">{testSuite.suiteName}</h3>
          {targetPath && <p className="suite-target">Target: {targetPath}</p>}
          {testSuite.summary && <p className="suite-summary">{testSuite.summary}</p>}
        </div>

        {summary && (
          <button
            type="button"
            onClick={onOpenExport}
            className="btn btn-secondary btn-sm"
            title="Export as Jest or Pytest"
          >
            <Download size={13} aria-hidden="true" />
            <span>Export</span>
          </button>
        )}
      </div>

      {testSuite.warning && (
        <div className="suite-notice suite-notice-warn" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{testSuite.warning}</span>
        </div>
      )}

      {testSuite.coverageNote && (
        <div className="suite-notice" role="note">
          <Info size={15} aria-hidden="true" />
          <span>{testSuite.coverageNote}</span>
        </div>
      )}

      {summary && (
        <>
          <div className="suite-stats">
            <span className="suite-stat suite-stat-neutral tabular-nums">{summary.total} tests</span>
            <span className="suite-stat suite-stat-pass tabular-nums">{summary.passed} passed</span>
            {summary.failed > 0 && <span className="suite-stat suite-stat-fail tabular-nums">{summary.failed} failed</span>}
            {summary.errors > 0 && <span className="suite-stat suite-stat-warn tabular-nums">{summary.errors} could not run</span>}
            {summary.needsReview > 0 && <span className="suite-stat suite-stat-warn tabular-nums">{summary.needsReview} need review</span>}
          </div>
          {summary.total > 0 && (
            <div className="verdict-bar" aria-hidden="true">
              {summary.passed > 0 && (
                <span className="verdict-bar-pass" style={{ flexGrow: summary.passed }} />
              )}
              {summary.failed > 0 && (
                <span className="verdict-bar-fail" style={{ flexGrow: summary.failed }} />
              )}
              {(summary.errors + summary.needsReview) > 0 && (
                <span className="verdict-bar-warn" style={{ flexGrow: summary.errors + summary.needsReview }} />
              )}
              {Math.max(0, summary.total - summary.passed - summary.failed - summary.errors - summary.needsReview) > 0 && (
                <span
                  className="verdict-bar-neutral"
                  style={{ flexGrow: Math.max(0, summary.total - summary.passed - summary.failed - summary.errors - summary.needsReview) }}
                />
              )}
            </div>
          )}
        </>
      )}

      <div className="visually-hidden" role="status" aria-live="polite">
        {running
          ? `Running ${selectedCount} ${selectedCount === 1 ? 'test' : 'tests'}${targetPath ? ` against ${targetPath}` : ''}.`
          : summary
            ? `Run complete: ${summary.passed} passed, ${summary.failed} failed${summary.errors ? `, ${summary.errors} could not run` : ''}.`
            : ''}
      </div>

      <div className="suite-toolbar">
        <div className="suite-toolbar-group">
          <button type="button" onClick={onSelectAll} disabled={running} className="btn btn-secondary btn-sm" title="Select all tests">
            <CheckSquare size={13} aria-hidden="true" />
            <span>All</span>
          </button>
          <button type="button" onClick={onDeselectAll} disabled={running} className="btn btn-secondary btn-sm" title="Deselect all tests">
            <Square size={13} aria-hidden="true" />
            <span>None</span>
          </button>
          <button type="button" onClick={() => setExpandAll(value => !value)} className="btn btn-secondary btn-sm">
            <span>{expandAll ? 'Collapse details' : 'Expand details'}</span>
          </button>
          {failedTestIds.length > 0 && (
            <button
              type="button"
              onClick={() => onRunSelected({ testIds: failedTestIds })}
              disabled={running}
              className="btn btn-secondary btn-sm"
              title="Re-run only tests that failed or could not run"
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>Run failed only ({failedTestIds.length})</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onRunSelected}
          disabled={running || selectedCount === 0}
          aria-busy={running}
          className="btn btn-primary btn-sm"
        >
          {running ? <Loader2 size={13} className="spin-icon" aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
          <span>{running ? `Running ${selectedCount} ${selectedCount === 1 ? 'test' : 'tests'}…` : `Run ${selectedCount} ${selectedCount === 1 ? 'test' : 'tests'}`}</span>
        </button>
      </div>

      {/* Bulk review strip: hosts the single Confirm visible button */}
      {(totalReviewTests > 0 || visibleReviewTests.length > 0) && (
        <div className="review-strip" role="region" aria-label="Review queue actions">
          <span className="review-strip-text tabular-nums">
            <AlertTriangle size={14} className="inline-icon-warn" aria-hidden="true" />
            <span>
              {totalReviewTests} {totalReviewTests === 1 ? 'test awaits' : 'tests await'} review &mdash; confirm expected behavior before running.
            </span>
          </span>
          <button
            type="button"
            onClick={handleConfirmVisible}
            disabled={running || visibleReviewTests.length === 0}
            className="btn btn-secondary btn-sm"
            title="Confirm the expected behavior for every visible test that needs review"
          >
            <CheckCircle2 size={13} aria-hidden="true" />
            <span>Confirm visible</span>
          </button>
        </div>
      )}

      <div className="suite-filters">
        {STATUS_PILLS.map(([value, label]) => (
          <button
            type="button"
            key={value}
            onClick={() => setStatusFilter(value)}
            aria-pressed={statusFilter === value}
            className={`filter-chip ${statusFilter === value ? 'filter-chip-active' : ''}`}
          >
            <span>{label}</span>
            <span className="filter-chip-count tabular-nums">{statusCounts[value]}</span>
          </button>
        ))}

        <select
          value={filterCategory}
          onChange={event => setFilterCategory(event.target.value)}
          aria-label="Filter tests by category"
          className="form-select filter-select"
        >
          <option value="all">All categories</option>
          {categories.map(category => (
            <option key={category} value={category}>{CATEGORY_LABELS[category] || category.replaceAll('_', ' ')}</option>
          ))}
        </select>

        <select
          value={filterSeverity}
          onChange={event => setFilterSeverity(event.target.value)}
          aria-label="Filter tests by severity"
          className="form-select filter-select"
        >
          <option value="all">All severities</option>
          {severities.map(severity => (
            <option key={severity} value={severity}>{severity}</option>
          ))}
        </select>
      </div>

      <div>
        {groupedTests.map(({ category, tests: groupTests }) => {
          const expanded = !collapsedCategories.includes(category);
          const label = CATEGORY_LABELS[category] || category.replaceAll('_', ' ');
          return (
            <section key={category} className="category-group" aria-label={`${label} tests`}>
              <button
                type="button"
                className="category-group-head"
                aria-expanded={expanded}
                onClick={() => toggleCategory(category)}
              >
                <span className="category-group-toggle">
                  {expanded
                    ? <ChevronDown size={15} aria-hidden="true" />
                    : <ChevronRight size={15} aria-hidden="true" />}
                  <span>{label}</span>
                </span>
                <span className="category-group-count">
                  {groupTests.length} {groupTests.length === 1 ? 'test' : 'tests'}
                </span>
              </button>
              {expanded && groupTests.map(test => (
                <div
                  key={test.id}
                  ref={(node) => {
                    if (node) cardRefs.current.set(test.id, node);
                    else cardRefs.current.delete(test.id);
                  }}
                  data-test-id={test.id}
                  tabIndex={-1}
                  className={focusedTestId === test.id ? 'test-card-focused' : undefined}
                  onFocus={() => setFocusedTestId(test.id)}
                  onClick={() => setFocusedTestId(test.id)}
                >
                  <TestCaseCard
                    test={test}
                    result={results?.find(result => result.id === test.id)}
                    onToggleSelect={onToggleSelect}
                    onUpdateTest={onUpdateTest}
                    onRunSingle={onRunSingle}
                    onInspectFailure={onInspectFailure}
                    running={running}
                    isRunning={running && test.selected !== false}
                    forceExpand={expandAll}
                  />
                </div>
              ))}
            </section>
          );
        })}
      </div>

      {filteredTests.length === 0 && (
        <div className="empty-state empty-state-compact">
          No tests match this filter.
        </div>
      )}
    </div>
  );
}
