import { readStoredSetting } from '../../lib/settingsStorage';
import React, { useState, useEffect, useMemo, useRef, useLayoutEffect } from 'react';
import { useServerLogs } from '../../hooks/useServerLogs';
import {
  Trash2,
  Copy,
  Check,
  Download,
  Search,
  ArrowDown,
  GripVertical,
  Play,
  Plus,
  ArrowRight,
  Loader2,
  Ungroup,
  X,
  ChevronDown,
  ChevronUp,
  Square,
  Terminal,
  RotateCw,
  FolderOpen,
} from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import SprintNavIcon, { PageLogo } from '../../components/layout/SprintNavIcon';
import EmptyState from '../../components/ui/EmptyState';
import SprintLoader from '../../components/ui/SprintLoader';
import FloatingMenu from '../../components/ui/FloatingMenu';
import WindowsTerminalPane from '../../components/terminal/WindowsTerminalPane';
import { isTauriEnv } from '../../lib/tauri';
import useServerOperations from '../../hooks/useServerOperations';
import { performServerAction } from '../../lib/serverActions';
import { triggerToast } from '../../lib/toastBus';
import LogContent from '../../components/ui/LogContent';
import ProjectAvatar from '../../components/ui/ProjectAvatar';
import ServerPickerMenu from '../../components/ui/ServerPickerMenu';
import {
  isServerLive,
  prioritizeQuickPickServers,
  serverStatusLabel,
  serverStatusTone,
} from '../../lib/logTabs';
import { collectLeaves, describeDropTarget } from '../../lib/logLayout';

// Nombre max de lignes rendues dans le DOM (fenêtre glissante)
const MAX_RENDERED_LINES = 500;

const LogLine = React.memo(function LogLine({ entry, lineNumber, showRaw, active }) {
  const { isError, isSuccess, isInfo } = entry;
  return (
    <div
      data-log-id={entry.id}
      className={`log-line ${active ? 'log-line-selected' : ''} flex items-start px-2 py-0.5 rounded leading-relaxed ${
        isError
          ? 'is-error bg-red-500/10 text-red-300'
          : isSuccess
            ? 'is-success bg-emerald-500/10 text-emerald-300'
            : isInfo
              ? 'is-info theme-accent-text'
              : 'text-zinc-300 hover:bg-white/[0.02]'
      }`}
    >
      <span className="text-zinc-500 select-none mr-2.5 text-[12px] min-w-[2.2rem] text-right tabular-nums">
        {lineNumber}
      </span>
      <span className={`log-line-level${isError || isSuccess || isInfo ? ' has-badge' : ''}`}>
        {isError ? 'Erreur' : isSuccess ? 'Succès' : isInfo ? 'Info' : ''}
      </span>
      <span className="flex-1">
        <LogContent text={entry.raw} interpretAnsi={!showRaw} />
      </span>
    </div>
  );
});

function SplitPanelHeader({
  leafId,
  paneNumber,
  server,
  onStart,
  onStop,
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
        <span className="terminal-pane-title">
          {server ? (
            <>
              <span className="terminal-pane-project">{server.projectName}</span>
              <span className="terminal-pane-sep" aria-hidden="true">/</span>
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

// Single Terminal Panel Component
function TerminalPanel({
  leafId,
  paneNumber = 1,
  server,
  isMultiPane = false,
  isFocused = true,
  onFocusLeaf,
  onStart,
  onStop,
  onTerminalStatusChange,
  onRestartTerminal,
  onDetach,
  onStartDrag,
  pending,
  showTools,
  onRequestShowTools,
  pickerOpen = false,
  onOpenPicker,
}) {
  const isPty = server?.kind === 'pty';
  const titlePrefix = `Console ${paneNumber}`;
  const { logs, clearLogs } = useServerLogs(isPty ? null : server?.id);
  const [filter, setFilter] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [expandedHistory, setExpandedHistory] = useState(false);
  const [level, setLevel] = useState('all');
  const [copied, setCopied] = useState(false);
  const [frozenLogs, setFrozenLogs] = useState(null);
  const [activeErrorId, setActiveErrorId] = useState(null);
  const [paneShowTools, setPaneShowTools] = useState(true);
  const pausedAt = useRef(0);
  const copyTimer = useRef(null);
  const scrollRef = useRef(null);
  const toolsRef = useRef(null);
  const searchInputRef = useRef(null);
  const [toolsHeight, setToolsHeight] = useState(0);
  const effectiveShowTools = isMultiPane ? paneShowTools : showTools;

  useLayoutEffect(() => {
    if (effectiveShowTools && toolsRef.current) {
      const height = toolsRef.current.scrollHeight;
      if (height > 0) setToolsHeight(height);
    }
  }, [effectiveShowTools, filter, level]);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
      if (height > 0) setToolsHeight(height);
    });
    if (toolsRef.current) observer.observe(toolsRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isFocused) return undefined;
    const onKeyDown = (event) => {
      if (event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        if (!effectiveShowTools) {
          if (isMultiPane) setPaneShowTools(true);
          else onRequestShowTools?.();
        }
        requestAnimationFrame(() => searchInputRef.current?.focus());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFocused, effectiveShowTools, isMultiPane, onRequestShowTools]);

  // Réglage utilisateur : nettoyage ANSI des logs
  const showRawAnsi = readStoredSetting('clean_ansi_logs') === 'false';

  const displayLogs = frozenLogs || logs;
  const newLines = frozenLogs ? logs.filter((entry) => entry.id > pausedAt.current).length : 0;
  const errorLogs = useMemo(() => displayLogs.filter((entry) => entry.isError), [displayLogs]);
  const pause = () => {
    if (!frozenLogs) {
      setFrozenLogs(logs);
      pausedAt.current = logs.at(-1)?.id || 0;
    }
    setAutoScroll(false);
  };
  const resume = () => {
    setFrozenLogs(null);
    setExpandedHistory(false);
    setActiveErrorId(null);
    setAutoScroll(true);
  };
  const filteredLogs = useMemo(() => {
    const q = filter.toLowerCase();
    return displayLogs.filter(
      (entry) =>
        entry.clean.toLowerCase().includes(q) &&
        (level === 'all' ||
          (level === 'errors' && entry.isError) ||
          (level === 'success' && entry.isSuccess) ||
          (level === 'info' && entry.isInfo)),
    );
  }, [displayLogs, filter, level]);
  const hasFilteredError = useMemo(
    () => filteredLogs.some((entry) => entry.isError),
    [filteredLogs],
  );
  useEffect(() => {
    setExpandedHistory(false);
    setFilter('');
    setLevel('all');
    setAutoScroll(true);
    setFrozenLogs(null);
    setActiveErrorId(null);
  }, [server?.id]);
  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const hiddenByWindow = expandedHistory
    ? 0
    : Math.max(0, filteredLogs.length - MAX_RENDERED_LINES);
  const visibleLogs = expandedHistory ? filteredLogs : filteredLogs.slice(-MAX_RENDERED_LINES);
  const nextError = () => {
    const errors = filteredLogs.filter((entry) => entry.isError);
    if (!errors.length) return;
    const index = errors.findIndex((entry) => entry.id === activeErrorId);
    pause();
    setExpandedHistory(true);
    setActiveErrorId(errors[(index + 1) % errors.length].id);
  };
  useEffect(() => {
    if (activeErrorId)
      scrollRef.current?.querySelector(`[data-log-id="${activeErrorId}"]`)?.scrollIntoView({ block: 'center' });
  }, [activeErrorId, expandedHistory]);

  useEffect(() => {
    const screen = scrollRef.current;
    if (!screen || !autoScroll) return undefined;
    const follow = () => {
      screen.scrollTop = screen.scrollHeight;
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(screen);
    return () => observer.disconnect();
  }, [autoScroll, server?.id]);

  useEffect(() => {
    const screen = scrollRef.current;
    if (screen && autoScroll) screen.scrollTop = screen.scrollHeight;
  }, [displayLogs, filter, level, expandedHistory, autoScroll]);

  const handleCopyLogs = async () => {
    try {
      await navigator.clipboard.writeText(filteredLogs.map((entry) => entry.clean).join('\n'));
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      triggerToast({
        title: 'Copie impossible',
        message: String(error),
        type: 'error',
      });
    }
  };
  const exportLogs = () => {
    const url = URL.createObjectURL(
      new Blob([filteredLogs.map((entry) => entry.clean).join('\n')], {
        type: 'text/plain;charset=utf-8',
      }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(server?.name || 'sprint').replace(/[^a-z0-9_-]/gi, '_')}-logs.txt`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const live = isServerLive(server);
  const tone = serverStatusTone(server);

  return (
    <div
      data-server-id={server?.id || ''}
      className={`terminal-panel${isMultiPane && isFocused ? ' is-focused' : ''}${isPty ? ' is-pty' : ''}`}
      onPointerDown={() => isMultiPane && onFocusLeaf?.(leafId)}
    >
      {isMultiPane && (
        <SplitPanelHeader
          leafId={leafId}
          paneNumber={paneNumber}
          server={server}
          onStart={onStart}
          onStop={onStop}
          onRestartTerminal={onRestartTerminal}
          onDetach={onDetach}
          onStartDrag={onStartDrag}
          pending={pending}
          showTools={paneShowTools}
          onToggleTools={() => setPaneShowTools((shown) => !shown)}
          pickerOpen={pickerOpen}
          onOpenPicker={onOpenPicker}
        />
      )}

      {isPty ? (
        <WindowsTerminalPane
          session={server}
          isFocused={isFocused}
          showTools={effectiveShowTools}
          onStatusChange={onTerminalStatusChange}
          onRestart={onRestartTerminal}
        />
      ) : (
        <>
          <div
            id={`terminal-controls-${paneNumber}`}
            className="workspace-controls-drawer"
            aria-hidden={!effectiveShowTools}
            inert={!effectiveShowTools ? true : undefined}
            style={{ height: effectiveShowTools ? toolsHeight : 0 }}
          >
        <div className="terminal-controls-content" ref={toolsRef}>
          <div className="terminal-toolbar">
            <div className="terminal-actions">
              <div className="terminal-filters">
                <select
                  className="control-input"
                  aria-label={`Niveau des logs · ${titlePrefix}`}
                  value={level}
                  onChange={(event) => setLevel(event.target.value)}
                >
                  <option value="all">Tous</option>
                  <option value="errors">Erreurs ({errorLogs.length})</option>
                  <option value="success">Succès</option>
                  <option value="info">Infos</option>
                </select>
                <div className="terminal-search-box">
                  <Search className="terminal-search-icon" size={13} aria-hidden="true" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Rechercher… (Ctrl+F)"
                    aria-label={`Rechercher dans les logs · ${titlePrefix}`}
                    className="control-input log-filter"
                  />
                  {filter && (
                    <span className="terminal-search-count" aria-live="polite">
                      {filteredLogs.length}/{displayLogs.length}
                    </span>
                  )}
                  {filter && (
                    <button
                      type="button"
                      className="terminal-search-clear"
                      title="Effacer la recherche"
                      aria-label={`Effacer la recherche · ${titlePrefix}`}
                      onClick={() => setFilter('')}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                {(filter || level !== 'all') && (
                  <button
                    type="button"
                    className="icon-button"
                    title="Réinitialiser les filtres"
                    aria-label={`Réinitialiser les filtres · ${titlePrefix}`}
                    onClick={() => {
                      setFilter('');
                      setLevel('all');
                    }}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              <div className="terminal-tools">
                <button
                  type="button"
                  className="quiet-button log-next-error"
                  onClick={nextError}
                  disabled={!hasFilteredError}
                  title="Aller à l’erreur suivante dans les résultats"
                  aria-label={`Erreur suivante · ${titlePrefix}`}
                >
                  <ArrowDown size={13} />
                  <span>Erreur suivante</span>
                  {errorLogs.length > 0 && (
                    <span className="log-error-count">{errorLogs.length}</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={autoScroll ? pause : resume}
                  aria-pressed={autoScroll}
                  className={`icon-button ${
                    autoScroll ? 'theme-accent-active' : 'bg-white/[0.04] text-zinc-400'
                  }`}
                  title={autoScroll ? 'Mettre le défilement en pause pour lire' : 'Revenir aux dernières lignes'}
                  aria-label="Défilement automatique"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={handleCopyLogs}
                  className="icon-button"
                  title="Copier les logs"
                  aria-label="Copier les logs filtrés"
                  disabled={!filteredLogs.length}
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                </button>

                <button
                  type="button"
                  className="icon-button"
                  title="Exporter les logs"
                  aria-label="Exporter les logs filtrés"
                  disabled={!filteredLogs.length}
                  onClick={exportLogs}
                >
                  <Download size={14} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    clearLogs();
                    resume();
                  }}
                  className="icon-button hover:text-rose-400"
                  title="Effacer les logs de cette session"
                  aria-label="Effacer les logs"
                  disabled={!logs.length}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Terminal Log Screen */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          if (!atBottom && autoScroll) pause();
        }}
        className="terminal-log-screen flex-1 font-mono text-xs overflow-y-auto space-y-0.5 select-text"
      >
        {!server ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-zinc-500 italic select-none">
            <span className="text-xs not-italic text-zinc-400">
              Aucun autre serveur disponible pour la vue divisée.
            </span>
          </div>
        ) : filteredLogs.length === 0 ? (
          filter || level !== 'all' ? (
            <EmptyState
              icon={Search}
              title="Aucun résultat"
              description="Essayez un autre texte ou affichez tous les niveaux."
            >
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setFilter('');
                  setLevel('all');
                }}
              >
                Réinitialiser les filtres
              </button>
            </EmptyState>
          ) : live || pending ? (
            <div className="empty-state-panel">
              <SprintLoader label="Chargement" />
            </div>
          ) : (
            <EmptyState
              mark="terminal"
              title="Ce serveur est arrêté"
              description="Lancez-le pour voir ses logs dans cette console."
              command={server.command}
            >
              <button
                type="button"
                className="btn"
                disabled={pending}
                onClick={() => onStart(server)}
                aria-label={`Lancer le serveur · ${titlePrefix}`}
              >
                <Play size={14} />
                Lancer le serveur
              </button>
            </EmptyState>
          )
        ) : (
          <>
            {hiddenByWindow > 0 && (
              <button
                type="button"
                onClick={() => {
                  pause();
                  setExpandedHistory(true);
                }}
                className="log-history-button"
              >
                ▲ {hiddenByWindow} lignes plus anciennes masquées · cliquer pour tout afficher
              </button>
            )}
            {visibleLogs.map((entry, i) => (
              <LogLine
                key={entry.id}
                entry={entry}
                lineNumber={hiddenByWindow + i + 1}
                showRaw={showRawAnsi}
                active={entry.id === activeErrorId}
              />
            ))}
          </>
        )}
      </div>

      <div className="terminal-footer">
        <span className="terminal-footer-meta">
          <span>
            {filteredLogs.length} lignes
            {filteredLogs.length !== displayLogs.length ? ` sur ${displayLogs.length}` : ''}
          </span>
          {errorLogs.length > 0 && level !== 'errors' && (
            <button
              type="button"
              className="terminal-footer-errors"
              onClick={() => setLevel('errors')}
              title="Filtrer uniquement les erreurs"
            >
              {errorLogs.length} {errorLogs.length === 1 ? 'erreur' : 'erreurs'}
            </button>
          )}
        </span>
        {autoScroll ? (
          <span className="console-status">
            <span className={`server-dot is-${tone}${tone === 'running' ? ' running' : ''}`} />
            {server?.state === 'running'
              ? 'En direct'
              : server?.state === 'starting'
                ? 'Démarrage…'
                : server
                  ? 'Serveur arrêté'
                  : 'Aucun serveur'}
          </span>
        ) : (
          <button type="button" className="log-resume" onClick={resume}>
            <ArrowDown size={12} />{' '}
            {server?.state === 'running' ? 'Revenir au direct' : 'Dernières lignes'}
            {newLines > 0
              ? ` · ${newLines} ${newLines === 1 ? 'nouvelle ligne' : 'nouvelles lignes'}`
              : ' · Lecture en pause'}
          </button>
        )}
      </div>
        </>
      )}
    </div>
  );
}

function LogLayoutBranch({
  node,
  paneIndexByLeafId,
  allServers,
  isMultiPane,
  focusedLeafId,
  logDrag,
  showTools,
  getOperation,
  onFocusLeaf,
  onStartServer,
  onStopServer,
  onTerminalStatusChange,
  onRestartTerminal,
  onDetachPane,
  onStartLogDrag,
  onResizeSplit,
  onRequestShowTools,
  openPickerLeafId,
  onOpenPanePicker,
}) {
  const splitRef = useRef(null);

  if (!node) return null;

  if (node.type === 'leaf') {
    const server = allServers.find((item) => item.id === node.serverId) || null;
    const paneNumber = paneIndexByLeafId[node.id] || 1;
    const isDragSource =
      logDrag?.active &&
      logDrag.payload?.kind === 'pane' &&
      logDrag.payload.leafId === node.id;
    const isDropTarget =
      logDrag?.active &&
      logDrag.target?.kind === 'leaf' &&
      logDrag.target.leafId === node.id;
    const dropZone = isDropTarget ? logDrag.target.zone : null;
    const possibleZones = isDropTarget ? logDrag.target.possibleZones || [] : [];

    return (
      <div
        className={`terminal-leaf${isDragSource ? ' is-drag-source' : ''}`}
        data-log-drop-leaf={node.id}
      >
        <TerminalPanel
          leafId={node.id}
          paneNumber={paneNumber}
          server={server}
          isMultiPane={isMultiPane}
          isFocused={!isMultiPane || focusedLeafId === node.id}
          onFocusLeaf={onFocusLeaf}
          onStart={onStartServer}
          onStop={onStopServer}
          onTerminalStatusChange={onTerminalStatusChange}
          onRestartTerminal={onRestartTerminal}
          onDetach={onDetachPane}
          onStartDrag={onStartLogDrag}
          pending={!!getOperation(server?.id) || server?.state === 'starting'}
          showTools={showTools}
          onRequestShowTools={onRequestShowTools}
          pickerOpen={openPickerLeafId === node.id}
          onOpenPicker={onOpenPanePicker}
        />
        {dropZone && possibleZones.length > 1 && (
          <div className="terminal-drop-slots" aria-hidden="true">
            {possibleZones.map((zoneName) => (
              <span
                key={zoneName}
                className={`terminal-drop-slot is-${zoneName}${
                  zoneName === dropZone ? ' is-active' : ''
                }`}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  const startResize = (event) => {
    if (event.button !== 0 || !splitRef.current) return;
    event.preventDefault();
    const container = splitRef.current;
    const isHorizontal = node.direction === 'horizontal';

    const onPointerMove = (moveEvent) => {
      const rect = container.getBoundingClientRect();
      const total = isHorizontal ? rect.width : rect.height;
      if (total <= 0) return;
      const offset = isHorizontal
        ? moveEvent.clientX - rect.left
        : moveEvent.clientY - rect.top;
      onResizeSplit?.(node.id, offset / total);
    };

    const stopResize = () => {
      document.body.classList.remove('is-resizing-terminal');
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopResize);
      window.removeEventListener('pointercancel', stopResize);
    };

    document.body.classList.add('is-resizing-terminal');
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopResize);
    window.addEventListener('pointercancel', stopResize);
  };

  const branchProps = {
    paneIndexByLeafId,
    allServers,
    isMultiPane,
    focusedLeafId,
    logDrag,
    showTools,
    getOperation,
    onFocusLeaf,
    onStartServer,
    onStopServer,
    onTerminalStatusChange,
    onRestartTerminal,
    onDetachPane,
    onStartLogDrag,
    onResizeSplit,
    onRequestShowTools,
    openPickerLeafId,
    onOpenPanePicker,
  };

  return (
    <div ref={splitRef} className={`terminal-split is-${node.direction}`}>
      <div className="terminal-split-pane" style={{ flex: `${node.ratio} 1 0%` }}>
        <LogLayoutBranch node={node.first} {...branchProps} />
      </div>
      <div
        role="separator"
        aria-orientation={node.direction === 'horizontal' ? 'vertical' : 'horizontal'}
        className={`terminal-split-divider is-${node.direction}`}
        onPointerDown={startResize}
        title="Glisser pour redimensionner"
      />
      <div className="terminal-split-pane" style={{ flex: `${1 - node.ratio} 1 0%` }}>
        <LogLayoutBranch node={node.second} {...branchProps} />
      </div>
    </div>
  );
}

function ShellLaunchMenu({
  open,
  point,
  anchorRef,
  onClose,
  availableShells = [],
  projects = [],
  projectIcons = {},
  onLaunchShell,
}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const dismiss = (event) => {
      if (event.type === 'keydown') {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onCloseRef.current?.();
        }
        return;
      }
      if (
        event.target.closest?.('[data-dropdown-container]') ||
        anchorRef?.current?.contains(event.target)
      ) {
        return;
      }
      onCloseRef.current?.();
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', dismiss, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', dismiss, true);
    };
  }, [open, anchorRef]);

  if (!open) return null;

  const browseFolder = async () => {
    onClose();
    if (!isTauriEnv()) {
      onLaunchShell?.({});
      return;
    }
    try {
      const { open: openDialog } = await import('@tauri-apps/plugin-dialog');
      const selected = await openDialog({ directory: true, title: 'Choisir un dossier pour le terminal' });
      if (typeof selected === 'string' && selected) {
        onLaunchShell?.({ cwd: selected });
      }
    } catch {
      onLaunchShell?.({});
    }
  };

  const defaultShellId = availableShells[0]?.id || 'powershell';

  return (
    <FloatingMenu point={point} width={290} className="terminal-shell-menu">
      <div className="terminal-shell-menu-group">
        <span className="terminal-shell-menu-label">Terminal Windows</span>
        {availableShells.map((shell) => (
          <button
            key={shell.id}
            type="button"
            role="menuitem"
            className="terminal-shell-menu-item"
            onClick={() => {
              onLaunchShell?.({ shellId: shell.id });
              onClose();
            }}
          >
            <Terminal size={14} aria-hidden="true" />
            <span>{shell.label}</span>
            <small>{shell.id}</small>
          </button>
        ))}
        <button
          type="button"
          role="menuitem"
          className="terminal-shell-menu-item"
          onClick={browseFolder}
        >
          <FolderOpen size={14} aria-hidden="true" />
          <span>Choisir un dossier…</span>
        </button>
      </div>

      {projects.length > 0 && (
        <div className="terminal-shell-menu-group">
          <span className="terminal-shell-menu-label">Ouvrir dans un projet</span>
          {projects.slice(0, 8).map((project) => (
            <button
              key={project.id}
              type="button"
              role="menuitem"
              className="terminal-shell-menu-item"
              onClick={() => {
                onLaunchShell?.({ shellId: defaultShellId, project, cwd: project.root });
                onClose();
              }}
            >
              <ProjectAvatar project={project} image={projectIcons[project.id]} small />
              <span className="truncate">{project.name}</span>
            </button>
          ))}
        </div>
      )}
    </FloatingMenu>
  );
}

export default function TerminalView({
  projects = [],
  projectIcons = {},
  allServers = [],
  availableShells = [],
  openLogIds = [],
  activeLogId = null,
  logLayout = null,
  focusedLeafId = null,
  paneNumbersByServerId = {},
  logDrag = null,
  onStartLogDrag,
  onFocusLeaf,
  onOpenLogTab,
  onOpenWindowsTerminal,
  onTerminalStatusChange,
  onRestartTerminal,
  onDetachPane,
  onUnmergePanes,
  onResizeSplit,
  sidebarCollapsed = false,
  onSelectTab,
}) {
  const [showTools, setShowTools] = useState(true);
  const [showPicker, setShowPicker] = useState(false);
  const [pickerPoint, setPickerPoint] = useState(null);
  const [panePicker, setPanePicker] = useState(null);
  const [shellMenuPoint, setShellMenuPoint] = useState(null);
  const pickerAnchorRef = useRef(null);
  const panePickerAnchorRef = useRef(null);
  const shellMenuAnchorRef = useRef(null);
  const headerShellRef = useRef(null);
  const headerAddRef = useRef(null);
  const emptyAddRef = useRef(null);
  const getOperation = useServerOperations();

  const openPickerFrom = (ref) => {
    setPanePicker(null);
    setShellMenuPoint(null);
    pickerAnchorRef.current = ref.current;
    setShowPicker((shown) => {
      const next = !shown;
      if (next && ref.current) {
        const rect = ref.current.getBoundingClientRect();
        setPickerPoint({ x: rect.left, y: rect.bottom + 8 });
      }
      return next;
    });
  };

  const openShellMenuFrom = (ref) => {
    setShowPicker(false);
    setPanePicker(null);
    shellMenuAnchorRef.current = ref.current;
    setShellMenuPoint((current) => {
      if (current) return null;
      const rect = ref.current?.getBoundingClientRect();
      return rect ? { x: Math.max(8, rect.right - 290), y: rect.bottom + 8 } : { x: 8, y: 8 };
    });
  };

  const openPanePicker = (leafId, paneNumber, serverId, buttonEl) => {
    setShowPicker(false);
    setShellMenuPoint(null);
    panePickerAnchorRef.current = buttonEl;
    setPanePicker((current) => {
      if (current?.leafId === leafId) return null;
      const rect = buttonEl?.getBoundingClientRect();
      return {
        leafId,
        paneNumber,
        serverId,
        point: rect ? { x: Math.max(8, rect.right - 340), y: rect.bottom + 6 } : null,
      };
    });
  };

  const leaves = useMemo(() => collectLeaves(logLayout), [logLayout]);
  const isMultiPane = leaves.length > 1;
  const paneIndexByLeafId = useMemo(() => {
    const map = {};
    leaves.forEach((leaf, index) => {
      map[leaf.id] = index + 1;
    });
    return map;
  }, [leaves]);
  const usedServerIds = useMemo(() => new Set(leaves.map((leaf) => leaf.serverId)), [leaves]);
  const activeLeaf = leaves.find((leaf) => leaf.id === focusedLeafId) || leaves[0] || null;
  const primaryServer =
    (activeLeaf && allServers.find((server) => server.id === activeLeaf.serverId)) || null;

  const handleStartServer = (server) =>
    performServerAction('start', { root: server.projectRoot }, server, { silent: true });
  const handleStopServer = (server) =>
    performServerAction('stop', { root: server.projectRoot }, server);

  if (!allServers.length) {
    return (
      <div className="page logs-page">
        <PageHeader
          title="Logs"
          icon={<SprintNavIcon name="terminal" active />}
          actions={
            onOpenWindowsTerminal && (
              <button
                ref={headerShellRef}
                type="button"
                className="quiet-button"
                aria-expanded={Boolean(shellMenuPoint)}
                onClick={() => openShellMenuFrom(headerShellRef)}
                title="Ouvrir un terminal Windows (PowerShell, CMD…)"
              >
                <Terminal size={14} />
                <span>Terminal Windows</span>
                <ChevronDown size={12} />
              </button>
            )
          }
        />
        <div className="empty-state flex-1 flex flex-col items-center justify-center gap-3">
          <PageLogo name="terminal" />
          <h2 className="text-sm font-medium">Vos consoles apparaîtront ici</h2>
          <p className="text-xs text-zinc-400">
            Lancez un terminal Windows interactif ou ajoutez un projet.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {onOpenWindowsTerminal && (
              <button
                type="button"
                className="btn"
                onClick={() => onOpenWindowsTerminal({})}
              >
                <Terminal size={14} /> Ouvrir un terminal Windows
              </button>
            )}
            <button type="button" className="quiet-button" onClick={() => onSelectTab?.('projects')}>
              Aller aux projets <ArrowRight size={14} />
            </button>
          </div>
        </div>
        <ShellLaunchMenu
          open={Boolean(shellMenuPoint)}
          point={shellMenuPoint}
          anchorRef={shellMenuAnchorRef}
          onClose={() => setShellMenuPoint(null)}
          availableShells={availableShells}
          projects={projects}
          projectIcons={projectIcons}
          onLaunchShell={onOpenWindowsTerminal}
        />
      </div>
    );
  }

  const primaryIsPty = primaryServer?.kind === 'pty';
  const primaryLive = isServerLive(primaryServer);
  const primaryPending = !!getOperation(primaryServer?.id) || primaryServer?.state === 'starting';
  const primaryTone = serverStatusTone(primaryServer);
  const quickPickServers = prioritizeQuickPickServers(
    allServers.filter((item) => item.kind !== 'pty'),
    4,
  );

  return (
    <div className="page logs-page">
      <header className="page-header logs-header">
        <div className="logs-header-lead">
          <div className="page-header-intro preview-title">
            <span className="page-header-icon" aria-hidden="true">
              <SprintNavIcon name="terminal" active />
            </span>
            <h1 className="page-title">Logs</h1>
          </div>

          {!isMultiPane && primaryServer && (
            <div className="logs-active-server" data-server-id={primaryServer.id}>
              <ProjectAvatar
                project={primaryServer.project}
                image={projectIcons[primaryServer.projectId]}
                small
              />
              <div className="logs-active-server-meta">
                <span
                  className="logs-active-server-name"
                  title={`${primaryServer.projectName} · ${primaryServer.name}`}
                >
                  <span className="logs-active-project">{primaryServer.projectName}</span>
                  <span className="logs-active-sep" aria-hidden="true">
                    /
                  </span>
                  <strong>{primaryServer.name}</strong>
                </span>
                <span className="logs-active-server-status">
                  <span
                    className={`server-dot is-${primaryTone}${primaryTone === 'running' ? ' running' : ''}`}
                  />
                  <span>{serverStatusLabel(primaryServer, primaryPending)}</span>
                  {primaryServer.port > 0 && <span>· :{primaryServer.port}</span>}
                </span>
              </div>
              {primaryIsPty ? (
                <button
                  type="button"
                  className="quiet-button logs-server-action"
                  onClick={() => onRestartTerminal?.(primaryServer.id)}
                  aria-label={`Relancer ${primaryServer.projectName} · ${primaryServer.name}`}
                >
                  <RotateCw size={12} />
                  <span>Relancer</span>
                </button>
              ) : (
                <button
                  type="button"
                  className={`quiet-button logs-server-action ${primaryLive ? 'is-stop' : 'is-start'}`}
                  disabled={primaryPending}
                  aria-label={`${primaryLive ? 'Arrêter' : 'Lancer'} ${primaryServer.projectName} · ${primaryServer.name}`}
                  onClick={() =>
                    primaryLive ? handleStopServer(primaryServer) : handleStartServer(primaryServer)
                  }
                >
                  {primaryPending ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : primaryLive ? (
                    <Square size={12} />
                  ) : (
                    <Play size={12} />
                  )}
                  <span>{primaryPending ? 'Patientez…' : primaryLive ? 'Arrêter' : 'Lancer'}</span>
                </button>
              )}
            </div>
          )}

          {isMultiPane && (
            <div className="logs-split-summary">
              <span>{leaves.length} consoles</span>
              <button
                type="button"
                className="quiet-button logs-unmerge-btn"
                onClick={() => onUnmergePanes?.()}
                title="Défusionner toutes les consoles"
              >
                <Ungroup size={13} />
                <span>Défusionner</span>
              </button>
            </div>
          )}
        </div>

        <div className="logs-header-actions">
          {onOpenWindowsTerminal && (
            <button
              ref={headerShellRef}
              type="button"
              className="quiet-button logs-header-shell"
              aria-expanded={Boolean(shellMenuPoint)}
              onClick={() => openShellMenuFrom(headerShellRef)}
              title="Ouvrir un terminal Windows (PowerShell, CMD…)"
            >
              <Terminal size={14} />
              <span>Terminal</span>
              <ChevronDown size={12} />
            </button>
          )}
          {sidebarCollapsed && (
            <button
              ref={headerAddRef}
              type="button"
              className="quiet-button logs-header-add"
              aria-label="Ouvrir des logs"
              aria-expanded={showPicker}
              title="Ouvrir une console"
              onClick={() => openPickerFrom(headerAddRef)}
            >
              <Plus size={14} />
              <span>Ouvrir</span>
            </button>
          )}
          {primaryServer && !isMultiPane && (
            <button
              type="button"
              className="icon-button preview-controls-toggle"
              aria-expanded={showTools}
              aria-controls="terminal-controls-1"
              aria-label={showTools ? 'Replier les commandes des logs' : 'Afficher les commandes des logs'}
              title={showTools ? 'Replier les commandes des logs' : 'Afficher les commandes des logs'}
              onClick={() => setShowTools((shown) => !shown)}
            >
              <SprintNavIcon name="previewControls" active />
              {showTools ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          )}
        </div>
      </header>

      {!primaryServer ? (
        <div
          className={`logs-empty-panel${
            logDrag?.active && logDrag.target?.kind === 'empty' ? ' is-drop-active' : ''
          }`}
          data-log-empty-drop="true"
        >
          <EmptyState
            mark="terminal"
            title="Aucune console ouverte"
            description="Glissez une console depuis le menu latéral ou ouvrez un serveur ci-dessous."
          >
            <button
              ref={emptyAddRef}
              type="button"
              className="btn"
              onClick={() => openPickerFrom(emptyAddRef)}
            >
              <Plus size={14} /> Ouvrir des logs
            </button>
            <div className="logs-quick-picks" aria-label="Accès rapide aux serveurs">
              {quickPickServers.map((srv) => {
                const tone = serverStatusTone(srv);
                return (
                  <button
                    key={srv.id}
                    type="button"
                    className="logs-quick-pick"
                    onClick={() => onOpenLogTab?.(srv.id)}
                  >
                    <ProjectAvatar
                      project={srv.project}
                      image={projectIcons[srv.projectId]}
                      small
                    />
                    <span className="logs-quick-pick-copy">
                      <strong>{srv.name}</strong>
                      <small>
                        {srv.projectName}
                        {srv.port > 0 ? ` · :${srv.port}` : ''}
                      </small>
                    </span>
                    <span className={`server-dot is-${tone}${tone === 'running' ? ' running' : ''}`} />
                  </button>
                );
              })}
            </div>
          </EmptyState>
        </div>
      ) : (
        <div className="terminal-workspace">
          <LogLayoutBranch
            node={logLayout}
            paneIndexByLeafId={paneIndexByLeafId}
            allServers={allServers}
            isMultiPane={isMultiPane}
            focusedLeafId={activeLeaf?.id || null}
            logDrag={logDrag}
            showTools={showTools}
            getOperation={getOperation}
            onFocusLeaf={onFocusLeaf}
            onStartServer={handleStartServer}
            onStopServer={handleStopServer}
            onTerminalStatusChange={onTerminalStatusChange}
            onRestartTerminal={onRestartTerminal}
            onDetachPane={onDetachPane}
            onStartLogDrag={onStartLogDrag}
            onResizeSplit={onResizeSplit}
            onRequestShowTools={() => setShowTools(true)}
            openPickerLeafId={panePicker?.leafId || null}
            onOpenPanePicker={openPanePicker}
          />
          {logDrag?.active && logDrag.target?.previewRect && (logDrag.target.kind === 'leaf' || logDrag.target.kind === 'root') && (
            <div
              className={`terminal-drop-overlay is-${logDrag.target.zone}${
                logDrag.target.kind === 'root' ? ' is-root' : ''
              }`}
              style={{
                left: `calc(${logDrag.target.previewRect.x * 100}% + 4px)`,
                top: `calc(${logDrag.target.previewRect.y * 100}% + 4px)`,
                width: `calc(${logDrag.target.previewRect.w * 100}% - 8px)`,
                height: `calc(${logDrag.target.previewRect.h * 100}% - 8px)`,
              }}
              aria-hidden="true"
            >
              <span>{describeDropTarget(logDrag.target, logDrag.payload)}</span>
            </div>
          )}
        </div>
      )}

      <ServerPickerMenu
        mode="logs"
        open={showPicker}
        anchorRef={pickerAnchorRef}
        point={pickerPoint}
        onClose={() => setShowPicker(false)}
        projects={projects}
        projectIcons={projectIcons}
        availableShells={availableShells}
        openIds={openLogIds}
        activeId={activeLogId}
        paneNumbersByServerId={paneNumbersByServerId}
        onSelectServer={(serverId) => onOpenLogTab?.(serverId)}
        onOpenWindowsTerminal={onOpenWindowsTerminal}
        onGoToProjects={() => onSelectTab?.('projects')}
      />
      <ServerPickerMenu
        mode="pane"
        open={Boolean(panePicker)}
        anchorRef={panePickerAnchorRef}
        point={panePicker?.point || null}
        onClose={() => setPanePicker(null)}
        projects={projects}
        projectIcons={projectIcons}
        activeId={panePicker?.serverId || null}
        paneNumbersByServerId={paneNumbersByServerId}
        paneNumber={panePicker?.paneNumber || 1}
        disabledServerIds={usedServerIds}
        onSelectServer={(serverId) => panePicker && onOpenLogTab?.(serverId, { leafId: panePicker.leafId })}
        onGoToProjects={() => onSelectTab?.('projects')}
      />
      <ShellLaunchMenu
        open={Boolean(shellMenuPoint)}
        point={shellMenuPoint}
        anchorRef={shellMenuAnchorRef}
        onClose={() => setShellMenuPoint(null)}
        availableShells={availableShells}
        projects={projects}
        projectIcons={projectIcons}
        onLaunchShell={onOpenWindowsTerminal}
      />
    </div>
  );
}
