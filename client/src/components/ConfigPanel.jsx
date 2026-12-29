import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, Code, AlertCircle, Wand2, Check, Shield } from 'lucide-react';
import { currentEnvironment, createDefaultEnvironments } from '../utils/environments.js';
import {
  getSecretValues,
  getVariableValues,
  redactText,
  substituteString
} from '../../../server/utils/environmentResolver.js';
import { isSensitiveHeader } from '../../../server/utils/redactHeaders.js';


const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

const DEPTH_OPTIONS = [
  ['auto', 'Auto'],
  ['quick', 'Quick'],
  ['standard', 'Standard'],
  ['deep', 'Deep']
];

const DEPTH_HINTS = {
  auto: 'auto-sized (about 8–42)',
  quick: '~8–12',
  standard: '~18–22',
  deep: '~35–42'
};

/**
 * Arrow-key / Home / End navigation for roving-tabindex radiogroups.
 * Moves both selection and keyboard focus so each group is a single Tab stop.
 */
function handleRadioGroupKeyDown(event, values, currentValue, onSelect, groupRef) {
  let nextIndex = -1;
  const currentIndex = Math.max(0, values.indexOf(currentValue));

  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowDown':
      nextIndex = (currentIndex + 1) % values.length;
      break;
    case 'ArrowLeft':
    case 'ArrowUp':
      nextIndex = (currentIndex - 1 + values.length) % values.length;
      break;
    case 'Home':
      nextIndex = 0;
      break;
    case 'End':
      nextIndex = values.length - 1;
      break;
    default:
      return;
  }

  event.preventDefault();
  onSelect(values[nextIndex]);
  const buttons = groupRef.current?.querySelectorAll('[role="radio"]');
  buttons?.[nextIndex]?.focus();
}

const REQUEST_TABS = ['rules', 'body', 'headers', 'response'];

function hasPopulatedBody(body) {
  if (!body) return false;
  if (typeof body === 'string') return body.trim().length > 0;
  if (typeof body === 'object') return Object.keys(body).length > 0;
  return false;
}

export default function ConfigPanel({
  config,
  onChangeConfig,
  onGeneratePlan,
  loading,
  running = false,
  error,
  activeModel = 'gemini-3.5-flash-lite',
  depth = 'auto',
  onDepthChange,
  concurrency = 1,
  onConcurrencyChange,
  delayMs = 0,
  onDelayChange
}) {
  // Locked rule: default to Body when an import has a body, else Rules.
  const computeDefaultTab = (cfg) => (
    cfg?.importMetadata && hasPopulatedBody(cfg?.body) ? 'body' : 'rules'
  );
  const [activeTab, setActiveTab] = useState(() => computeDefaultTab(config));
  const [formatErrors, setFormatErrors] = useState({
    body: null,
    headers: null,
    response: null
  });
  const [beautified, setBeautified] = useState(false);
  const methodGroupRef = useRef(null);
  const depthGroupRef = useRef(null);
  const tabListRef = useRef(null);
  const lastImportKeyRef = useRef(config?.importMetadata ? `${config.method}:${config.path}` : null);
  const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent || '');

  useEffect(() => {
    const nextImportKey = config?.importMetadata ? `${config.method}:${config.path}` : null;
    if (nextImportKey && nextImportKey !== lastImportKeyRef.current) {
      setActiveTab(hasPopulatedBody(config?.body) ? 'body' : 'rules');
    }
    lastImportKeyRef.current = nextImportKey;
  }, [config?.importMetadata, config?.method, config?.path, config?.body]);

  const environments = config.environments || createDefaultEnvironments();
  const environment = currentEnvironment(config);
  const resolvedPreview = redactText(
    substituteString(config.path || '', getVariableValues(environment.variables)),
    getSecretValues(environment.variables)
  );

  const updateEnvironment = (updater) => {
    const next = { ...environments };
    next[environment.name] = updater(next[environment.name] || { targetBaseUrl: '', variables: {} });
    onChangeConfig({ ...config, environments: next });
  };

  const setVariable = (name, patch) => updateEnvironment((env) => ({
    ...env,
    variables: {
      ...env.variables,
      [name]: { ...(env.variables?.[name] || { value: '', secret: false }), ...patch }
    }
  }));

  const renameVariable = (oldName, newName) => {
    if (oldName === newName) return;
    updateEnvironment((env) => {
      const variables = {};
      for (const [key, value] of Object.entries(env.variables || {})) {
        variables[key === oldName ? newName : key] = value;
      }
      return { ...env, variables };
    });
  };

  const removeVariable = (name) => updateEnvironment((env) => {
    const variables = { ...env.variables };
    delete variables[name];
    return { ...env, variables };
  });

  const addVariable = () => {
    let index = 1;
    while (Object.prototype.hasOwnProperty.call(environment.variables || {}, `variable-${index}`)) index += 1;
    setVariable(`variable-${index}`, { value: '', secret: false });
  };

  const updateEndpointConfig = (patch) => {
    const keys = Object.keys(patch);
    const pathOnly = keys.length === 1 && keys[0] === 'path';

    if (pathOnly) {
      const metadata = config.importMetadata
        ? {
            ...config.importMetadata,
            serverNeedsReview: false,
            serverBaseUrl: '',
            parameterNeedsReview: false,
            unresolvedParameters: []
          }
        : undefined;
      onChangeConfig({ ...config, ...patch, importMetadata: metadata });
      return;
    }

    const {
      expectedStatusCodes,
      expectedStatusReviewRequired,
      importMetadata,
      ...baseConfig
    } = config;
    onChangeConfig({ ...baseConfig, ...patch });
  };

  const handleMethodChange = (method) => {
    if (loading || running) return;
    updateEndpointConfig({
      method,
      expectedStatus: method === 'POST' ? 201 : 200
    });
  };

  const activeErrorTabs = Object.keys(formatErrors).filter(k => Boolean(formatErrors[k]));
  const hasAnyFormatError = activeErrorTabs.length > 0;

  const handleFormKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      if (!loading && !running && config.path && !hasAnyFormatError) {
        e.preventDefault();
        onGeneratePlan();
      }
    }
  };

  const handleBodyChange = (rawText) => {
    try {
      if (rawText.trim() === '') {
        onChangeConfig({ ...config, body: null });
        setFormatErrors(prev => ({ ...prev, body: null }));
        return;
      }
      const parsed = JSON.parse(rawText);
      onChangeConfig({ ...config, body: parsed });
      setFormatErrors(prev => ({ ...prev, body: null }));
    } catch {
      // Keep as string in config while editing, but track validation state
      onChangeConfig({ ...config, body: rawText });
      setFormatErrors(prev => ({ ...prev, body: 'Invalid JSON format in Request Body' }));
    }
  };

  const handleHeadersChange = (rawText) => {
    try {
      if (rawText.trim() === '') {
        onChangeConfig({ ...config, headers: null });
        setFormatErrors(prev => ({ ...prev, headers: null }));
        return;
      }
      const parsed = JSON.parse(rawText);
      onChangeConfig({ ...config, headers: parsed });
      setFormatErrors(prev => ({ ...prev, headers: null }));
    } catch {
      onChangeConfig({ ...config, headers: rawText });
      setFormatErrors(prev => ({ ...prev, headers: 'Invalid JSON format in Headers' }));
    }
  };

  const handleResponseChange = (rawText) => {
    try {
      if (rawText.trim() === '') {
        onChangeConfig({ ...config, sampleResponse: null });
        setFormatErrors(prev => ({ ...prev, response: null }));
        return;
      }
      const parsed = JSON.parse(rawText);
      onChangeConfig({ ...config, sampleResponse: parsed });
      setFormatErrors(prev => ({ ...prev, response: null }));
    } catch {
      onChangeConfig({ ...config, sampleResponse: rawText });
      setFormatErrors(prev => ({ ...prev, response: 'Invalid JSON format in Sample Response' }));
    }
  };

  const formatJson = () => {
    let key = 'body';
    let errorKey = 'body';
    let label = 'Request Body';
    if (activeTab === 'headers') {
      key = 'headers';
      errorKey = 'headers';
      label = 'Headers';
    } else if (activeTab === 'response') {
      key = 'sampleResponse';
      errorKey = 'response';
      label = 'Sample Response';
    }

    const currentVal = config[key];
    try {
      const source = typeof currentVal === 'string'
        ? (currentVal.trim() ? JSON.parse(currentVal) : null)
        : currentVal;

      if (source && typeof source === 'object') {
        onChangeConfig({ ...config, [key]: source });
        setFormatErrors(prev => ({ ...prev, [errorKey]: null }));
        setBeautified(true);
        setTimeout(() => setBeautified(false), 2000);
      }
    } catch (err) {
      setFormatErrors(prev => ({ ...prev, [errorKey]: `Cannot format ${label}: ${err.message}` }));
    }
  };

  const bodyString = typeof config.body === 'object' && config.body !== null
    ? JSON.stringify(config.body, null, 2)
    : (config.body || '');

  const headersString = typeof config.headers === 'object' && config.headers !== null
    ? JSON.stringify(config.headers, null, 2)
    : (config.headers || '');

  const responseString = typeof config.sampleResponse === 'object' && config.sampleResponse !== null
    ? JSON.stringify(config.sampleResponse, null, 2)
    : (config.sampleResponse || '');

  const headersObject = config.headers && typeof config.headers === 'object' && !Array.isArray(config.headers)
    ? config.headers
    : {};
  const headerEntriesCount = Object.keys(headersObject).length;
  const redactedHeaderKeys = Object.keys(headersObject).filter((key) => isSensitiveHeader(key));
  const postmanNoScriptsNotice = typeof config.businessRules === 'string' && /scripts were not executed/i.test(config.businessRules);
  const rulesLineCount = typeof config.businessRules === 'string' && config.businessRules.trim()
    ? config.businessRules.split(/\r?\n/).filter((line) => line.trim()).length
    : 0;
  const isLocked = loading || running;

  const handleTabKeyDown = (event) => {
    const idx = REQUEST_TABS.indexOf(activeTab);
    let next = -1;
    if (event.key === 'ArrowRight') next = (idx + 1) % REQUEST_TABS.length;
    else if (event.key === 'ArrowLeft') next = (idx - 1 + REQUEST_TABS.length) % REQUEST_TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = REQUEST_TABS.length - 1;
    if (next === -1) return;
    event.preventDefault();
    const targetTab = REQUEST_TABS[next];
    setActiveTab(targetTab);
    tabListRef.current?.querySelectorAll('[role="tab"]')?.[next]?.focus();
  };

  const methodTabIndex = (m, index) => (
    config.method === m ? 0 : (!METHODS.includes(config.method) && index === 0 ? 0 : -1)
  );
  const depthValues = DEPTH_OPTIONS.map(([value]) => value);
  const depthTabIndex = (value, index) => (
    depth === value ? 0 : (!depthValues.includes(depth) && index === 0 ? 0 : -1)
  );

  return (
    <div className="card request-panel">
      <div className="card-header">
        <div className="card-title">
          <Code size={18} aria-hidden="true" />
          <span>Describe the request</span>
        </div>
      </div>

      {error && (
        <div className="inline-alert" role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {running && (
        <div className="config-locked-note" role="status">
          Locked while tests run &mdash; cancel the run to edit request inputs.
        </div>
      )}

      {/* HTTP Method & Endpoint (compact sticky unified bar on desktop) */}
      <div className="form-group config-sticky-head">
        <label className="form-label">Endpoint</label>
        <div className="endpoint-row">
          <div
            ref={methodGroupRef}
            role="radiogroup"
            aria-label="HTTP Method"
            className="method-radiogroup"
            onKeyDown={(e) => {
              if (isLocked) return;
              handleRadioGroupKeyDown(e, METHODS, config.method, handleMethodChange, methodGroupRef);
            }}
          >
            {METHODS.map((m, index) => {
              const isSelected = config.method === m;
              return (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  tabIndex={methodTabIndex(m, index)}
                  disabled={isLocked}
                  onClick={() => handleMethodChange(m)}
                  className={`method-pill method-radio-option method-${m.toLowerCase()}`}
                >
                  {m}
                </button>
              );
            })}
          </div>

          <input
            type="text"
            className="form-input endpoint-input"
            disabled={isLocked}
            value={config.path}
            onChange={(e) => updateEndpointConfig({ path: e.target.value })}
            onKeyDown={handleFormKeyDown}
            placeholder="/api/demo/orders or https://api.yoursite.com/orders"
            aria-label="Target Endpoint URL"
            aria-describedby="endpoint-guard-hint"
          />

          <div className="status-field">
            <label className="status-label" htmlFor="expected-status">Success</label>
            <input
              id="expected-status"
              type="number"
              className="form-input status-input"
              disabled={isLocked}
              value={config.expectedStatus ?? ''}
              onChange={(e) => updateEndpointConfig({ expectedStatus: e.target.value === '' ? '' : Number(e.target.value) })}
              onKeyDown={handleFormKeyDown}
              title="Expected Success Status Code"
              aria-label="Expected Success Status Code"
              aria-describedby="endpoint-guard-hint"
            />
          </div>
        </div>
      </div>

      <div className="form-group">
        <p id="endpoint-guard-hint" className="endpoint-hint">
          Success is the status code that counts as a passing response (usually 200 or 201). Relative{' '}
          <code>/api/demo/...</code> paths run in this app&apos;s sandbox; absolute local, private and cloud-metadata URLs are
          blocked by the SSRF guard.
        </p>
        {Array.isArray(config.expectedStatusCodes) && config.expectedStatusCodes.length > 0 && (
          <p className="form-hint" role="status">
            Imported success responses: {config.expectedStatusCodes.join(', ')}. These are used when generating tests.
          </p>
        )}
        {(config.expectedStatusReviewRequired || config.importMetadata?.serverNeedsReview) && (
          <p className="openapi-review-hint" role="status">
            {config.expectedStatusReviewRequired && !config.expectedStatusCodes?.length
              ? 'The specification does not declare a success response. Confirm the expected status before running tests.'
              : 'Review the imported server URL before running tests.'}
          </p>
        )}
        {postmanNoScriptsNotice && activeTab !== 'rules' && (
          <p className="import-contract-strip" role="note">
            Postman collection imported as data only &mdash; scripts were not executed.
          </p>
        )}
      </div>

      {/* Named environment and its variables */}
      <div className="form-group">
        <label className="form-label" htmlFor="environment-select">Environment</label>
        <select
          id="environment-select"
          className="form-input"
          disabled={isLocked}
          value={config.environment || environment.name}
          aria-describedby="environment-hint"
          onChange={(e) => onChangeConfig({ ...config, environment: e.target.value })}
        >
          {Object.keys(environments).map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
        <p id="environment-hint" className="form-hint">
          Use <code className="mono-code">{'{{baseUrl}}'}</code> and{' '}
          <code className="mono-code">{'{{apiKey}}'}</code> in the endpoint, headers, or body.
          Secret values are used at run time and are never saved in the browser.
        </p>
        {resolvedPreview !== (config.path || '') && (
          <p className="form-hint">
            Resolved endpoint: <code className="mono-code">{resolvedPreview}</code>
          </p>
        )}
        <details className="disclosure-section">
          <summary className="disclosure-summary">
            Environment variables
          </summary>
          <div className="env-vars-body">
            {Object.entries(environment.variables || {}).map(([name, raw], index) => {
              const record = raw && typeof raw === 'object' ? raw : { value: raw, secret: false };
              return (
                <div key={index} className="env-var-row">
                  <input
                    type="text"
                    className="form-input env-var-name"
                    disabled={isLocked}
                    value={name}
                    aria-label={`Variable ${name} name`}
                    onChange={(e) => renameVariable(name, e.target.value)}
                  />
                  <input
                    type={record.secret ? 'password' : 'text'}
                    className="form-input env-var-value"
                    disabled={isLocked}
                    value={record.value ?? ''}
                    placeholder={record.secret ? 'Not saved' : ''}
                    autoComplete="off"
                    aria-label={`Value for ${name}`}
                    onChange={(e) => setVariable(name, { value: e.target.value })}
                  />
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      disabled={isLocked}
                      checked={Boolean(record.secret)}
                      aria-label={`Mark ${name} as secret`}
                      onChange={(e) => setVariable(name, { secret: e.target.checked })}
                    />
                    Secret
                  </label>
                  <button
                    type="button"
                    className="btn btn-secondary env-var-remove"
                    disabled={isLocked}
                    aria-label={`Remove variable ${name}`}
                    onClick={() => removeVariable(name)}
                  >
                    Remove
                  </button>
                </div>
              );
            })}
            <button type="button" className="btn btn-secondary env-var-add" disabled={isLocked} onClick={addVariable}>
              Add variable
            </button>
          </div>
        </details>
      </div>

      {/* Tabs: Rules | Body | Headers | Expected (inactive panels stay mounted with hidden) */}
      <div className="request-tabs-bar">
        <div
          ref={tabListRef}
          role="tablist"
          aria-label="Request specification tabs"
          className="request-tablist"
          onKeyDown={handleTabKeyDown}
        >
          <button
            type="button"
            role="tab"
            id="tab-rules"
            aria-selected={activeTab === 'rules'}
            aria-controls="panel-rules"
            tabIndex={activeTab === 'rules' ? 0 : -1}
            onClick={() => setActiveTab('rules')}
            className="request-tab"
          >
            <span>Rules</span>
            {rulesLineCount > 0 && <span className="tab-count tabular-nums">{rulesLineCount}</span>}
          </button>
          <button
            type="button"
            role="tab"
            id="tab-body"
            aria-selected={activeTab === 'body'}
            aria-controls="panel-body"
            tabIndex={activeTab === 'body' ? 0 : -1}
            onClick={() => setActiveTab('body')}
            className="request-tab"
          >
            <span>Body</span>
            {formatErrors.body ? (
              <span className="tab-dot tab-dot-error" title="Syntax error in Request Body" />
            ) : Boolean(bodyString && bodyString.trim()) ? (
              <span className="tab-dot tab-dot-filled" title="Has content" />
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            id="tab-headers"
            aria-selected={activeTab === 'headers'}
            aria-controls="panel-headers"
            tabIndex={activeTab === 'headers' ? 0 : -1}
            onClick={() => setActiveTab('headers')}
            className="request-tab"
          >
            <span>Headers</span>
            {headerEntriesCount > 0 && <span className="tab-count tabular-nums">{headerEntriesCount}</span>}
            {formatErrors.headers && <span className="tab-dot tab-dot-error" title="Syntax error in Headers" />}
          </button>
          <button
            type="button"
            role="tab"
            id="tab-response"
            aria-selected={activeTab === 'response'}
            aria-controls="panel-response"
            tabIndex={activeTab === 'response' ? 0 : -1}
            onClick={() => setActiveTab('response')}
            className="request-tab"
          >
            <span>Expected</span>
            {formatErrors.response ? (
              <span className="tab-dot tab-dot-error" title="Syntax error in Sample Response" />
            ) : Boolean(responseString && responseString.trim()) ? (
              <span className="tab-dot tab-dot-filled" title="Has content" />
            ) : null}
          </button>
        </div>

        {activeTab !== 'rules' && (
          <button
            type="button"
            onClick={formatJson}
            disabled={isLocked}
            className="btn btn-secondary beautify-btn"
            title={`Prettify ${activeTab === 'body' ? 'Request Body' : activeTab === 'headers' ? 'Headers' : 'Sample Response'} with 2-space indentation`}
          >
            {beautified ? (
              <>
                <Check size={13} className="inline-icon-pass" aria-hidden="true" />
                <span className="beautify-label-done">Formatted</span>
              </>
            ) : (
              <>
                <Wand2 size={13} aria-hidden="true" />
                <span>Beautify JSON</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Tab Contents (always mounted; inactive panels use hidden) */}
      <div
        role="tabpanel"
        id="panel-rules"
        aria-labelledby="tab-rules"
        hidden={activeTab !== 'rules'}
        className="form-group"
      >
        <div className="form-label-row">
          <label className="form-label form-label-strong" htmlFor="business-rules-input">
            What should this API guarantee?
          </label>
          <span className="form-label-meta">Plain English business rules</span>
        </div>
        <textarea
          id="business-rules-input"
          className="form-textarea form-textarea-prose"
          rows={4}
          readOnly={isLocked}
          value={config.businessRules}
          onChange={(e) => onChangeConfig({ ...config, businessRules: e.target.value })}
          onKeyDown={handleFormKeyDown}
          placeholder="e.g. Quantity must be greater than zero. Unit price cannot be negative. Total price must equal quantity * unit price. Invalid orders must be rejected with 400 Bad Request."
          aria-label="API Contract Business Rules"
        />
      </div>

      <div
        role="tabpanel"
        id="panel-body"
        aria-labelledby="tab-body"
        hidden={activeTab !== 'body'}
        className="form-group"
      >
        <textarea
          className={`form-textarea${formatErrors.body ? ' form-textarea-invalid' : ''}`}
          rows={5}
          readOnly={isLocked}
          value={bodyString}
          onChange={(e) => handleBodyChange(e.target.value)}
          onKeyDown={handleFormKeyDown}
          placeholder='{\n  "productId": 101,\n  "quantity": 2,\n  "unitPrice": 500\n}'
          aria-label="Request Body JSON payload"
        />
        {formatErrors.body && (
          <div className="field-error" role="alert">
            <AlertCircle size={13} aria-hidden="true" />
            <span>{formatErrors.body}</span>
          </div>
        )}
      </div>

      <div
        role="tabpanel"
        id="panel-headers"
        aria-labelledby="tab-headers"
        hidden={activeTab !== 'headers'}
        className="form-group"
      >
        <textarea
          className={`form-textarea${formatErrors.headers ? ' form-textarea-invalid' : ''}`}
          rows={4}
          readOnly={isLocked}
          value={headersString}
          onChange={(e) => handleHeadersChange(e.target.value)}
          onKeyDown={handleFormKeyDown}
          placeholder='{\n  "Content-Type": "application/json"\n}'
          aria-label="Request Headers JSON"
        />
        {redactedHeaderKeys.length > 0 && (
          <div className="redacted-header-badges" aria-label="Auto-redacted sensitive headers">
            <Shield size={12} aria-hidden="true" />
            <span>Auto-redacted in logs &amp; exports:</span>
            {redactedHeaderKeys.map((key) => (
              <span key={key} className="redacted-chip">
                <code>{key}</code> Redacted
              </span>
            ))}
          </div>
        )}
        {formatErrors.headers && (
          <div className="field-error" role="alert">
            <AlertCircle size={13} aria-hidden="true" />
            <span>{formatErrors.headers}</span>
          </div>
        )}
      </div>

      <div
        role="tabpanel"
        id="panel-response"
        aria-labelledby="tab-response"
        hidden={activeTab !== 'response'}
        className="form-group"
      >
        <div className="response-hint-row">
          <span className="response-hint-text">
            Used by AI to synthesize contract schema assertions &amp; invariants
          </span>
        </div>
        <textarea
          className={`form-textarea${formatErrors.response ? ' form-textarea-invalid' : ''}`}
          rows={4}
          readOnly={isLocked}
          value={responseString}
          onChange={(e) => handleResponseChange(e.target.value)}
          onKeyDown={handleFormKeyDown}
          placeholder='{\n  "success": true,\n  "order": { "totalPrice": 1000 }\n}'
          aria-label="Sample Response JSON"
        />
        {formatErrors.response && (
          <div className="field-error" role="alert">
            <AlertCircle size={13} aria-hidden="true" />
            <span>{formatErrors.response}</span>
          </div>
        )}
      </div>

      {/* Test depth selector */}
      <div className="form-group form-group-depth">
        <span className="form-label" id="test-depth-label">Test depth</span>
        <div
          ref={depthGroupRef}
          className="depth-selector"
          role="radiogroup"
          aria-labelledby="test-depth-label"
          onKeyDown={(e) => {
            if (isLocked || !onDepthChange) return;
            handleRadioGroupKeyDown(e, depthValues, depth, onDepthChange, depthGroupRef);
          }}
        >
          {DEPTH_OPTIONS.map(([value, label], index) => {
            const isSelected = depth === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={isSelected}
                tabIndex={depthTabIndex(value, index)}
                disabled={isLocked}
                onClick={() => onDepthChange?.(value)}
                className={`filter-chip ${isSelected ? 'filter-chip-active' : ''}`}
              >
                {label}
              </button>
            );
          })}
        </div>
        <p className="form-hint form-hint-tight">
          Targets are caps — simple APIs won’t be padded.
        </p>
      </div>

      {/* Advanced runner controls */}
      <details className="disclosure-section">
        <summary className="disclosure-summary">
          Advanced runner controls
        </summary>
        <div className="advanced-runner-grid">
          <div className="form-group form-group-flush">
            <label className="form-label" htmlFor="runner-concurrency">Concurrency</label>
            <input
              id="runner-concurrency"
              type="number"
              className="form-input"
              disabled={isLocked}
              min={1}
              max={5}
              step={1}
              value={concurrency}
              aria-describedby="runner-concurrency-hint"
              onChange={(e) => onConcurrencyChange?.(e.target.value === '' ? '' : Number(e.target.value))}
            />
            <p id="runner-concurrency-hint" className="form-hint">
              Tests in flight at once (1–5, default 1).
            </p>
          </div>
          <div className="form-group form-group-flush">
            <label className="form-label" htmlFor="runner-delay">Pacing delay ms</label>
            <input
              id="runner-delay"
              type="number"
              className="form-input"
              disabled={isLocked}
              min={0}
              max={5000}
              step={100}
              value={delayMs}
              aria-describedby="runner-delay-hint"
              onChange={(e) => onDelayChange?.(e.target.value === '' ? '' : Number(e.target.value))}
            />
            <p id="runner-delay-hint" className="form-hint">
              Pause between tests (0–5000 ms, default 0).
            </p>
          </div>
        </div>
      </details>

      {/* CTA Button */}
      <div className="config-cta-row">
        <div className="config-cta-meta">
          {activeModel} will generate {DEPTH_HINTS[depth] || DEPTH_HINTS.auto} structured edge cases
        </div>

        <button
          type="button"
          onClick={onGeneratePlan}
          disabled={isLocked || !config.path || hasAnyFormatError}
          className="btn btn-primary config-cta-btn"
          title={hasAnyFormatError
            ? `Fix JSON formatting errors in: ${activeErrorTabs.map(t => t === 'body' ? 'Request Body' : t === 'headers' ? 'Headers' : 'Sample Response').join(', ')}`
            : `Generate Test Plan (${isMac ? '⌘+Enter' : 'Ctrl+Enter'})`}
        >
          {loading ? (
            <span>Analyzing with {activeModel}...</span>
          ) : (
            <>
              <Sparkles size={16} aria-hidden="true" />
              <span>Generate Test Plan</span>
              <kbd className="kbd-on-primary">{isMac ? 'Cmd+Enter' : 'Ctrl+Enter'}</kbd>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
