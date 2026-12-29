import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileJson,
  History,
  Package,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Upload,
  UserPlus,
  X,
  XCircle
} from 'lucide-react';
import BatchResultsView from './BatchResultsView.jsx';
import ConfigPanel from './ConfigPanel.jsx';
import OpenApiImportPanel from './OpenApiImportPanel.jsx';
import PostmanImportPanel from './PostmanImportPanel.jsx';
import TestSuitePanel from './TestSuitePanel.jsx';
import LiveProgressBanner from './LiveProgressBanner.jsx';
import FailureInspectorBody from './FailureInspectorBody.jsx';
import { PRESETS } from '../utils/presets.js';
import { environmentSecrets } from '../utils/environments.js';
import { redactText } from '../../../server/utils/environmentResolver.js';

const MAX_DROP_BYTES = 1024 * 1024;
const PREVIEW_CURL = [
  "curl -X 'POST' 'http://localhost:5000/api/demo/orders' \\",
  "  -H 'Authorization: REDACTED_FOR_SECURITY' \\",
  "  -d '{\"productId\":101,\"quantity\":-1,\"unitPrice\":500}'"
].join('\n');

const PREVIEW_ROWS = [
  { id: 'happy', title: 'Valid order (qty: 2)', category: 'happy_path', status: 'PASS', code: '201', cls: 'start-preview-pass' },
  { id: 'rule', title: 'Negative quantity (qty: -1)', category: 'business_rule', status: 'FAIL', code: '201', cls: 'start-preview-fail' },
  { id: 'review', title: 'Ambiguous tax exemption', category: 'inconsistent_data', status: 'REVIEW', code: '—', cls: 'start-preview-warn' }
];

/** Inspects a dropped spec file strictly as untrusted data (no YAML parser in client, no auto-parse). */
async function classifyDroppedSpec(file) {
  if (!file) return { error: 'No file detected.' };
  const name = String(file.name || '').toLowerCase();
  const isYaml = name.endsWith('.yaml') || name.endsWith('.yml');
  const isJson = name.endsWith('.json');
  if (!isYaml && !isJson) {
    return { error: `Unsupported file "${file.name}". Drop an OpenAPI 3.0/3.1, Swagger 2.0, or Postman v2.1 (.json, .yaml, .yml) file.` };
  }
  if (file.size > MAX_DROP_BYTES) {
    return { error: `"${file.name}" exceeds the 1 MiB limit. Choose a smaller specification.` };
  }

  let text;
  try {
    text = await file.text();
  } catch {
    return { error: `Could not read "${file.name}". Try pasting the specification instead.` };
  }

  if (new TextEncoder().encode(text).byteLength > MAX_DROP_BYTES) {
    return { error: `"${file.name}" exceeds the 1 MiB limit. Choose a smaller specification.` };
  }

  if (isYaml) {
    // Client bundle has no YAML parser (YAML parses server-side); route directly to OpenAPI import.
    return { type: 'openapi', source: text, fileName: file.name };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: `"${file.name}" is not valid JSON. Supported formats: OpenAPI 3.0/3.1, Swagger 2.0, or Postman v2.1.` };
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    if (Object.prototype.hasOwnProperty.call(parsed, 'openapi') || Object.prototype.hasOwnProperty.call(parsed, 'swagger')) {
      return { type: 'openapi', source: text, fileName: file.name };
    }
    if (Object.prototype.hasOwnProperty.call(parsed, 'info') && Object.prototype.hasOwnProperty.call(parsed, 'item')) {
      return { type: 'postman', source: text, fileName: file.name };
    }
  }

  return { error: `"${file.name}" did not match OpenAPI 3.0/3.1, Swagger 2.0 (openapi/swagger keys), or Postman v2.1 (info + item keys).` };
}

/** Lab tab body: batch, import, start and request-workspace states. */
export default function LabView({
  batch, openApiImportOpen, postmanImportOpen, testSuite, customRequestStarted,
  loadingPlan, planError, config, activeModel, results, summary, runningTests,
  setConfig, setCustomRequestStarted, setOpenApiImportOpen, setPostmanImportOpen,
  setExportModalOpen, handleOpenBatchEntry, handleBackToStart,
  handleChooseOpenApiEndpoint, handleChooseOpenApiEndpoints, handleChoosePostmanRequest,
  handleLoadDemo, handleGeneratePlan, handleOpenApiImport, handleOpenPostmanImport,
  handleToggleSelect, handleSelectAll, handleDeselectAll, handleUpdateTest,
  handleRunSelected, handleRunSingle, handleInspectFailure,
  depth, setDepth, concurrency, setConcurrency, delayMs, setDelayMs,
  progress, handleCancelProgress, handleDismissProgress, handleConfirmTests,
  demoMode, onLoadDemoPreset, recentRuns = [], onResumeRun,
  pendingImport, onDropSpecFile, healthNotice = 'hidden', onRetryHealth, onDismissHealth,
  inspectingFailure, isDesktopInspector = false, inspectorPoppedOut = false,
  onCloseInspector, onPopOutInspector, onExplainFailure, explainingFailure, failureExplanation, onNotify
}) {
  const [dragActive, setDragActive] = useState(false);
  const [dropError, setDropError] = useState('');
  const [switchingPreset, setSwitchingPreset] = useState(false);
  const [mobilePane, setMobilePane] = useState('config');
  const [isMobileWorkspace, setIsMobileWorkspace] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(max-width: 1024px)').matches
      : false
  ));
  const [inspectorWidth, setInspectorWidth] = useState(() => {
    try {
      const raw = localStorage.getItem('apiforge_inspector_width_v1');
      if (raw !== null && raw !== '') {
        const saved = Number(raw);
        if (Number.isFinite(saved)) return Math.min(560, Math.max(340, saved));
      }
    } catch {}
    return 420;
  });
  const dragDepthRef = useRef(0);
  const splitterStartRef = useRef(null);
  const mobileTabListRef = useRef(null);
  const prevSuiteRef = useRef(testSuite);
  const prevRunningRef = useRef(runningTests);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(max-width: 1024px)');
    const onChange = (e) => setIsMobileWorkspace(e.matches);
    setIsMobileWorkspace(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Auto-switch mobile workspace to Results when a plan arrives or execution starts.
  useEffect(() => {
    if (testSuite && testSuite !== prevSuiteRef.current) {
      setMobilePane('results');
    }
    prevSuiteRef.current = testSuite;
  }, [testSuite]);

  useEffect(() => {
    if (runningTests && !prevRunningRef.current) {
      setMobilePane('results');
    }
    prevRunningRef.current = runningTests;
  }, [runningTests]);

  const handleMobileTabKeyDown = (event) => {
    const order = ['config', 'results'];
    const idx = order.indexOf(mobilePane);
    let next = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') next = (idx + 1) % order.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = order.length - 1;
    if (next === -1) return;
    event.preventDefault();
    setMobilePane(order[next]);
    mobileTabListRef.current?.querySelectorAll('[role="tab"]')?.[next]?.focus();
  };

  const showDockedInspector = Boolean(inspectingFailure && isDesktopInspector && !inspectorPoppedOut);

  const clampInspectorWidth = (w) => Math.min(560, Math.max(340, Math.round(w)));
  const persistInspectorWidth = (w) => {
    const next = clampInspectorWidth(w);
    setInspectorWidth(next);
    try { localStorage.setItem('apiforge_inspector_width_v1', String(next)); } catch {}
  };

  const handleSplitterKeyDown = (event) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      persistInspectorWidth(inspectorWidth + 20);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      persistInspectorWidth(inspectorWidth - 20);
    }
  };

  const handleSplitterPointerDown = (event) => {
    event.preventDefault();
    splitterStartRef.current = { x: event.clientX, width: inspectorWidth };
    const onMove = (moveEvt) => {
      if (!splitterStartRef.current) return;
      const delta = splitterStartRef.current.x - moveEvt.clientX;
      setInspectorWidth(clampInspectorWidth(splitterStartRef.current.width + delta));
    };
    const onUp = (upEvt) => {
      if (splitterStartRef.current) {
        const delta = splitterStartRef.current.x - upEvt.clientX;
        persistInspectorWidth(splitterStartRef.current.width + delta);
      }
      splitterStartRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleLoadPreset = async (targetMode) => {
    if (loadingPlan || switchingPreset || typeof onLoadDemoPreset !== 'function') return;
    setSwitchingPreset(true);
    try {
      await onLoadDemoPreset(targetMode);
    } finally {
      setSwitchingPreset(false);
    }
  };

  const handleLoadCustomPreset = () => {
    const preset = PRESETS[1];
    setOpenApiImportOpen(false);
    setPostmanImportOpen(false);
    setConfig((prev) => ({
      ...prev,
      method: preset.method,
      path: preset.path,
      expectedStatus: preset.expectedStatus,
      headers: preset.headers,
      body: preset.body,
      sampleResponse: preset.sampleResponse,
      businessRules: preset.businessRules
    }));
    setCustomRequestStarted(true);
  };

  const handleDragEnter = (event) => {
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleDragOver = (event) => {
    event.preventDefault();
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (event) => {
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };

  const handleDrop = async (event) => {
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    setDropError('');

    const file = event.dataTransfer?.files?.[0];
    const classified = await classifyDroppedSpec(file);
    if (classified.error) {
      setDropError(classified.error);
      return;
    }
    onDropSpecFile?.(classified);
  };

  const latestRun = recentRuns[0] || null;
  const isBusy = loadingPlan || switchingPreset;

  return (
    batch ? (
      <BatchResultsView
        entries={batch.entries}
        running={batch.running}
        onOpenEntry={handleOpenBatchEntry}
        onClose={handleBackToStart}
      />
    ) : openApiImportOpen ? (
      <OpenApiImportPanel
        onChooseEndpoint={handleChooseOpenApiEndpoint}
        onChooseEndpoints={handleChooseOpenApiEndpoints}
        initialSource={pendingImport?.type === 'openapi' ? pendingImport.source : ''}
        initialFileName={pendingImport?.type === 'openapi' ? pendingImport.fileName : ''}
      />
    ) : postmanImportOpen ? (
      <PostmanImportPanel
        onChooseRequest={handleChoosePostmanRequest}
        initialSource={pendingImport?.type === 'postman' ? pendingImport.source : ''}
        initialFileName={pendingImport?.type === 'postman' ? pendingImport.fileName : ''}
      />
    ) : (!testSuite && !customRequestStarted) ? (
      <div className="start-workspace">
        <div className="start-launchpad">
          <section className="start-left" aria-labelledby="start-title">
            <h1 id="start-title">Find out how your API really behaves.</h1>
            <p className="start-sub">
              Gemini or Gemma proposes edge-case tests; a deterministic HTTP runner executes real requests and decides pass or fail.
            </p>

            {(healthNotice === 'waking' || healthNotice === 'offline') && (
              <div className="start-health-notice" role="status" aria-live="polite">
                <AlertTriangle size={14} className="inline-icon-warn" aria-hidden="true" />
                <span>
                  {healthNotice === 'offline'
                    ? 'API server unreachable. Custom config and spec import still work.'
                    : 'Connecting to API server… Custom config and spec import still work.'}
                </span>
                <div className="start-health-actions">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={onRetryHealth}>
                    <RotateCcw size={12} aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                  <button type="button" className="start-health-dismiss" onClick={onDismissHealth} aria-label="Dismiss server status notice">
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            <div className="start-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleLoadDemo}
                disabled={isBusy}
              >
                <Play size={16} aria-hidden="true" />
                {isBusy ? 'Preparing demo…' : 'Run the demo'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setOpenApiImportOpen(false);
                  setPostmanImportOpen(false);
                  setConfig((prev) => ({ ...prev, path: '' }));
                  setCustomRequestStarted(true);
                }}
              >
                <ArrowRight size={16} aria-hidden="true" />
                Test my API
              </button>
            </div>

            <div
              className={`spec-dropzone${dragActive ? ' spec-dropzone-active' : ''}`}
              onDragEnter={handleDragEnter}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              aria-label="Drop an OpenAPI, Swagger, or Postman specification file"
            >
              <div className="spec-dropzone-copy">
                <Upload size={15} aria-hidden="true" />
                <span>Drop OpenAPI (.json/.yaml) or Postman v2.1 (.json) to prefill import</span>
              </div>
              <div className="spec-dropzone-links">
                <button type="button" className="start-link" onClick={handleOpenApiImport}>
                  <FileJson size={14} aria-hidden="true" /> Import OpenAPI
                </button>
                <span aria-hidden="true">·</span>
                <button type="button" className="start-link" onClick={handleOpenPostmanImport}>
                  <Package size={14} aria-hidden="true" /> Import Postman
                </button>
              </div>
              {dropError && (
                <div className="spec-dropzone-error" role="alert">
                  <span>{dropError}</span>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDropError('')}>
                    Reset
                  </button>
                </div>
              )}
            </div>

            <div className="start-presets" role="group" aria-label="Quick-start presets">
              <button
                type="button"
                className="start-preset-btn"
                onClick={() => handleLoadPreset('vulnerable')}
                disabled={isBusy}
                aria-pressed={demoMode?.mode === 'vulnerable'}
              >
                <ShieldAlert size={14} aria-hidden="true" />
                <span>Orders Demo (Vulnerable)</span>
              </button>
              <button
                type="button"
                className="start-preset-btn"
                onClick={() => handleLoadPreset('safe')}
                disabled={isBusy}
                aria-pressed={demoMode?.mode === 'safe'}
              >
                <ShieldCheck size={14} aria-hidden="true" />
                <span>Orders Demo (Safe)</span>
              </button>
              <button
                type="button"
                className="start-preset-btn"
                onClick={handleLoadCustomPreset}
                disabled={isBusy}
              >
                <UserPlus size={14} aria-hidden="true" />
                <span>User Signup (Custom POST)</span>
              </button>
            </div>

            {latestRun && (
              <div className="start-resume-card" aria-label="Latest session run">
                <div className="start-resume-main">
                  <div className="start-resume-title">
                    <History size={14} aria-hidden="true" />
                    <span>{latestRun.suiteName}</span>
                  </div>
                  <div className="start-resume-meta">
                    <code className="start-resume-path">{latestRun.path || '/api/demo/orders'}</code>
                    <span className="tabular-nums">
                      {latestRun.summary?.passed || 0} pass · {latestRun.summary?.failed || 0} fail
                      {(latestRun.summary?.errors || 0) > 0 ? ` · ${latestRun.summary.errors} err` : ''}
                    </span>
                  </div>
                  <p className="start-resume-note">
                    Redacted snapshot · no auto-run (re-enter env secrets before re-running)
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onResumeRun?.(latestRun)}
                >
                  Resume
                </button>
              </div>
            )}

            {planError && <div className="start-error" role="alert">{planError}</div>}
          </section>

          <aside className="start-preview-panel" aria-label="Illustrative Order API preview">
            <div className="start-preview-head">
              <div className="start-preview-endpoint">
                <span className="method-pill method-post">POST</span>
                <code className="start-preview-path">/api/demo/orders</code>
              </div>
              <span className="start-preview-label">Sample output</span>
            </div>

            <div className="start-preview-rows">
              {PREVIEW_ROWS.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className="start-preview-row"
                  onClick={handleLoadDemo}
                  disabled={isBusy}
                >
                  <span className="start-preview-row-text">
                    <span className="start-preview-title">{row.title}</span>
                    <code className="start-preview-cat">{row.category}</code>
                  </span>
                  <span className={`start-preview-verdict ${row.cls} tabular-nums`}>
                    {row.status === 'PASS' && <CheckCircle2 size={12} aria-hidden="true" />}
                    {row.status === 'FAIL' && <XCircle size={12} aria-hidden="true" />}
                    {row.status === 'REVIEW' && <AlertTriangle size={12} aria-hidden="true" />}
                    <span>{row.status}{row.code !== '—' ? ` ${row.code}` : ''}</span>
                  </span>
                </button>
              ))}
            </div>

            <div className="start-preview-curl">
              <div className="start-preview-curl-label">
                <Terminal size={12} aria-hidden="true" />
                <span>POSIX cURL (redacted)</span>
              </div>
              <pre className="start-preview-code">{PREVIEW_CURL}</pre>
            </div>

            <div className="start-preview-foot">
              <span>7 categories · 8 operators · 9 redacted headers · 100 KB cap · DNS-pinned SSRF</span>
              <span className="start-preview-caption">Sample output — click Run the demo for live HTTP.</span>
            </div>
          </aside>
        </div>
      </div>
    ) : (
      <div className={`workspace-grid${showDockedInspector ? ' workspace-grid-docked' : ''}`}>
        <div
          ref={mobileTabListRef}
          className="mobile-workspace-tabs"
          role="tablist"
          aria-label="Workspace pane switcher"
          onKeyDown={handleMobileTabKeyDown}
        >
          <button
            type="button"
            role="tab"
            id="ws-tab-config"
            aria-controls="ws-panel-config"
            aria-selected={mobilePane === 'config'}
            tabIndex={mobilePane === 'config' ? 0 : -1}
            className={`mobile-ws-tab${mobilePane === 'config' ? ' is-active' : ''}`}
            onClick={() => setMobilePane('config')}
          >
            Configure
          </button>
          <button
            type="button"
            role="tab"
            id="ws-tab-results"
            aria-controls="ws-panel-results"
            aria-selected={mobilePane === 'results'}
            tabIndex={mobilePane === 'results' ? 0 : -1}
            className={`mobile-ws-tab${mobilePane === 'results' ? ' is-active' : ''}`}
            onClick={() => setMobilePane('results')}
          >
            Results ({testSuite?.tests?.length || 0})
          </button>
        </div>

        <div
          id="ws-panel-config"
          role={isMobileWorkspace ? 'tabpanel' : undefined}
          aria-labelledby={isMobileWorkspace ? 'ws-tab-config' : undefined}
          className={`panel-left${mobilePane === 'results' ? ' mobile-pane-hidden' : ''}`}
        >
          <ConfigPanel
            config={config}
            onChangeConfig={setConfig}
            onGeneratePlan={handleGeneratePlan}
            loading={loadingPlan}
            running={runningTests}
            error={planError}
            activeModel={activeModel}
            depth={depth}
            onDepthChange={setDepth}
            concurrency={concurrency}
            onConcurrencyChange={setConcurrency}
            delayMs={delayMs}
            onDelayChange={setDelayMs}
          />
        </div>

        <div
          id="ws-panel-results"
          role={isMobileWorkspace ? 'tabpanel' : undefined}
          aria-labelledby={isMobileWorkspace ? 'ws-tab-results' : undefined}
          className={`panel-right${mobilePane === 'config' ? ' mobile-pane-hidden' : ''}`}
        >
          <LiveProgressBanner
            progress={progress}
            onCancel={handleCancelProgress}
            onDismiss={handleDismissProgress}
          />
          <TestSuitePanel
            testSuite={testSuite}
            results={results}
            summary={summary}
            targetPath={redactText(config.path || '', environmentSecrets(config))}
            onToggleSelect={handleToggleSelect}
            onSelectAll={handleSelectAll}
            onDeselectAll={handleDeselectAll}
            onUpdateTest={handleUpdateTest}
            onConfirmTests={handleConfirmTests}
            onRunSelected={handleRunSelected}
            onRunSingle={handleRunSingle}
            onInspectFailure={handleInspectFailure}
            onOpenExport={() => setExportModalOpen(true)}
            running={runningTests}
            onNotify={onNotify}
          />
        </div>

        {showDockedInspector && (
          <>
            <div
              className="inspector-splitter"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize failure inspector"
              aria-valuemin={340}
              aria-valuemax={560}
              aria-valuenow={inspectorWidth}
              tabIndex={0}
              onKeyDown={handleSplitterKeyDown}
              onPointerDown={handleSplitterPointerDown}
            />
            <aside
              role="region"
              aria-label="Failure inspector"
              className="docked-inspector"
              style={{ width: `${inspectorWidth}px` }}
            >
              <FailureInspectorBody
                test={inspectingFailure.test}
                result={inspectingFailure.result}
                businessRules={config.businessRules}
                activeModel={activeModel}
                onClose={onCloseInspector}
                onOpenInDialog={onPopOutInspector}
                onExplainFailure={onExplainFailure}
                explaining={explainingFailure}
                explanation={failureExplanation}
                onRunSingle={handleRunSingle}
                runningTests={runningTests}
                onNotify={onNotify}
                titleId="docked-failure-title"
                descId="docked-failure-desc"
                variant="docked"
              />
            </aside>
          </>
        )}
      </div>
    )
  );
}
