import React from 'react';
import SprintBotSvg from './SprintBotSvg';

/** Marque Sprint vivante utilisée pour le bouton MCP et sa fenêtre de connexion. */
export default function McpMark({
  large = false,
  size = undefined,
  state = 'idle',
  color = 'sprint',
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
      <SprintBotSvg
        state={state}
        color={color}
        interactive={interactive}
        size={iconSize}
        ariaLabel="Statut MCP Sprint"
      />
    </span>
  );
}
