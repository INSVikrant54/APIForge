import React, { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';

const TOAST_DURATION_MS = 4500;

/**
 * Accessible toast confirmation: >= 4.5s auto-dismiss, paused on hover or focus,
 * with aria-live="polite" and an explicit Dismiss button (WCAG 2.2.1).
 */
export default function Toast({ message, onDismiss }) {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(TOAST_DURATION_MS);
  const startedAtRef = useRef(0);

  useEffect(() => {
    if (!message) return undefined;
    remainingRef.current = TOAST_DURATION_MS;
    setPaused(false);
    return undefined;
  }, [message]);

  useEffect(() => {
    if (!message || paused) return undefined;
    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      onDismiss?.();
    }, Math.max(0, remainingRef.current));
    return () => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - startedAtRef.current;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    };
  }, [message, paused, onDismiss]);

  if (!message) return null;

  return (
    <div
      className="app-toast"
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <Check size={14} className="inline-icon-pass" aria-hidden="true" />
      <span className="app-toast-text">{message}</span>
      <button
        type="button"
        className="app-toast-dismiss"
        onClick={onDismiss}
        aria-label="Dismiss notification"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
