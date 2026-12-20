import React from 'react';
import SprintBotSvg from './SprintBotSvg';

/** Mascotte animée Sprint en mode working pour les états de chargement. */
export default function SprintLoader({ label = 'Chargement', detail = null, compact = false, className = '' }) {
  return (
    <div
      className={`sprint-loader${compact ? ' is-compact' : ''}${className ? ' ' + className : ''}`}
      role="status"
      aria-live="polite"
    >
      <SprintBotSvg
        state="working"
        color="sprint"
        interactive={false}
        size={compact ? 38 : 64}
      />
      {label && <span className="sprint-loader-label">{label}</span>}
      {detail && <span className="sprint-loader-detail">{detail}</span>}
    </div>
  );
}
