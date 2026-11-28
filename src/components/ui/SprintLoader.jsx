import React from 'react';

/** Minimal rotating ring loader with label underneath for loading states across Sprint. */
export default function SprintLoader({ label = 'Chargement', detail = null, compact = false, className = '' }) {
  return (
    <div
      className={`sprint-loader${compact ? ' is-compact' : ''}${className ? ' ' + className : ''}`}
      role="status"
      aria-live="polite"
    >
      <svg viewBox="0 0 32 32" className="sprint-loader-svg" aria-hidden="true">
        <circle className="sprint-loader-track" cx="16" cy="16" r="12" />
        <circle className="sprint-loader-arc" cx="16" cy="16" r="12" />
      </svg>
      {label && <span className="sprint-loader-label">{label}</span>}
      {detail && <span className="sprint-loader-detail">{detail}</span>}
    </div>
  );
}
