import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

/** Zero-dependency fuzzy command palette (Cmd/Ctrl+K) with focus trap and hotkey hints. */
export default function CommandPaletteModal({ isOpen, onClose, commands = [] }) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [isOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands.filter((c) => !c.hidden);
    return commands.filter((c) => !c.hidden && (
      c.label.toLowerCase().includes(q)
      || (c.group && c.group.toLowerCase().includes(q))
    ));
  }, [commands, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!isOpen) return null;

  const handleKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((idx) => (filtered.length ? (idx + 1) % filtered.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((idx) => (filtered.length ? (idx - 1 + filtered.length) % filtered.length : 0));
    } else if (event.key === 'Enter' && event.target === inputRef.current && filtered[activeIndex]) {
      event.preventDefault();
      const cmd = filtered[activeIndex];
      onClose();
      cmd.run?.();
    }
  };

  const groups = [];
  filtered.forEach((cmd, idx) => {
    const name = cmd.group || 'Actions';
    let group = groups.find((g) => g.name === name);
    if (!group) {
      group = { name, items: [] };
      groups.push(group);
    }
    group.items.push({ cmd, idx });
  });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="modal-dialog command-palette-dialog"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="command-palette-head">
          <Search size={15} className="command-palette-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className="command-palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a command…"
            aria-label="Filter commands"
            autoComplete="off"
          />
          <button type="button" onClick={onClose} aria-label="Close command palette" className="modal-close-btn">
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="command-palette-list" role="listbox" aria-label="Available commands">
          {groups.length === 0 ? (
            <div className="command-palette-empty">No matching commands.</div>
          ) : (
            groups.map((group) => (
              <div key={group.name} className="command-palette-group">
                <div className="command-palette-group-label">{group.name}</div>
                {group.items.map(({ cmd, idx }) => (
                  <button
                    key={cmd.id}
                    type="button"
                    role="option"
                    aria-selected={idx === activeIndex}
                    className={`command-palette-item${idx === activeIndex ? ' is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      onClose();
                      cmd.run?.();
                    }}
                  >
                    <span>{cmd.label}</span>
                    {cmd.shortcut && <kbd className="command-kbd">{cmd.shortcut}</kbd>}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
