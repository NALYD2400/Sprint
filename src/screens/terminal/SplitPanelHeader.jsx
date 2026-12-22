import React, { useRef } from 'react';
import {
  GripVertical,
  Play,
  Loader2,
  X,
  ChevronDown,
  ChevronUp,
  Square,
  RotateCw,
} from 'lucide-react';
import SprintNavIcon from '../../components/layout/SprintNavIcon';
import { isServerLive, serverStatusLabel, serverStatusTone } from '../../lib/logTabs';

export default function SplitPanelHeader({
  leafId,
  paneNumber,
  server,
  onStart,
  onStop,
  onRestart,
  onRestartTerminal,
  onDetach,
  onStartDrag,
  pending,
  showTools,
  onToggleTools,
  pickerOpen = false,
  onOpenPicker,
}) {
  const switcherRef = useRef(null);
  const isPty = server?.kind === 'pty';
  const live = isServerLive(server);
  const tone = serverStatusTone(server);

  return (
    <div
      className="terminal-panel-head"
      onPointerDown={(event) => onStartDrag?.({ kind: 'pane', leafId, server }, event)}
      title="Glisser cette barre pour déplacer la console"
    >
      <div className="terminal-pane-drag-zone">
        <GripVertical size={13} className="terminal-pane-grip" aria-hidden="true" />
        <span className="terminal-pane-badge" aria-hidden="true">
          {paneNumber}
        </span>
        <span
          className="terminal-pane-title"
          title={
            server
              ? `${server.projectName ? `${server.projectName} / ` : ''}${server.name}${server.port > 0 ? ` :${server.port}` : ''}`
              : undefined
          }
        >
          {server ? (
            <>
              <span className="terminal-pane-project">{server.projectName}</span>
              <span className="terminal-pane-sep" aria-hidden="true">
                /
              </span>
              <strong>{server.name}</strong>
              {server.port > 0 && <span className="terminal-pane-port">:{server.port}</span>}
            </>
          ) : (
            <span>Choisir un serveur</span>
          )}
        </span>
        {server && (
          <span className="terminal-pane-status" title={serverStatusLabel(server, pending)}>
            <span className={`server-dot is-${tone}${tone === 'running' ? ' running' : ''}`} />
          </span>
        )}
      </div>
      <button
        ref={switcherRef}
        id={`console-server-${paneNumber}`}
        type="button"
        className="terminal-pane-switcher"
        aria-label={`Console ${paneNumber}`}
        aria-haspopup="menu"
        aria-expanded={pickerOpen}
        title="Changer de serveur dans ce panneau"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onOpenPicker?.(leafId, paneNumber, server?.id || null, switcherRef.current);
        }}
      >
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      {server && !isPty && live && (
        <button
          type="button"
          className="quiet-button terminal-pane-action is-restart"
          disabled={pending}
          onClick={() => onRestart?.(server)}
          aria-label={`Redémarrer ${server.name} · Console ${paneNumber}`}
          title="Redémarrer le serveur"
        >
          <RotateCw size={12} />
          <span>Redémarrer</span>
        </button>
      )}
      {server && !isPty && (
        <button
          type="button"
          className={`quiet-button terminal-pane-action ${live ? 'is-stop' : 'is-start'}`}
          disabled={pending}
          onClick={() => (live ? onStop(server) : onStart(server))}
          aria-label={`${live ? 'Arrêter' : 'Lancer'} ${server.name} · Console ${paneNumber}`}
          title={live ? 'Arrêter le serveur' : 'Lancer le serveur'}
        >
          {pending ? (
            <Loader2 size={13} className="animate-spin" />
          ) : live ? (
            <Square size={12} />
          ) : (
            <Play size={12} />
          )}
          <span>{pending ? '…' : live ? 'Arrêter' : 'Lancer'}</span>
        </button>
      )}
      {isPty && (
        <button
          type="button"
          className="quiet-button terminal-pane-action"
          onClick={() => onRestartTerminal?.(server.id)}
          aria-label={`Relancer ${server.name} · Console ${paneNumber}`}
          title="Relancer ce terminal"
        >
          <RotateCw size={12} />
          <span>Relancer</span>
        </button>
      )}
      <button
        type="button"
        className="icon-button terminal-pane-controls-toggle"
        aria-expanded={showTools}
        aria-controls={`terminal-controls-${paneNumber}`}
        aria-label={`${showTools ? 'Replier' : 'Afficher'} les commandes · Console ${paneNumber}`}
        title={showTools ? 'Replier les commandes' : 'Afficher les commandes'}
        onClick={onToggleTools}
      >
        <SprintNavIcon name="previewControls" active />
        {showTools ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
      </button>
      <button
        type="button"
        className="icon-button terminal-pane-close"
        onClick={() => onDetach?.(leafId)}
        aria-label={`Fermer la console ${paneNumber}`}
        title="Défusionner cette console"
      >
        <X size={13} />
      </button>
    </div>
  );
}
