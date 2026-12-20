import React from 'react';
import { PageLogo } from '../layout/SprintNavIcon';
import SprintLoader from './SprintLoader';
import SprintBotSvg from './SprintBotSvg';

export default function EmptyState({
  icon: Icon,
  mark,
  mascot = false,
  mascotState = 'search',
  loading = false,
  loadingLabel = 'Chargement',
  title,
  description,
  command,
  children,
  className = '',
}) {
  const showMascot = !loading && (mascot || !mark);
  return (
    <div className={'empty-state-panel ' + className}>
      {loading ? (
        <SprintLoader label={loadingLabel} />
      ) : showMascot ? (
        <SprintBotSvg
          state={mascotState}
          color={mascotState === 'error' ? 'coral' : 'sprint'}
          size={64}
          ariaLabel="Mascotte Sprint"
        />
      ) : mark ? (
        <PageLogo name={mark} />
      ) : (
        Icon && <Icon size={24} aria-hidden="true" />
      )}
      {title && <h2>{title}</h2>}
      {description && <p>{description}</p>}
      {command && <code title={command}>{command}</code>}
      {children}
    </div>
  );
}
