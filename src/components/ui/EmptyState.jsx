import React from 'react';
import { PageLogo } from '../layout/SprintNavIcon';
import SprintLoader from './SprintLoader';

export default function EmptyState({
  icon: Icon,
  mark,
  loading = false,
  loadingLabel = 'Chargement',
  title,
  description,
  command,
  children,
  className = '',
}) {
  return (
    <div className={'empty-state-panel ' + className}>
      {loading ? (
        <SprintLoader label={loadingLabel} />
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
