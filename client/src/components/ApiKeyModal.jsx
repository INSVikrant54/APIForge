import React, { useState, useEffect } from 'react';
import { X, Key, Eye, EyeOff, Check, AlertCircle, Cpu, ExternalLink, ShieldCheck, Trash2 } from 'lucide-react';
import { verifyApiKeyApi } from '../services/api.js';

const AVAILABLE_MODELS = [
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite — Fastest Response' },
  { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash — High-Speed General Model' },
  { id: 'gemma-4-26b-a4b-it', name: 'Gemma 4 (26B-A4B-IT) — High Quality Reasoning' },
  { id: 'gemma-4-31b-it', name: 'Gemma 4 (31B-IT) — Largest Reasoning Model' },
  { id: 'custom', name: 'Custom Model ID...' }
];

export default function ApiKeyModal({
  isOpen,
  onClose,
  health,
  aiSettings,
  onSaveSettings
}) {
  const [useServerKey, setUseServerKey] = useState(aiSettings.useServerKey);
  const [customKey, setCustomKey] = useState(aiSettings.customKey || '');
  const [selectedModel, setSelectedModel] = useState(aiSettings.model || 'gemini-3.5-flash-lite');
  const [customModelId, setCustomModelId] = useState(
    !AVAILABLE_MODELS.some(m => m.id === aiSettings.model && m.id !== 'custom')
      ? aiSettings.model
      : ''
  );
  const [showKey, setShowKey] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState(null); // { valid: boolean, message?: string, error?: string, durationMs?: number }
  const [validationError, setValidationError] = useState(null);
  const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent || '');

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activeModel = selectedModel === 'custom' ? (customModelId.trim() || 'gemini-3.5-flash-lite') : selectedModel;

  const handleTestConnection = async () => {
    setVerifying(true);
    setVerifyResult(null);
    setValidationError(null);

    const keyToTest = useServerKey ? null : customKey;
    if (!useServerKey && (!keyToTest || keyToTest.trim() === '')) {
      setVerifyResult({ valid: false, error: 'Please enter a custom API key before testing.' });
      setVerifying(false);
      return;
    }

    const startTime = performance.now();
    try {
      const res = await verifyApiKeyApi({
        apiKey: keyToTest || 'use-server',
        model: activeModel
      });
      const durationMs = Math.round(performance.now() - startTime);
      setVerifyResult({ ...res, durationMs });
    } catch (err) {
      setVerifyResult({ valid: false, error: err.message });
    } finally {
      setVerifying(false);
    }
  };

  const handleSave = () => {
    if (!useServerKey) {
      const trimmed = customKey.trim();
      if (!trimmed) {
        setValidationError('Please enter a Gemini API key or switch to Default Server Key.');
        return;
      }
      if (trimmed.length < 20) {
        setValidationError('API key appears too short. Standard Google AI Studio keys begin with AIzaSy.');
        return;
      }
    }

    onSaveSettings({
      useServerKey,
      customKey: customKey.trim(),
      model: activeModel
    });
    onClose();
  };

  const handleClearKey = () => {
    setCustomKey('');
    setVerifyResult(null);
    setValidationError(null);
  };

  const handleFormKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSave();
    }
  };

  return (
    <div onClick={onClose} className="modal-backdrop modal-backdrop-high">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="apiKeyModalTitle"
        aria-describedby="apiKeyModalDescription"
        onClick={(e) => e.stopPropagation()}
        className="modal-dialog modal-dialog-narrow"
      >
        {/* Header */}
        <div className="modal-header modal-header-accent">
          <div className="modal-header-lead">
            <div className="modal-icon-box modal-icon-box-accent">
              <Key size={18} className="inline-icon-ember" aria-hidden="true" />
            </div>
            <div>
              <h3 id="apiKeyModalTitle" className="modal-title">AI settings</h3>
              <p id="apiKeyModalDescription" className="modal-subtitle">
                Switch between server defaults and your own Google AI Studio credentials
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close API key settings dialog"
            className="modal-close-btn"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {/* Content Body */}
        <div className="modal-body">
          {/* Key Mode Selection (Server Key vs BYOK) */}
          <div className="form-group form-group-flush">
            <label className="form-label form-label-strong">API Key Source</label>
            <div className="key-mode-list">
              {/* Option 1: Default Server Key */}
              <label className={`key-mode-option ${useServerKey ? 'key-mode-option-active' : ''}`}>
                <input
                  type="radio"
                  name="keyMode"
                  checked={useServerKey}
                  onChange={() => {
                    setUseServerKey(true);
                    setVerifyResult(null);
                    setValidationError(null);
                  }}
                  className="key-mode-radio"
                />
                <div className="key-mode-content">
                  <div className="key-mode-title">
                    <span>Server key</span>
                    <span className={`key-mode-badge ${health?.aiConfigured ? 'key-mode-badge-ok' : 'key-mode-badge-demo'}`}>
                      {health?.aiConfigured ? 'Configured on server' : 'Offline demo mode'}
                    </span>
                  </div>
                  <div className="key-mode-desc">
                    Uses the key configured for this workspace.
                  </div>
                </div>
              </label>

              {/* Option 2: Custom BYOK Key */}
              <label className={`key-mode-option ${!useServerKey ? 'key-mode-option-active' : ''}`}>
                <input
                  type="radio"
                  name="keyMode"
                  checked={!useServerKey}
                  onChange={() => {
                    setUseServerKey(false);
                    setVerifyResult(null);
                    setValidationError(null);
                  }}
                  className="key-mode-radio"
                />
                <div className="key-mode-content">
                  <div className="key-mode-title">Your own API key</div>
                  <div className="key-mode-desc">
                    Stored only in this browser session and never saved on the server.
                  </div>
                </div>
              </label>
            </div>
          </div>

          {/* Custom API Key Input (if custom key selected) */}
          {!useServerKey && (
            <div className="form-group form-group-flush byok-panel">
              <div className="byok-head">
                <div className="byok-head-left">
                  <label className="form-label form-label-flush">Enter Gemini API Key</label>
                  {customKey && (
                    <button
                      type="button"
                      onClick={handleClearKey}
                      className="btn btn-secondary btn-sm byok-clear-btn"
                      title="Clear stored custom key"
                    >
                      <Trash2 size={11} aria-hidden="true" />
                      <span>Clear</span>
                    </button>
                  )}
                </div>
                <a
                  href="https://aistudio.google.com/app/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="byok-get-key"
                >
                  <span>Get a free key</span>
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
              </div>
              <div className="byok-input-wrap">
                <input
                  type={showKey ? 'text' : 'password'}
                  className="form-input byok-input"
                  placeholder="AIzaSy..."
                  value={customKey}
                  onKeyDown={handleFormKeyDown}
                  onChange={(e) => {
                    setCustomKey(e.target.value);
                    setVerifyResult(null);
                    setValidationError(null);
                  }}
                  aria-label="Gemini API Key"
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  className="byok-toggle-btn"
                >
                  {showKey ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </div>
              <div className="byok-security-note">
                <ShieldCheck size={13} className="inline-icon-pass" aria-hidden="true" />
                <span>Memory-only session storage. Never stored on server disk or committed to Git.</span>
              </div>
            </div>
          )}

          {/* Validation Error Banner */}
          {validationError && (
            <div className="inline-alert" role="alert">
              <AlertCircle size={15} aria-hidden="true" />
              <span>{validationError}</span>
            </div>
          )}

          {/* Model Selection Dropdown */}
          <div className="form-group form-group-flush">
            <label className="form-label form-label-strong">Model</label>
            <select
              className="form-select"
              value={AVAILABLE_MODELS.some(m => m.id === selectedModel) ? selectedModel : 'custom'}
              onChange={(e) => {
                setSelectedModel(e.target.value);
                setVerifyResult(null);
              }}
              aria-label="Select AI model"
            >
              {AVAILABLE_MODELS.map(m => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>

            {selectedModel === 'custom' && (
              <input
                type="text"
                className="form-input custom-model-input"
                placeholder="e.g. gemma-4-26b-a4b-it, gemini-3.8-flash, gemini-2.5-flash"
                value={customModelId}
                onKeyDown={handleFormKeyDown}
                onChange={(e) => setCustomModelId(e.target.value)}
                aria-label="Custom Model Identifier"
              />
            )}
          </div>

          {/* Verification Result Feedback */}
          {verifyResult && (
            <div
              className={`inline-alert inline-alert-between ${verifyResult.valid ? 'inline-alert-pass' : ''}`}
              role="status"
            >
              <div className="inline-alert-content">
                {verifyResult.valid
                  ? <Check size={16} aria-hidden="true" />
                  : <AlertCircle size={16} aria-hidden="true" />}
                <span>{verifyResult.valid ? verifyResult.message : verifyResult.error}</span>
              </div>
              {verifyResult.valid && verifyResult.durationMs && (
                <span className="inline-alert-metric">
                  {verifyResult.durationMs}ms
                </span>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="modal-footer">
          <button
            type="button"
            onClick={handleTestConnection}
            disabled={verifying}
            className="btn btn-secondary btn-sm"
          >
            {verifying ? (
              <span>Testing key…</span>
            ) : (
              <>
                <Cpu size={14} className="inline-icon-ember" aria-hidden="true" />
                <span>Test Connection</span>
              </>
            )}
          </button>

          <div className="modal-footer-actions">
            <button type="button" onClick={onClose} className="btn btn-secondary btn-sm">
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="btn btn-primary btn-sm"
              title={`Save settings (${isMac ? '⌘+Enter' : 'Ctrl+Enter'})`}
            >
              <span>Save Settings</span>
              <kbd className="kbd-on-primary">{isMac ? '⌘↵' : 'Ctrl+Enter'}</kbd>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
