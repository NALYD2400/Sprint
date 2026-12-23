import React from 'react';
import SprintMascot from './SprintMascot';

/** Marque Sprint vivante utilisée pour le bouton MCP et sa fenêtre de connexion. */
export default function McpMark({
  large = false,
  size = undefined,
  state = 'idle',
  interactive = false,
}) {
  const iconSize = size ?? (large ? 44 : 22);
  return (
    <span
      className={large ? 'mcp-mark mcp-mark-lg' : 'mcp-mark'}
      style={{
        width: `${iconSize + 4}px`,
        height: `${iconSize}px`,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <SprintMascot
        state={state}
        interactive={interactive}
        size={iconSize}
        ariaLabel="Statut MCP Sprint"
      />
    </span>
  );
}
