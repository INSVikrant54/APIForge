import React, { useEffect, useRef, useState } from 'react';
import Header from './components/Header.jsx';
import Sidebar from './components/Sidebar.jsx';
import LabView from './components/LabView.jsx';
import FailureDetailModal from './components/FailureDetailModal.jsx';
import RegressionExportModal from './components/RegressionExportModal.jsx';
import ApiKeyModal from './components/ApiKeyModal.jsx';
import CommandPaletteModal from './components/CommandPaletteModal.jsx';
import ShortcutsModal from './components/ShortcutsModal.jsx';
import Toast from './components/Toast.jsx';
import SecondaryViews from './components/SecondaryViews.jsx';
import { PRESETS } from './utils/presets.js';
import { createDefaultEnvironments, environmentSecrets } from './utils/environments.js';
import { fetchHealth, NETWORK_STATUS_EVENT } from './services/api.js';
import { redactText } from '../../server/utils/environmentResolver.js';
import { useTheme } from './hooks/useTheme.js';
import { useAiSettings } from './hooks/useAiSettings.js';
import { useRunHistory } from './hooks/useRunHistory.js';
import { useTestSuite } from './hooks/useTestSuite.js';
import { useDemoMode } from './hooks/useDemoMode.js';

export default function App() {
  const [currentTab, setCurrentTab] = useState('lab'); // 'lab' | 'history' | 'docs' | 'settings'
  const [health, setHealth] = useState(null);
  const [serverReachable, setServerReachable] = useState(true);
  const serverReachableRef = useRef(true);
  const [healthNotice, setHealthNotice] = useState('hidden'); // 'hidden' | 'waking' | 'offline' | 'dismissed'
  const [healthRetryToken, setHealthRetryToken] = useState(0);
  const [pendingImport, setPendingImport] = useState(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [inspectorPoppedOut, setInspectorPoppedOut] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [isDesktopInspector, setIsDesktopInspector] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia('(min-width: 1100px)').matches
  ));
  const [timeoutMs, setTimeoutMs] = useState(6000);
  const { theme, setTheme } = useTheme();
  const { aiSettings, apiKeyModalOpen, setApiKeyModalOpen, handleSaveAiSettings } = useAiSettings();
  const { recentRuns, recordRunToHistory, handleClearRuns } = useRunHistory();

  // Configuration state initialized from first preset (Demo Order API)
  const [config, setConfig] = useState({
    method: PRESETS[0].method,
    path: PRESETS[0].path,
    expectedStatus: PRESETS[0].expectedStatus,
    headers: PRESETS[0].headers,
    body: PRESETS[0].body,
    sampleResponse: PRESETS[0].sampleResponse,
    businessRules: PRESETS[0].businessRules,
    environment: 'development',
    environments: createDefaultEnvironments()
  });
  const configRef = useRef(config); configRef.current = config;
  const batchRunIdRef = useRef(0);

  const {
    testSuite, customRequestStarted, setCustomRequestStarted,
    openApiImportOpen, setOpenApiImportOpen, postmanImportOpen, setPostmanImportOpen,
    batch, results, summary, loadingPlan, runningTests, planError, banner, setBanner,
    inspectingFailure, setInspectingFailure, failureExplanation, explainingFailure,
    exportModalOpen, setExportModalOpen,
    depth, setDepth, concurrency, setConcurrency, delayMs, setDelayMs,
    progress, handleCancelProgress, handleDismissProgress,
    handleGeneratePlan, handleLoadDemo, handleOpenApiImport, handleOpenPostmanImport,
    handleChooseOpenApiEndpoint, handleChooseOpenApiEndpoints, handleOpenBatchEntry,
    handleChoosePostmanRequest, handleToggleSelect, handleSelectAll, handleDeselectAll,
    handleUpdateTest, handleConfirmTests, handleRunSelected, handleRunSingle, handleInspectFailure,
    handleExplainFailure, handleLoadRecentRun, handleBackToStart
  } = useTestSuite({
    configRef, setConfig, setCurrentTab, batchRunIdRef, aiSettings, health, timeoutMs, recordRunToHistory
  });

  const { demoMode, handleToggleDemoMode } = useDemoMode((error) => setBanner({ message: error.message }));

  // Auth is stored per environment in React state only. Credential values are
  // never typed here: each helper points at an environment variable.
  const handleChangeAuth = (nextAuth) => {
    setConfig((previous) => {
      const name = previous.environment || 'development';
      const environments = { ...previous.environments };
      environments[name] = { ...(environments[name] || {}), auth: nextAuth };
      return { ...previous, environments };
    });
  };

  // Delayed (1200ms), bounded-retry (5s x 3), auto-dismiss health check notice.
  useEffect(() => {
    let cancelled = false;
    let resolved = false;
    let retries = 0;
    let retryTimer = null;
    const delayTimer = window.setTimeout(() => {
      if (!cancelled && !resolved) {
        setHealthNotice((prev) => (prev === 'dismissed' ? 'dismissed' : 'waking'));
      }
    }, 1200);

    const attempt = () => {
      fetchHealth()
        .then((data) => {
          if (cancelled) return;
          resolved = true;
          window.clearTimeout(delayTimer);
          setHealth(data);
          serverReachableRef.current = true;
          setServerReachable(true);
          setHealthNotice('hidden');
        })
        .catch((err) => {
          console.warn('Could not reach backend health route:', err.message);
          if (cancelled) return;
          if (retries < 3) {
            retries += 1;
            retryTimer = window.setTimeout(attempt, 5000);
          } else {
            window.clearTimeout(delayTimer);
            setHealthNotice((prev) => (prev === 'dismissed' ? 'dismissed' : 'offline'));
          }
        });
    };

    attempt();
    return () => {
      cancelled = true;
      window.clearTimeout(delayTimer);
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [healthRetryToken]);

  // Keep header connection lamp truthful when later /api/* calls drop or recover.
  useEffect(() => {
    const onNetworkStatus = (event) => {
      const online = Boolean(event?.detail?.online);
      const wasOffline = !serverReachableRef.current;
      serverReachableRef.current = online;
      setServerReachable(online);
      if (!online) {
        setHealthNotice((prev) => (prev === 'dismissed' ? 'dismissed' : 'offline'));
      } else if (wasOffline) {
        setHealthNotice('hidden');
        if (!health) setHealthRetryToken((n) => n + 1);
      }
    };
    window.addEventListener(NETWORK_STATUS_EVENT, onNetworkStatus);
    return () => window.removeEventListener(NETWORK_STATUS_EVENT, onNetworkStatus);
  }, [health]);

  const handleLoadDemoPreset = async (targetMode) => {
    setPendingImport(null);
    const ok = await handleToggleDemoMode(targetMode);
    if (ok) await handleLoadDemo();
  };

  const handleDropSpecFile = (dropped) => {
    if (!dropped?.type) return;
    setPendingImport(dropped);
    if (dropped.type === 'openapi') handleOpenApiImport();
    else if (dropped.type === 'postman') handleOpenPostmanImport();
  };

  const handleOpenApiClick = () => {
    setPendingImport(null);
    handleOpenApiImport();
  };

  const handleOpenPostmanClick = () => {
    setPendingImport(null);
    handleOpenPostmanImport();
  };

  const handleBackFromHeader = () => {
    setPendingImport(null);
    handleBackToStart();
  };

  const handleRetryHealth = () => {
    setHealthNotice('waking');
    setHealthRetryToken((n) => n + 1);
  };

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(min-width: 1100px)');
    const onChange = (e) => setIsDesktopInspector(e.matches);
    setIsDesktopInspector(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const showFailureModal = Boolean(inspectingFailure && (!isDesktopInspector || inspectorPoppedOut));
  const activeDialogKey = commandPaletteOpen
    ? 'palette'
    : shortcutsOpen
      ? 'shortcuts'
      : apiKeyModalOpen
        ? 'settings'
        : (exportModalOpen && Boolean(testSuite))
          ? 'export'
          : showFailureModal
            ? 'failure'
            : null;
  const anyModalOpen = Boolean(activeDialogKey);
  const returnFocusRef = useRef(null);

  // Global keyboard shortcuts: Cmd/Ctrl+K (palette) and ? (shortcuts legend).
  // Gated so dialogs never stack over an already-open modal.
  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        if (!commandPaletteOpen && anyModalOpen) return;
        event.preventDefault();
        setCommandPaletteOpen((open) => !open);
        return;
      }
      if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (anyModalOpen) return;
        const tag = event.target?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.target?.isContentEditable) return;
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (
        event.key === 'Escape'
        && !anyModalOpen
        && inspectingFailure
        && isDesktopInspector
        && !inspectorPoppedOut
      ) {
        setInspectingFailure(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commandPaletteOpen, anyModalOpen, inspectingFailure, isDesktopInspector, inspectorPoppedOut, setInspectingFailure]);

  const handleCloseInspector = () => {
    setInspectingFailure(null);
    setInspectorPoppedOut(false);
  };

  const handleInspectWithReset = (test, result) => {
    setInspectorPoppedOut(false);
    handleInspectFailure(test, result);
  };

  // Lock page scroll and preserve trigger focus across modal transitions.
  useEffect(() => {
    if (!anyModalOpen) return undefined;
    returnFocusRef.current = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = previousOverflow;
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (target && typeof target.focus === 'function') {
        target.focus();
      }
    };
  }, [anyModalOpen]);

  // Re-arm Tab focus trap on whichever dialog is currently topmost.
  useEffect(() => {
    if (!activeDialogKey) return undefined;

    const getDialog = () => {
      const dialogs = document.querySelectorAll('[role="dialog"]');
      return dialogs.length ? dialogs[dialogs.length - 1] : null;
    };
    const getFocusable = () => Array.from(
      getDialog()?.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') || []
    ).filter(element => element.offsetParent !== null);

    const firstFocusable = getFocusable()[0];
    if (firstFocusable) firstFocusable.focus();

    const handleKeyDown = (event) => {
      if (event.key !== 'Tab') return;
      const items = getFocusable();
      if (items.length === 0) return;
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [activeDialogKey]);

  const activeModel = aiSettings?.model || health?.model || 'gemini-3.5-flash-lite';
  const showDockedInspector = Boolean(currentTab === 'lab' && inspectingFailure && isDesktopInspector && !inspectorPoppedOut);
  const selectedCount = testSuite?.tests?.filter((t) => t.selected !== false).length || 0;
  const commands = [
    { id: 'run-demo', group: 'Execution', label: 'Run the demo', run: () => { setCurrentTab('lab'); handleLoadDemo(); } },
    { id: 'run-tests', group: 'Execution', label: `Run ${selectedCount} tests`, hidden: !testSuite || selectedCount === 0, run: () => handleRunSelected() },
    { id: 'cancel-run', group: 'Execution', label: 'Cancel active run', hidden: !progress, run: () => handleCancelProgress() },
    { id: 'nav-lab', group: 'Navigation', label: 'Go to Workspace', run: () => setCurrentTab('lab') },
    { id: 'nav-history', group: 'Navigation', label: 'Go to Recent runs', run: () => setCurrentTab('history') },
    { id: 'nav-docs', group: 'Navigation', label: 'Go to How it works', run: () => setCurrentTab('docs') },
    { id: 'nav-settings', group: 'Navigation', label: 'Go to Settings', run: () => setCurrentTab('settings') },
    { id: 'import-openapi', group: 'Import & Export', label: 'Import OpenAPI', run: () => { setCurrentTab('lab'); handleOpenApiClick(); } },
    { id: 'import-postman', group: 'Import & Export', label: 'Import Postman', run: () => { setCurrentTab('lab'); handleOpenPostmanClick(); } },
    { id: 'export', group: 'Import & Export', label: 'Export Jest / Pytest / Postman v2.1', hidden: !testSuite || !summary, run: () => setExportModalOpen(true) },
    { id: 'env-dev', group: 'Environments', label: 'Switch environment: development', run: () => setConfig((prev) => ({ ...prev, environment: 'development' })) },
    { id: 'env-staging', group: 'Environments', label: 'Switch environment: staging', run: () => setConfig((prev) => ({ ...prev, environment: 'staging' })) },
    { id: 'env-prod', group: 'Environments', label: 'Switch environment: production', run: () => setConfig((prev) => ({ ...prev, environment: 'production' })) },
    { id: 'toggle-demo', group: 'Modes', label: demoMode?.mode === 'vulnerable' ? 'Use safe demo' : 'Use vulnerable demo', run: () => handleToggleDemoMode(demoMode?.mode === 'vulnerable' ? 'safe' : 'vulnerable') },
    { id: 'toggle-theme', group: 'Modes', label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', run: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
    { id: 'open-shortcuts', group: 'Help', label: 'Show keyboard shortcuts', shortcut: '?', run: () => setShortcutsOpen(true) }
  ];

  return (
    <div className="app-container">
      <a className="skip-link" href="#main-content">Skip to main content</a>

      {/* Sidebar Navigation */}
      <Sidebar
        currentTab={currentTab}
        onSelectTab={setCurrentTab}
        recentRunsCount={recentRuns.length}
        activeModel={activeModel}
        compact={showDockedInspector}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      {/* Main App Area */}
      <div className="main-wrapper">
        {/* Top Header */}
        <Header
          health={health && serverReachable ? health : null}
          demoMode={demoMode}
          aiSettings={aiSettings}
          onOpenAiSettings={() => setApiKeyModalOpen(true)}
          onToggleDemoMode={handleToggleDemoMode}
          onLoadDemo={handleLoadDemo}
          loading={loadingPlan || runningTests}
          customRequestActive={customRequestStarted}
          importActive={openApiImportOpen || postmanImportOpen || Boolean(batch)}
          theme={theme}
          onChangeTheme={setTheme}
          showBack={currentTab === 'lab' && (Boolean(testSuite) || customRequestStarted || openApiImportOpen || postmanImportOpen || Boolean(batch))}
          onBack={handleBackFromHeader}
          targetPath={redactText(config.path || '', environmentSecrets(config))}
          environmentName={config.environment || 'development'}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        />

        {banner && (
          <div className="app-banner" role="alert">
            <span>{banner.message}</span>
            <button type="button" onClick={() => setBanner(null)} aria-label="Dismiss message">
              Dismiss
            </button>
          </div>
        )}

        {/* Tab Content */}
        <main className="main-content" id="main-content">
          {currentTab === 'lab' && (
            <LabView
              batch={batch}
              openApiImportOpen={openApiImportOpen}
              postmanImportOpen={postmanImportOpen}
              testSuite={testSuite}
              customRequestStarted={customRequestStarted}
              loadingPlan={loadingPlan}
              planError={planError}
              config={config}
              activeModel={activeModel}
              results={results}
              summary={summary}
              runningTests={runningTests}
              setConfig={setConfig}
              setCustomRequestStarted={setCustomRequestStarted}
              setOpenApiImportOpen={setOpenApiImportOpen}
              setPostmanImportOpen={setPostmanImportOpen}
              setExportModalOpen={setExportModalOpen}
              handleOpenBatchEntry={handleOpenBatchEntry}
              handleBackToStart={handleBackFromHeader}
              handleChooseOpenApiEndpoint={handleChooseOpenApiEndpoint}
              handleChooseOpenApiEndpoints={handleChooseOpenApiEndpoints}
              handleChoosePostmanRequest={handleChoosePostmanRequest}
              handleLoadDemo={() => { setPendingImport(null); return handleLoadDemo(); }}
              handleGeneratePlan={handleGeneratePlan}
              handleOpenApiImport={handleOpenApiClick}
              handleOpenPostmanImport={handleOpenPostmanClick}
              handleToggleSelect={handleToggleSelect}
              handleSelectAll={handleSelectAll}
              handleDeselectAll={handleDeselectAll}
              handleUpdateTest={handleUpdateTest}
              handleConfirmTests={handleConfirmTests}
              handleRunSelected={handleRunSelected}
              handleRunSingle={handleRunSingle}
              handleInspectFailure={handleInspectWithReset}
              depth={depth}
              setDepth={setDepth}
              concurrency={concurrency}
              setConcurrency={setConcurrency}
              delayMs={delayMs}
              setDelayMs={setDelayMs}
              progress={progress}
              handleCancelProgress={handleCancelProgress}
              handleDismissProgress={handleDismissProgress}
              demoMode={demoMode}
              onLoadDemoPreset={handleLoadDemoPreset}
              recentRuns={recentRuns}
              onResumeRun={handleLoadRecentRun}
              pendingImport={pendingImport}
              onDropSpecFile={handleDropSpecFile}
              healthNotice={healthNotice}
              onRetryHealth={handleRetryHealth}
              onDismissHealth={() => setHealthNotice('dismissed')}
              inspectingFailure={inspectingFailure}
              isDesktopInspector={isDesktopInspector}
              inspectorPoppedOut={inspectorPoppedOut}
              onCloseInspector={handleCloseInspector}
              onPopOutInspector={() => setInspectorPoppedOut(true)}
              onExplainFailure={handleExplainFailure}
              explainingFailure={explainingFailure}
              failureExplanation={failureExplanation}
              onNotify={setToastMessage}
            />
          )}

          {currentTab !== 'lab' && (
            <SecondaryViews
              currentTab={currentTab}
              recentRuns={recentRuns}
              handleLoadRecentRun={handleLoadRecentRun}
              handleClearRuns={handleClearRuns}
              health={health}
              aiSettings={aiSettings}
              setApiKeyModalOpen={setApiKeyModalOpen}
              timeoutMs={timeoutMs}
              setTimeoutMs={setTimeoutMs}
              config={config}
              handleChangeAuth={handleChangeAuth}
            />
          )}
        </main>
      </div>

      {/* API Key & Model Settings Modal (BYOK) */}
      <ApiKeyModal
        isOpen={apiKeyModalOpen}
        onClose={() => setApiKeyModalOpen(false)}
        health={health}
        aiSettings={aiSettings}
        onSaveSettings={handleSaveAiSettings}
      />

      {/* Failure Breakdown & AI Remediation Modal (mobile / <1100px / pop-out) */}
      {showFailureModal && (
        <FailureDetailModal
          test={inspectingFailure.test}
          result={inspectingFailure.result}
          businessRules={config.businessRules}
          activeModel={activeModel}
          onClose={handleCloseInspector}
          onExplainFailure={handleExplainFailure}
          explaining={explainingFailure}
          explanation={failureExplanation}
          onRunSingle={handleRunSingle}
          runningTests={runningTests}
          onNotify={setToastMessage}
        />
      )}

      {/* Command Palette (Cmd/Ctrl+K) */}
      <CommandPaletteModal
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        commands={commands}
      />

      {/* Keyboard Shortcuts Legend (?) */}
      <ShortcutsModal
        isOpen={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />

      {/* Accessible Toast Confirmation (4.5s, pause on hover/focus, Dismiss) */}
      <Toast message={toastMessage} onDismiss={() => setToastMessage('')} />

      {/* Regression Test Export Modal */}
      {exportModalOpen && testSuite && (
        <RegressionExportModal
          testSuite={testSuite}
          results={results}
          secretValues={environmentSecrets(config)}
          onClose={() => setExportModalOpen(false)}
        />
      )}
    </div>
  );
}
