import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';

/** Format a millisecond duration as e.g. `8.4s` or `1m 5.2s`. */
export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '0.0s';
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds - minutes * 60;
  return `${minutes}m ${seconds.toFixed(1)}s`;
}

function generationStageLabel(progress) {
  switch (progress.stage) {
    case 'chunk_start':
      return progress.totalChunks
        ? `Generating chunk ${progress.chunkIndex} of ${progress.totalChunks}…`
        : 'Generating test plan…';
    case 'chunk_done':
      return 'Chunk complete — collecting tests…';
    case 'dedupe':
      return 'Removing duplicate tests…';
    case 'complete':
      return 'Generation complete';
    default:
      return 'Generating test plan…';
  }
}

/**
 * Live progress banner for streamed generation and execution.
 *
 * Generation is inherently unpredictable, so it shows stage/chunk/count/elapsed
 * and deliberately no ETA. Execution shows the active test, a progress bar,
 * pass/fail/error counters, elapsed time, and an ETA that stays `--` until the
 * first test completes (the server only estimates after that point).
 */
export default function LiveProgressBanner({ progress, onCancel, onDismiss }) {
  const [now, setNow] = useState(() => Date.now());

  const isComplete = progress?.stage === 'complete';
  useEffect(() => {
    if (!progress || isComplete) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [progress, isComplete]);

  if (!progress) return null;

  const startedAt = Number.isFinite(progress.startedAt) ? progress.startedAt : now;
  const endedAt = Number.isFinite(progress.completedAt) ? progress.completedAt : now;
  const elapsed = formatDuration(Math.max(0, endedAt - startedAt));

  const liveAnnouncement = progress.mode === 'generation'
    ? (isComplete ? `Generation complete: ${progress.totalSoFar || 0} tests.` : generationStageLabel(progress))
    : `Running tests: ${Math.min(100, Number.isFinite(progress.total) && progress.total > 0 ? Math.round(((progress.completed || 0) / progress.total) * 100) : 0)} percent complete.`;

  if (progress.mode === 'generation') {
    const chunkLabel = progress.totalChunks
      ? `Chunk ${progress.chunkIndex || '—'}/${progress.totalChunks}`
      : 'Chunk —';
    const testCount = Number.isFinite(progress.totalSoFar) ? progress.totalSoFar : 0;
    const deduped = Number.isFinite(progress.deduplicatedCount)
      ? ` · ${progress.deduplicatedCount} duplicates removed`
      : '';
    return (
      <div className="live-progress-banner" data-mode="generation">
        <span className="visually-hidden" role="status" aria-live="polite">{liveAnnouncement}</span>
        <div className="live-progress-main">
          {!isComplete && <Loader2 size={16} className="spin-icon live-progress-icon" aria-hidden="true" />}
          <div className="live-progress-text">
            <span className="live-progress-title">{generationStageLabel(progress)}</span>
            <span className="live-progress-detail tabular-nums">
              {chunkLabel} · {testCount} tests · elapsed {elapsed}{deduped}
            </span>
            {!isComplete && (
              <div className="live-progress-track live-progress-track-indeterminate" aria-hidden="true">
                <div className="live-progress-bar live-progress-bar-indeterminate" />
              </div>
            )}
          </div>
        </div>
        {isComplete ? (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onDismiss || onCancel}
            aria-label="Dismiss progress"
          >
            Dismiss
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onCancel}
            disabled={typeof onCancel !== 'function'}
          >
            <X size={13} aria-hidden="true" />
            <span>Cancel</span>
          </button>
        )}
      </div>
    );
  }

  const total = Number.isFinite(progress.total) && progress.total > 0 ? progress.total : 0;
  const completed = Number.isFinite(progress.completed) ? progress.completed : 0;
  const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  const eta = Number.isFinite(progress.etaMs) ? formatDuration(progress.etaMs) : '--';

  return (
    <div className="live-progress-banner" data-mode="execution">
      <div className="live-progress-main">
        <Loader2 size={16} className="spin-icon live-progress-icon" aria-hidden="true" />
        <div className="live-progress-text">
          <span className="live-progress-title">
            {progress.currentTestName ? `Running: ${progress.currentTestName}` : 'Running tests…'}
          </span>
          <span className="live-progress-detail">
            {completed}/{total} completed · {progress.passed || 0} passed · {progress.failed || 0} failed ·{' '}
            {progress.errors || 0} errors · elapsed {elapsed} · ETA {eta}
          </span>
          <div
            className="live-progress-track"
            role="progressbar"
            aria-label="Test run progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div className="live-progress-bar" style={{ transform: `scaleX(${percent / 100})` }} />
          </div>
        </div>
      </div>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={onCancel}
        disabled={typeof onCancel !== 'function'}
      >
        <X size={13} aria-hidden="true" />
        <span>Cancel</span>
      </button>
    </div>
  );
}
