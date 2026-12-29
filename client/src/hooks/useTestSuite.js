import { useState, useRef, useEffect } from 'react';
import { PRESETS } from '../utils/presets.js';
import { buildConfigFromEndpoint } from '../utils/openApiEndpoint.js';
import { runBatch } from '../utils/batchRunner.js';
import {
  buildGenerationConfig,
  currentAuth,
  currentEnvironment,
  environmentSecrets,
  environmentValues,
  resolvedBaseUrl
} from '../utils/environments.js';
import { redactSecrets, redactText } from '../../../server/utils/environmentResolver.js';
import { generateTestPlanApi, runTestsApi, explainFailureApi } from '../services/api.js';

const DEPTH_STORAGE_KEY = 'apiforge_depth_v1';
const VALID_DEPTHS = ['auto', 'quick', 'standard', 'deep'];

function loadSavedDepth() {
  try {
    const saved = localStorage.getItem(DEPTH_STORAGE_KEY);
    return VALID_DEPTHS.includes(saved) ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

/**
 * All test-suite, execution, import, batch and failure-inspection state and
 * handlers. `configRef`, `setConfig`, `setCurrentTab` and the cancellation ref
 * are injected so this hook owns behaviour without owning the workspace form.
 */
export function useTestSuite({
  configRef,
  setConfig,
  setCurrentTab,
  batchRunIdRef,
  aiSettings,
  health,
  timeoutMs,
  recordRunToHistory
}) {
  const [testSuite, setTestSuite] = useState(null);
  const [customRequestStarted, setCustomRequestStarted] = useState(false);
  const [openApiImportOpen, setOpenApiImportOpen] = useState(false);
  const [postmanImportOpen, setPostmanImportOpen] = useState(false);
  const [batch, setBatch] = useState(null); // { entries, running }
  const [results, setResults] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [runningTests, setRunningTests] = useState(false);
  const [planError, setPlanError] = useState(null);
  const [banner, setBanner] = useState(null);
  const [inspectingFailure, setInspectingFailure] = useState(null); // { test, result }
  const [failureExplanation, setFailureExplanation] = useState(null);
  const [explainingFailure, setExplainingFailure] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  // Generation depth + runner pacing, owned here so every generation/run path
  // (single, demo, batch) uses the same settings. Only non-secret `depth` is
  // persisted locally; concurrency and delayMs always reset to safe defaults.
  const [depth, setDepth] = useState(loadSavedDepth);
  const [concurrency, setConcurrency] = useState(1);
  const [delayMs, setDelayMs] = useState(0);

  useEffect(() => {
    try {
      if (VALID_DEPTHS.includes(depth)) {
        localStorage.setItem(DEPTH_STORAGE_KEY, depth);
      }
    } catch {
      // Ignore storage errors (private browsing / quota).
    }
  }, [depth]);
  // Live streamed progress ({ mode: 'generation' | 'execution', ... }) driving
  // LiveProgressBanner; null when idle.
  const [progress, setProgress] = useState(null);
  const abortRef = useRef(null);
  const inspectingFailureRef = useRef(null);
  useEffect(() => {
    inspectingFailureRef.current = inspectingFailure;
  }, [inspectingFailure]);

  const syncInspectorResult = (updatedResults, candidateTests = []) => {
    const active = inspectingFailureRef.current;
    if (!active?.test?.id || !Array.isArray(updatedResults)) return;
    const nextResult = updatedResults.find(r => r && r.id === active.test.id);
    if (!nextResult) return;
    const nextTest = candidateTests.find(t => t && t.id === active.test.id);
    setInspectingFailure(prev =>
      prev?.test?.id === active.test.id
        ? { ...prev, test: nextTest ? { ...prev.test, ...nextTest } : prev.test, result: nextResult }
        : prev
    );
    setFailureExplanation(null);
  };

  const isAbortError = (err) => err?.name === 'AbortError';

  const handleCancelProgress = () => {
    abortRef.current?.abort();
  };

  const handleDismissProgress = () => setProgress(null);

  const applyGenerationProgress = (event) => {
    if (!event || typeof event !== 'object') return;
    setProgress((prev) => {
      const base = prev && prev.mode === 'generation'
        ? prev
        : {
            mode: 'generation',
            stage: 'starting',
            startedAt: Date.now(),
            chunkIndex: 0,
            totalChunks: 0,
            totalSoFar: 0,
            deduplicatedCount: null
          };
      switch (event.type) {
        case 'start':
          return {
            ...base,
            stage: 'starting',
            depth: event.depth,
            tier: event.tier,
            targetMin: event.targetMin,
            targetMax: event.targetMax,
            maxTests: event.maxTests,
            totalChunks: event.totalChunks || base.totalChunks
          };
        case 'chunk_start':
          return { ...base, stage: 'chunk_start', chunkIndex: event.chunkIndex, totalChunks: event.totalChunks };
        case 'chunk_done':
          return {
            ...base,
            stage: 'chunk_done',
            chunkIndex: event.chunkIndex,
            totalChunks: event.totalChunks,
            totalSoFar: event.totalSoFar
          };
        case 'dedupe':
          return { ...base, stage: 'dedupe', deduplicatedCount: event.deduplicatedCount, totalSoFar: event.afterCount };
        case 'complete':
          return {
            ...base,
            stage: 'complete',
            completedAt: Date.now(),
            totalSoFar: event.data?.tests?.length ?? base.totalSoFar,
            deduplicatedCount: Number.isFinite(event.data?.deduplicatedCount)
              ? event.data.deduplicatedCount
              : base.deduplicatedCount
          };
        default:
          return base;
      }
    });
  };

  /** Shared streamed generation path for the manual and demo flows. */
  const runGeneration = async (sourceConfig) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingPlan(true);
    setPlanError(null);
    setBanner(null);
    setResults(null);
    setSummary(null);
    setProgress({
      mode: 'generation',
      stage: 'starting',
      startedAt: Date.now(),
      chunkIndex: 0,
      totalChunks: 0,
      totalSoFar: 0,
      deduplicatedCount: null
    });

    try {
      const plan = await generateTestPlanApi({
        ...buildGenerationConfig(sourceConfig),
        depth,
        maxTests: sourceConfig.maxTests,
        useOfflineDemo: fallbackToOffline()
      }, aiSettings, { onProgress: applyGenerationProgress, signal: controller.signal });
      setTestSuite(plan);
      setCurrentTab('lab');
      return plan;
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        // User cancelled: clear the banner silently, keep the workspace.
        setProgress(null);
      } else {
        setPlanError(err.message);
        setProgress(null);
      }
      return null;
    } finally {
      setLoadingPlan(false);
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const fallbackToOffline = () => {
    const isCustomActive = !aiSettings.useServerKey && aiSettings.customKey;
    return !isCustomActive && !health?.aiConfigured;
  };

  const handleGeneratePlan = async () => {
    await runGeneration(configRef.current);
  };

  const handleLoadDemo = async () => {
    const demoPreset = PRESETS[0];
    const nextConfig = {
      ...configRef.current,
      method: demoPreset.method,
      path: demoPreset.path,
      expectedStatus: demoPreset.expectedStatus,
      headers: demoPreset.headers,
      body: demoPreset.body,
      sampleResponse: demoPreset.sampleResponse,
      businessRules: demoPreset.businessRules
    };
    setConfig(nextConfig);

    const plan = await runGeneration(nextConfig);
    if (plan) setCustomRequestStarted(false);
  };

  const handleOpenApiImport = () => {
    setPlanError(null);
    setBanner(null);
    setResults(null);
    setSummary(null);
    setTestSuite(null);
    setCustomRequestStarted(false);
    setPostmanImportOpen(false);
    setOpenApiImportOpen(true);
  };

  const handleOpenPostmanImport = () => {
    setPlanError(null);
    setBanner(null);
    setResults(null);
    setSummary(null);
    setTestSuite(null);
    setCustomRequestStarted(false);
    setOpenApiImportOpen(false);
    setPostmanImportOpen(true);
  };

  const handleChooseOpenApiEndpoint = (endpoint) => {
    setConfig(buildConfigFromEndpoint(configRef.current, endpoint));
    setTestSuite(null);
    setResults(null);
    setSummary(null);
    setPlanError(null);
    setOpenApiImportOpen(false);
    setCustomRequestStarted(true);
    setCurrentTab('lab');
  };

  const handleChooseOpenApiEndpoints = async (endpoints) => {
    const runId = batchRunIdRef.current + 1;
    batchRunIdRef.current = runId;
    const isCurrent = () => batchRunIdRef.current === runId;

    setPlanError(null);
    setBanner(null);
    setResults(null);
    setSummary(null);
    setTestSuite(null);
    setCustomRequestStarted(false);
    setOpenApiImportOpen(false);
    setBatch({ entries: [], running: true });
    setCurrentTab('lab');

    try {
      const entries = await runBatch({
        endpoints,
        shouldContinue: isCurrent,
        prepare: (endpoint) => buildConfigFromEndpoint(configRef.current, endpoint),
        generate: (preparedConfig) => generateTestPlanApi({
          ...buildGenerationConfig(preparedConfig),
          depth,
          maxTests: preparedConfig.maxTests,
          useOfflineDemo: fallbackToOffline()
        }, aiSettings),
        execute: async (preparedConfig, plan) => {
          const runnerRes = await runTestsApi({
            targetBaseUrl: resolvedBaseUrl(preparedConfig),
            tests: plan.tests || [],
            timeoutMs,
            concurrency,
            delayMs,
            environment: currentEnvironment(preparedConfig),
            auth: currentAuth(preparedConfig),
            values: environmentValues(preparedConfig)
          });
          return {
            ...runnerRes,
            results: redactSecrets(runnerRes.results || [], environmentSecrets(preparedConfig))
          };
        },
        onProgress: (nextEntries) => {
          if (isCurrent()) setBatch({ entries: nextEntries, running: true });
        }
      });
      if (isCurrent()) setBatch({ entries, running: false });
    } catch (error) {
      if (isCurrent()) {
        setBatch({ entries: [], running: false });
        setBanner({ message: `Batch run failed: ${error.message}.` });
      }
    }
  };

  const handleOpenBatchEntry = (entry) => {
    if (!entry?.config) return;
    batchRunIdRef.current += 1;
    setConfig(entry.config);
    setTestSuite(entry.testSuite || null);
    setResults(entry.results || []);
    setSummary(entry.summary || null);
    setBatch(null);
    setCustomRequestStarted(true);
    setCurrentTab('lab');
  };

  // Postman requests are imported verbatim: {{variables}} stay as placeholders
  // and the shared resolver replaces them with the selected environment's values.
  const handleChoosePostmanRequest = (request) => {
    const body = request.request?.body;
    const rules = [
      request.apiTitle ? `Collection: ${request.apiTitle}` : '',
      request.summary ? `Request: ${request.summary}` : '',
      'Postman import: scripts were not executed. Confirm the target URL, headers, body and expected status before generating tests.'
    ].filter(Boolean).join('\n');

    setConfig({
      ...configRef.current,
      method: request.method || 'GET',
      path: request.path || '',
      expectedStatus: '',
      expectedStatusCodes: [],
      expectedStatusReviewRequired: true,
      importMetadata: {
        source: 'postman',
        apiTitle: request.apiTitle,
        operationId: request.operationId,
        requiresReview: true
      },
      headers: request.request?.headers || {},
      body: body == null ? '' : (typeof body === 'string' ? body : JSON.stringify(body, null, 2)),
      sampleResponse: '',
      businessRules: rules
    });
    setTestSuite(null);
    setResults(null);
    setSummary(null);
    setPlanError(null);
    setPostmanImportOpen(false);
    setCustomRequestStarted(true);
    setCurrentTab('lab');
  };

  const handleToggleSelect = (testId) => {
    if (!testSuite) return;
    const updated = testSuite.tests.map(t =>
      t.id === testId ? { ...t, selected: t.selected === false ? true : false } : t
    );
    setTestSuite({ ...testSuite, tests: updated });
  };

  const handleSelectAll = () => {
    if (!testSuite) return;
    const updated = testSuite.tests.map(t => ({ ...t, selected: true }));
    setTestSuite({ ...testSuite, tests: updated });
  };

  const handleDeselectAll = () => {
    if (!testSuite) return;
    const updated = testSuite.tests.map(t => ({ ...t, selected: false }));
    setTestSuite({ ...testSuite, tests: updated });
  };

  const handleUpdateTest = (testId, patch) => {
    if (!testSuite) return;
    const updated = testSuite.tests.map(t =>
      t.id === testId ? { ...t, ...patch } : t
    );
    setTestSuite({ ...testSuite, tests: updated });
  };

  const handleConfirmTests = (testIds) => {
    if (!Array.isArray(testIds) || testIds.length === 0) return;
    const confirmedIds = new Set(testIds);
    setTestSuite(prev => (prev
      ? { ...prev, tests: (prev.tests || []).map(t => (confirmedIds.has(t.id) ? { ...t, confirmed: true } : t)) }
      : prev));
  };

  const handleRunSelected = async (maybeOptions) => {
    if (!testSuite) return;
    // React passes a SyntheticEvent when invoked directly from onClick; treat
    // an options object with `testIds` as a targeted subset run (e.g. failed only).
    const explicitIds = Array.isArray(maybeOptions?.testIds)
      ? new Set(maybeOptions.testIds)
      : null;
    const isSubsetRun = Boolean(explicitIds);
    const testsToRun = isSubsetRun
      ? testSuite.tests.filter(t => explicitIds.has(t.id)).map(t => ({ ...t, selected: true }))
      : testSuite.tests;

    const config = configRef.current;
    const secrets = environmentSecrets(config);
    const executableCount = testsToRun.filter(
      t => t.selected !== false && !(t.requiresReview && !t.confirmed)
    ).length;

    if (isSubsetRun && executableCount === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setRunningTests(true);
    setBanner(null);
    setProgress({
      mode: 'execution',
      stage: 'running',
      startedAt: Date.now(),
      currentTestName: null,
      completed: 0,
      total: executableCount,
      passed: 0,
      failed: 0,
      errors: 0,
      etaMs: null
    });

    const applyRunProgress = (event) => {
      if (!event || typeof event !== 'object') return;
      if (event.type === 'test_start') {
        setProgress(prev => (prev ? { ...prev, currentTestName: event.name } : prev));
      } else if (event.type === 'test_done') {
        // Incremental update: the card shows its result as soon as it lands.
        if (event.result) {
          const safeResult = redactSecrets([event.result], secrets)[0];
          setResults(prev => [...(prev || []).filter(r => r.id !== safeResult.id), safeResult]);
          syncInspectorResult([safeResult], testSuite.tests);
        }
        setProgress(prev => (prev ? {
          ...prev,
          currentTestName: event.name,
          completed: event.completed,
          total: event.total,
          passed: event.passed,
          failed: event.failed,
          errors: event.errors,
          etaMs: event.etaMs
        } : prev));
      }
    };

    try {
      const runnerRes = await runTestsApi({
        targetBaseUrl: resolvedBaseUrl(config),
        tests: testsToRun,
        timeoutMs,
        concurrency,
        delayMs,
        environment: currentEnvironment(config),
        auth: currentAuth(config),
        values: environmentValues(config)
      }, { onProgress: applyRunProgress, signal: controller.signal });

      const safeResults = redactSecrets(runnerRes.results || [], secrets);
      if (isSubsetRun) {
        const mergedMap = new Map((results || []).map(r => [r.id, r]));
        for (const nextResult of safeResults) {
          mergedMap.set(nextResult.id, nextResult);
        }
        const mergedResults = testSuite.tests
          .map(t => mergedMap.get(t.id))
          .filter(Boolean);
        const mergedSummary = {
          total: mergedResults.length,
          passed: mergedResults.filter(r => r.status === 'PASS').length,
          failed: mergedResults.filter(r => r.status === 'FAIL').length,
          errors: mergedResults.filter(r => r.status === 'ERROR').length,
          skipped: mergedResults.filter(r => r.status === 'SKIPPED').length,
          needsReview: testSuite.tests.filter(t => t.requiresReview && !t.confirmed).length
        };
        setSummary(mergedSummary);
        setResults(mergedResults);
        syncInspectorResult(safeResults, testSuite.tests);
        recordRunToHistory(testSuite, mergedSummary, mergedResults, config.path, secrets);
      } else {
        setSummary(runnerRes.summary);
        setResults(safeResults);
        syncInspectorResult(safeResults, testSuite.tests);
        recordRunToHistory(testSuite, runnerRes.summary, safeResults, config.path, secrets);
      }
    } catch (err) {
      if (!(isAbortError(err) || controller.signal.aborted)) {
        setBanner({
          message: err.isNetworkError
            ? `Execution failed: ${err.message}`
            : `Execution failed: ${err.message}. The backend runner did not respond — confirm the API server is up and retry.`
        });
      }
    } finally {
      setRunningTests(false);
      setProgress(null);
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const handleRunSingle = async (test) => {
    setRunningTests(true);
    try {
      const config = configRef.current;
      const runnerRes = await runTestsApi({
        targetBaseUrl: resolvedBaseUrl(config),
        tests: [{ ...test, selected: true }],
        timeoutMs,
        concurrency,
        delayMs,
        environment: currentEnvironment(config),
        auth: currentAuth(config),
        values: environmentValues(config)
      });

      const singleResult = redactSecrets(runnerRes.results[0] || {}, environmentSecrets(config));
      setResults(prev => {
        const filtered = (prev || []).filter(r => r.id !== test.id);
        return [...filtered, singleResult];
      });
      syncInspectorResult([singleResult], [test]);
    } catch (err) {
      setBanner({
        message: err.isNetworkError
          ? `Test execution failed: ${err.message}`
          : `Test execution failed: ${err.message}. Confirm the backend runner is running and try again.`
      });
    } finally {
      setRunningTests(false);
    }
  };

  const handleInspectFailure = (test, result) => {
    setInspectingFailure({ test, result });
    setFailureExplanation(null);
  };

  const handleExplainFailure = async (test, result) => {
    setExplainingFailure(true);
    try {
      const config = configRef.current;
      const explanation = await explainFailureApi({
        test,
        actual: result.actual,
        failedAssertion: result.failureReason,
        businessRules: redactText(config.businessRules || '', environmentSecrets(config))
      }, aiSettings);
      setFailureExplanation(explanation);
    } catch (err) {
      setBanner({ message: `Could not generate an AI explanation: ${err.message}. The failure details and cURL above remain available.` });
    } finally {
      setExplainingFailure(false);
    }
  };

  const handleLoadRecentRun = (run) => {
    abortRef.current?.abort();
    abortRef.current = null;
    batchRunIdRef.current += 1;
    setBatch(null);
    setProgress(null);
    setOpenApiImportOpen(false);
    setPostmanImportOpen(false);
    setPlanError(null);
    setBanner(null);
    setInspectingFailure(null);
    setFailureExplanation(null);
    setExportModalOpen(false);
    setTestSuite({
      suiteName: run.suiteName,
      summary: `Restored from session history (${new Date(run.timestamp).toLocaleTimeString()})`,
      tests: run.tests
    });
    const runPath = run.path || '';
    const firstMethod = run.tests?.[0]?.request?.method;
    const validMethod = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(String(firstMethod || '').toUpperCase())
      ? String(firstMethod).toUpperCase()
      : null;
    if (runPath || validMethod) {
      setConfig(prev => ({
        ...prev,
        ...(runPath ? { path: runPath } : {}),
        ...(validMethod ? { method: validMethod } : {})
      }));
    }
    setCustomRequestStarted(Boolean(runPath && !runPath.startsWith('/api/demo/')));
    setSummary(run.summary);
    setResults(run.results);
    setCurrentTab('lab');
  };

  const handleBackToStart = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setProgress(null);
    batchRunIdRef.current += 1;
    setBatch(null);
    setTestSuite(null);
    setResults(null);
    setSummary(null);
    setCustomRequestStarted(false);
    setOpenApiImportOpen(false);
    setPostmanImportOpen(false);
    setPlanError(null);
    setBanner(null);
    setInspectingFailure(null);
    setFailureExplanation(null);
    setExportModalOpen(false);
  };

  return {
    testSuite, setTestSuite,
    customRequestStarted, setCustomRequestStarted,
    openApiImportOpen, setOpenApiImportOpen, postmanImportOpen, setPostmanImportOpen,
    batch,
    results, setResults,
    summary, setSummary,
    loadingPlan, runningTests,
    planError, setPlanError,
    banner, setBanner,
    inspectingFailure, setInspectingFailure,
    failureExplanation, explainingFailure,
    exportModalOpen, setExportModalOpen,
    depth, setDepth,
    concurrency, setConcurrency,
    delayMs, setDelayMs,
    progress, handleCancelProgress, handleDismissProgress,
    handleGeneratePlan, handleLoadDemo,
    handleOpenApiImport, handleOpenPostmanImport,
    handleChooseOpenApiEndpoint, handleChooseOpenApiEndpoints,
    handleOpenBatchEntry, handleChoosePostmanRequest,
    handleToggleSelect, handleSelectAll, handleDeselectAll, handleUpdateTest, handleConfirmTests,
    handleRunSelected, handleRunSingle,
    handleInspectFailure, handleExplainFailure,
    handleLoadRecentRun, handleBackToStart
  };
}
