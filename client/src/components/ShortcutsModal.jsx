import React, { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';

const SHORTCUT_ROWS = [
  ['Cmd/Ctrl + K', 'Open command palette'],
  ['Cmd/Ctrl + Enter', 'Generate test plan from ConfigPanel'],
  ['J / ArrowDown', 'Focus next test card'],
  ['K / ArrowUp', 'Focus previous test card'],
  ['Enter', 'Inspect focused test / toggle details'],
  ['C', 'Copy POSIX cURL for focused test'],
  ['R', 'Re-run focused single test'],
  ['X', 'Toggle selection checkbox on focused test'],
  ['F', 'Jump to next failing test'],
  ['?', 'Open this shortcuts legend'],
  ['Esc', 'Close inspector or active modal']
];

export default function ShortcutsModal({ isOpen, onClose }) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-modal-title"
        className="modal-dialog shortcuts-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-header-lead">
            <Keyboard size={18} className="inline-icon-ember" aria-hidden="true" />
            <h3 id="shortcuts-modal-title" className="modal-title">Keyboard shortcuts</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Close shortcuts dialog" className="modal-close-btn">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="modal-body">
          <dl className="shortcuts-list">
            {SHORTCUT_ROWS.map(([keys, desc]) => (
              <div key={keys} className="shortcuts-row">
                <dt><kbd className="command-kbd">{keys}</kbd></dt>
                <dd>{desc}</dd>
              </div>
            ))}
          </dl>
          <p className="shortcuts-note">Single-key triage shortcuts are disabled while typing inside inputs, textareas, selects, or editable fields, and when modifier keys are held.</p>
        </div>
      </div>
    </div>
  );
}
