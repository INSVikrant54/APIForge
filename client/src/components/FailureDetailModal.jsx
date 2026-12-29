import React, { useEffect } from 'react';
import FailureInspectorBody from './FailureInspectorBody.jsx';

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
  runningTests = false,
  onNotify
}) {
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!test || !result) return null;

  const isError = result.status === 'ERROR';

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
        <FailureInspectorBody
          test={test}
          result={result}
          businessRules={businessRules}
          onClose={onClose}
          onExplainFailure={onExplainFailure}
          explaining={explaining}
          explanation={explanation}
          activeModel={activeModel}
          onRunSingle={onRunSingle}
          runningTests={runningTests}
          onNotify={onNotify}
          titleId="failure-dialog-title"
          descId="failure-dialog-desc"
          variant="modal"
        />
      </div>
    </div>
  );
}
