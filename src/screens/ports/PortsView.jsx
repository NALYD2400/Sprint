import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  RefreshCw,
  ExternalLink,
  Search,
  ShieldAlert,
  XCircle,
  Copy,
  Check,
  MoreHorizontal,
  X,
  Folder,
  AppWindow,
  Shield,
  Braces,
  Globe,
  Terminal,
  RotateCw,
  Square,
  AlertTriangle,
  Play,
  Loader2,
} from 'lucide-react';
import { triggerToast } from '../../lib/toastBus';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import PageHeader from '../../components/ui/PageHeader';
import SprintNavIcon, { PageLogo } from '../../components/layout/SprintNavIcon';
import SprintLoader from '../../components/ui/SprintLoader';
import FloatingMenu from '../../components/ui/FloatingMenu';
import ProjectAvatar from '../../components/ui/ProjectAvatar';
import {
  formatProcessSubtitle,
  isProtectedEntry,
  isRuntimeProcess,
  portAccess,
  portCategory,
  prettifyProcessName,
  projectWebUrl,
} from './portPresentation';
import { markManualStop, unmarkManualStop } from '../../lib/serverLifecycle';
import { performServerAction } from '../../lib/serverActions';
import useServerOperations from '../../hooks/useServerOperations';
import { isTauriEnv } from '../../lib/tauri';

const POLL_INTERVAL_MS = 3000;

function PortRowMenu({ entry, project, webUrl, onCopy, onOpenExternal, onOpenFolder }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const dismiss = (event) => {
      if (
        event.type === 'keydown'
          ? event.key === 'Escape' || event.key === 'Tab'
          : !root.current?.contains(event.target) && !event.target.closest('[role="menu"]')
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', dismiss);
    };
  }, [open]);

  return (
    <div className="port-menu-anchor" ref={root}>
      <button
        type="button"
        className="icon-button"
        aria-label={'Actions du port ' + entry.port}
        title="Plus d’actions"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((previous) => !previous)}
      >
        <MoreHorizontal size={15} />
      </button>
      {open && (
        <FloatingMenu className="context-menu" width={220}>
          {webUrl && (
            <button
              type="button"
              role="menuitem"
              className="context-menu-item"
              onClick={() => {
                setOpen(false);
                onOpenExternal(webUrl);
              }}
            >
              <ExternalLink size={14} /> Ouvrir dans le navigateur
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="context-menu-item"
            onClick={() => {
              setOpen(false);
              onCopy();
            }}
          >
            <Copy size={14} /> Copier l’adresse
          </button>
          {(project?.project?.root || entry.cwd) && (
            <button
              type="button"
              role="menuitem"
              className="context-menu-item"
              onClick={() => {
                setOpen(false);
                onOpenFolder(project?.project?.root || entry.cwd);
              }}
            >
              <Folder size={14} /> Ouvrir le dossier
            </button>
          )}
        </FloatingMenu>
      )}
    </div>
  );
}

export default function PortsView({
  projects = [],
  projectIcons = {},
  onOpenBrowser,
  onOpenTerminal,
}) {
  const [ports, setPorts] = useState([]);
  const [processIcons, setProcessIcons] = useState({});
  const fetchedIconPathsRef = useRef(new Set());
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('dev'); // dev | projects | applications | all
  const [showSystem, setShowSystem] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [confirmKill, setConfirmKill] = useState(null);
  const [copiedKey, setCopiedKey] = useState(null);
  const copyTimerRef = useRef(null);
  const manualRefreshRef = useRef(false);
  const fetchingRef = useRef(false);
  const getOperation = useServerOperations();

  useEffect(() => () => clearTimeout(copyTimerRef.current), []);

  const fetchPorts = useCallback(async () => {
    if (fetchingRef.current) return;
    if (!isTauriEnv()) {
      setPorts([]);
      setFetchError('La lecture des ports système nécessite l’application de bureau Sprint.');
      setLoading(false);
      manualRefreshRef.current = false;
      return;
    }
    fetchingRef.current = true;
    setLoading(true);
    try {
      const res = await invoke('get_ports_cmd');
      setPorts(res || []);
      setFetchError('');
    } catch (e) {
      setFetchError(String(e));
    } finally {
      setLoading(false);
      manualRefreshRef.current = false;
      fetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    fetchPorts();
    let interval = setInterval(fetchPorts, POLL_INTERVAL_MS);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (!interval) interval = setInterval(fetchPorts, POLL_INTERVAL_MS);
        fetchPorts();
      } else if (interval) {
        clearInterval(interval);
        interval = null;
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      if (interval) clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [fetchPorts]);

  useEffect(() => {
    if (!isTauriEnv() || !ports.length) return;
    const missing = [];
    for (const entry of ports) {
      const exePath = entry.exe_path;
      if (exePath && !fetchedIconPathsRef.current.has(exePath)) {
        fetchedIconPathsRef.current.add(exePath);
        missing.push(exePath);
      }
    }
    if (!missing.length) return;
    let cancelled = false;
    invoke('get_process_icons_cmd', { paths: missing })
      .then((icons) => {
        if (!cancelled && icons && Object.keys(icons).length) {
          setProcessIcons((prev) => ({ ...prev, ...icons }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [ports]);

  const handleManualRefresh = () => {
    manualRefreshRef.current = true;
    fetchPorts();
  };

  const openExternal = (url) =>
    invoke('open_browser', { url }).catch((error) =>
      triggerToast({ title: 'Ouverture impossible', message: String(error), type: 'error' }),
    );

  const openFolder = (path) =>
    invoke('open_explorer', { path }).catch((error) =>
      triggerToast({ title: 'Dossier inaccessible', message: String(error), type: 'error' }),
    );

  const copyAddress = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1500);
      triggerToast({ title: 'Adresse copiée', message: text, type: 'success' });
    } catch (error) {
      triggerToast({ title: 'Copie impossible', message: String(error), type: 'error' });
    }
  };

  const executeKill = async () => {
    if (!confirmKill) return;
    const { pid, processName, serverIds = [], startAfter = null } = confirmKill;
    setConfirmKill(null);
    serverIds.forEach(markManualStop);
    try {
      await invoke('kill_port_cmd', { pid });
      triggerToast({
        title: 'Processus arrêté',
        message: `${prettifyProcessName(processName)} (PID ${pid}) a été arrêté.`,
        type: 'warning',
      });
      await fetchPorts();
      if (startAfter) {
        await performServerAction('start', startAfter.project, startAfter.server);
        fetchPorts();
      }
    } catch (e) {
      serverIds.forEach(unmarkManualStop);
      triggerToast({
        title: 'Arrêt impossible',
        message: String(e),
        type: 'error',
      });
    }
  };

  const { matchedByKey, conflictByKey } = useMemo(() => {
    const runningByPort = new Map();
    const stoppedByPort = new Map();
    const normPath = (value) => String(value || '').replace(/[\\/]+$/, '').toLowerCase();

    projects.forEach((p) => {
      const rootNorm = normPath(p.root);
      (p.servers || []).forEach((srv) => {
        if (!srv.port) return;
        const descriptor = {
          id: srv.id,
          project: p,
          server: srv,
          projectName: p.name,
          projectColor: p.color || 'var(--accent-color)',
          projectRootNorm: rootNorm,
          serverName: srv.name,
          command: srv.command,
          state: srv.state,
          pid: srv.pid,
          url: srv.url,
        };
        if (srv.state === 'running' || srv.state === 'starting') {
          runningByPort.set(srv.port, descriptor);
        } else {
          const list = stoppedByPort.get(srv.port) || [];
          list.push(descriptor);
          stoppedByPort.set(srv.port, list);
        }
      });
    });

    const matches = {};
    const conflicts = {};

    ports.forEach((entry) => {
      const key = `${entry.port}:${entry.pid}`;
      const running = runningByPort.get(entry.port);
      if (running) {
        matches[key] = running;
        return;
      }
      const candidates = stoppedByPort.get(entry.port);
      if (!candidates?.length) return;
      const cwdNorm = normPath(entry.cwd);
      const byCwd = cwdNorm
        ? candidates.find(
            (item) =>
              item.projectRootNorm &&
              (cwdNorm === item.projectRootNorm ||
                cwdNorm.startsWith(`${item.projectRootNorm}\\`) ||
                cwdNorm.startsWith(`${item.projectRootNorm}/`)),
          )
        : null;
      if (byCwd) {
        matches[key] = byCwd;
      } else if (!isProtectedEntry(entry)) {
        // Un processus tiers occupe le port configuré d'un serveur Sprint arrêté.
        conflicts[key] = candidates[0];
      }
    });

    return { matchedByKey: matches, conflictByKey: conflicts };
  }, [projects, ports]);

  const enrichedPorts = useMemo(
    () =>
      ports.map((entry) => {
        const key = `${entry.port}:${entry.pid}`;
        const match = matchedByKey[key] || null;
        const conflict = conflictByKey[key] || null;
        const category = portCategory(entry, match);
        const access = portAccess(entry);
        const protectedProc = isProtectedEntry(entry);
        return { key, entry, match, conflict, category, access, protectedProc };
      }),
    [ports, matchedByKey, conflictByKey],
  );

  const counts = useMemo(() => {
    let projectsCount = 0;
    let applicationsCount = 0;
    let windowsCount = 0;
    let conflictsCount = 0;
    enrichedPorts.forEach((item) => {
      if (item.conflict) conflictsCount += 1;
      if (item.category === 'projects') projectsCount += 1;
      else if (item.category === 'windows') windowsCount += 1;
      else applicationsCount += 1;
    });
    return {
      dev: projectsCount + applicationsCount,
      projects: projectsCount,
      applications: applicationsCount,
      windows: windowsCount,
      conflicts: conflictsCount,
    };
  }, [enrichedPorts]);

  const q = search.trim().toLowerCase();

  const filteredItems = useMemo(() => {
    return enrichedPorts
      .filter((item) => {
        const { entry, match, conflict, category } = item;
        if (q) {
          const hay = [
            entry.port,
            entry.process_name,
            prettifyProcessName(entry.process_name),
            entry.command_line,
            entry.cwd,
            item.access.address,
            entry.pid,
            match ? `${match.projectName} ${match.serverName}` : '',
            conflict ? `${conflict.projectName} ${conflict.serverName}` : '',
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        } else {
          if (filterType === 'projects' && category !== 'projects') return false;
          if (filterType === 'applications' && category !== 'applications') return false;
          if (filterType === 'dev' && category === 'windows' && !showSystem) return false;
        }
        return true;
      })
      .sort((a, b) => a.entry.port - b.entry.port || a.entry.pid - b.entry.pid);
  }, [enrichedPorts, filterType, showSystem, q]);

  const grouped = useMemo(() => {
    const conflictsList = [];
    const projectsList = [];
    const appsList = [];
    const windowsList = [];
    filteredItems.forEach((item) => {
      if (item.conflict) conflictsList.push(item);
      if (item.category === 'projects') projectsList.push(item);
      else if (item.category === 'windows') windowsList.push(item);
      else if (!item.conflict) appsList.push(item);
    });
    return { conflictsList, projectsList, appsList, windowsList };
  }, [filteredItems]);

  const requestKill = (item, startAfter = null) => {
    const affected = ports.filter((p) => p.pid === item.entry.pid);
    setConfirmKill({
      pid: item.entry.pid,
      processName: item.entry.process_name,
      port: item.entry.port,
      isSprint: Boolean(item.match),
      affectedPorts: [...new Set(affected.map((p) => p.port))],
      serverIds: [
        ...new Set(
          affected
            .map((p) => matchedByKey[`${p.port}:${p.pid}`]?.id)
            .filter(Boolean),
        ),
      ],
      startAfter,
    });
  };

  const showSpinner = loading && manualRefreshRef.current;

  const summaryParts = [];
  if (counts.projects > 0) summaryParts.push(`${counts.projects} projet${counts.projects > 1 ? 's' : ''}`);
  summaryParts.push(`${counts.applications} application${counts.applications > 1 ? 's' : ''}`);
  if (counts.conflicts > 0) summaryParts.push(`${counts.conflicts} conflit${counts.conflicts > 1 ? 's' : ''}`);

  const headerLead = fetchError
    ? isTauriEnv()
      ? 'Actualisation en pause'
      : 'Aperçu web · Scan système indisponible'
    : ports.length > 0
      ? summaryParts.join(' · ')
      : loading
        ? 'Recherche des ports…'
        : 'Aucun port actif';

  const renderPortRow = (item) => {
    const { key, entry, match, conflict, category, access, protectedProc } = item;
    const nativeIcon = entry.exe_path ? processIcons[entry.exe_path] : null;
    const CategoryIcon =
      category === 'projects'
        ? Folder
        : category === 'windows'
          ? Shield
          : isRuntimeProcess(entry.process_name)
            ? Braces
            : AppWindow;
    const title = match?.projectName || prettifyProcessName(entry.process_name);
    const subtitle = formatProcessSubtitle(entry, match, category);
    const webUrl = match ? projectWebUrl(match, entry) : isRuntimeProcess(entry.process_name) ? access.url : null;
    const isManagedRunning = Boolean(match && match.state === 'running');
    const pendingOp = match ? getOperation(match.id) : null;
    const fullTooltip = [
      match ? `${match.projectName} · ${match.serverName}` : entry.process_name,
      entry.pid ? `PID : ${entry.pid}` : null,
      `Adresse : ${access.address}`,
      entry.cwd ? `Dossier : ${entry.cwd}` : null,
      entry.exe_path ? `Exécutable : ${entry.exe_path}` : null,
      entry.command_line ? `Commande : ${entry.command_line}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    return (
      <div
        key={entry.protocol + '-' + access.address + '-' + entry.port + '-' + entry.pid}
        className={`port-row${conflict ? ' is-conflict' : ''}${category === 'windows' ? ' is-system' : ''}`}
        data-port={entry.port}
      >
        <div className="port-row-port">
          <span className={`port-live-dot is-${conflict ? 'conflict' : category}`} aria-hidden="true" />
          <strong className="port-number">:{entry.port}</strong>
        </div>

        <div className="port-row-identity" title={fullTooltip}>
          {match ? (
            <ProjectAvatar project={match.project} image={projectIcons[match.project.id]} small />
          ) : nativeIcon ? (
            <span className="port-exe-icon" aria-hidden="true">
              <img src={nativeIcon} alt="" draggable="false" />
            </span>
          ) : (
            <span className={`port-category-icon is-${category}`} aria-hidden="true">
              <CategoryIcon size={17} strokeWidth={1.75} />
            </span>
          )}
          <div className="port-identity-text">
            <span className="port-process-title">
              {title}
              {conflict && (
                <span className="port-conflict-tag" title={`Attendu par ${conflict.projectName}`}>
                  <AlertTriangle size={11} aria-hidden="true" />
                  <span>Attendu par {conflict.projectName}</span>
                </span>
              )}
              {protectedProc && category === 'windows' && (
                <span className="port-protected-tag">Protégé</span>
              )}
            </span>
            <span className="port-detail">{subtitle}</span>
          </div>
        </div>

        <button
          type="button"
          className={`port-scope-pill is-${access.scope}`}
          title={`${access.label} (${access.address}) · Cliquer pour copier`}
          aria-label={`Copier l’adresse ${access.address}`}
          onClick={() => copyAddress(key, webUrl || access.address)}
        >
          {copiedKey === key ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
          <span>{copiedKey === key ? 'Copié' : access.shortLabel}</span>
        </button>

        <div className="port-row-actions">
          {conflict && (
            <button
              type="button"
              className="quiet-button port-conflict-cta"
              onClick={() => requestKill(item, { project: conflict.project, server: conflict.server })}
              title={`Arrêter ${entry.process_name} et lancer ${conflict.projectName}`}
            >
              <Play size={12} />
              <span>Libérer et lancer</span>
            </button>
          )}

          {match && (
            <>
              {webUrl && onOpenBrowser && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Aperçu web du port ${entry.port}`}
                  title="Ouvrir dans Aperçu web"
                  onClick={() => onOpenBrowser(match.id, webUrl)}
                >
                  <Globe size={15} />
                </button>
              )}
              {onOpenTerminal && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Logs du port ${entry.port}`}
                  title="Voir les logs"
                  onClick={() => onOpenTerminal(match.id, match.serverName)}
                >
                  <Terminal size={15} />
                </button>
              )}
              {isManagedRunning && (
                <>
                  <button
                    type="button"
                    className="icon-button"
                    disabled={Boolean(pendingOp)}
                    aria-label={`Relancer ${match.serverName}`}
                    title="Relancer le serveur"
                    onClick={() => performServerAction('restart', match.project, match.server)}
                  >
                    {pendingOp === 'restart' ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <RotateCw size={14} />
                    )}
                  </button>
                  <button
                    type="button"
                    className="icon-button port-kill-btn"
                    disabled={Boolean(pendingOp)}
                    aria-label={`Arrêter ${match.serverName}`}
                    title="Arrêter le serveur"
                    onClick={() => performServerAction('stop', match.project, match.server)}
                  >
                    {pendingOp === 'stop' ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Square size={13} />
                    )}
                  </button>
                </>
              )}
              <PortRowMenu
                entry={entry}
                project={match}
                webUrl={webUrl}
                onCopy={() => copyAddress(key, webUrl || access.address)}
                onOpenExternal={openExternal}
                onOpenFolder={openFolder}
              />
            </>
          )}

          {!match && !conflict && (
            <>
              {webUrl && (
                <button
                  type="button"
                  className="quiet-button port-open-btn"
                  aria-label={'Ouvrir le port ' + entry.port}
                  title={`Ouvrir ${webUrl}`}
                  onClick={() => openExternal(webUrl)}
                >
                  <ExternalLink size={13} />
                  <span>Ouvrir</span>
                </button>
              )}
              {!protectedProc && (
                <button
                  type="button"
                  className="icon-button port-kill-btn"
                  aria-label={`Arrêter le processus sur le port ${entry.port}`}
                  title={`Arrêter ${prettifyProcessName(entry.process_name)} (PID ${entry.pid})`}
                  onClick={() => requestKill(item)}
                >
                  <XCircle size={15} />
                </button>
              )}
              {entry.cwd && (
                <PortRowMenu
                  entry={entry}
                  project={null}
                  webUrl={webUrl}
                  onCopy={() => copyAddress(key, webUrl || access.address)}
                  onOpenExternal={openExternal}
                  onOpenFolder={openFolder}
                />
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  const filters = [
    { id: 'dev', label: 'Développement', count: counts.dev },
    { id: 'projects', label: 'Mes projets', count: counts.projects },
    { id: 'applications', label: 'Applications', count: counts.applications },
  ];

  return (
    <div className="page ports-page">
      <PageHeader
        title="Ports"
        lead={headerLead}
        icon={<SprintNavIcon name="ports" active />}
        actions={
          <div className="ports-header-actions">
            {!fetchError && isTauriEnv() && (
              <span className="ports-live-badge" aria-label="Actualisation en direct">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 live-dot" />
                En direct
              </span>
            )}
            <button
              type="button"
              className="quiet-button ports-refresh-btn"
              onClick={handleManualRefresh}
              disabled={showSpinner}
            >
              <RefreshCw size={14} className={showSpinner ? 'animate-spin' : ''} />
              <span>Actualiser</span>
            </button>
          </div>
        }
      />

      <div className="ports-tools workspace-toolbar">
        <div className="server-filters" role="group" aria-label="Filtrer les ports">
          {filters.map((filter) => (
            <button
              type="button"
              key={filter.id}
              onClick={() => setFilterType(filter.id)}
              aria-pressed={filterType === filter.id}
            >
              {filter.label}
              <span>{filter.count}</span>
            </button>
          ))}
        </div>

        <div className="ports-tools-end">
          <label className="workspace-search ports-search">
            <Search size={14} aria-hidden="true" />
            <input
              aria-label="Filtrer les ports"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Port, projet, processus ou PID"
            />
            {search && (
              <button
                type="button"
                className="ports-search-clear-btn"
                aria-label="Effacer la recherche des ports"
                onClick={() => setSearch('')}
              >
                <X size={13} />
              </button>
            )}
          </label>
          {counts.windows > 0 && filterType === 'dev' && !q && (
            <button
              type="button"
              className={`quiet-button ports-system-toggle${showSystem ? ' is-active' : ''}`}
              aria-pressed={showSystem}
              onClick={() => setShowSystem((shown) => !shown)}
              title="Afficher ou masquer les services système Windows"
            >
              <Shield size={13} aria-hidden="true" />
              <span>Système ({counts.windows})</span>
            </button>
          )}
        </div>
      </div>

      {fetchError && (
        <div role="alert" className="text-xs text-[var(--danger)] flex items-start gap-2 py-3">
          <ShieldAlert size={16} />
          <span>Impossible de lire les ports : {fetchError}</span>
        </div>
      )}

      {filteredItems.length === 0 ? (
        <div key={filterType} className="empty-state ports-filter-transition">
          {loading ? (
            <SprintLoader label="Chargement" detail="Recherche des ports…" />
          ) : (
            <>
              <PageLogo name="ports" />
              <p className="text-[var(--text-hi)] mt-2">Aucun port trouvé</p>
              <p className="text-xs mt-2">
                {search || filterType !== 'dev'
                  ? 'Essayez une autre recherche ou revenez à la vue Développement.'
                  : counts.windows > 0
                    ? `${counts.windows} ports système Windows masqués.`
                    : 'Les connexions locales apparaîtront ici.'}
              </p>
              {(search || filterType !== 'dev') && (
                <button
                  type="button"
                  className="btn mt-4"
                  onClick={() => {
                    setSearch('');
                    setFilterType('dev');
                  }}
                >
                  Réinitialiser les filtres
                </button>
              )}
              {!search && filterType === 'dev' && counts.windows > 0 && !showSystem && (
                <button
                  type="button"
                  className="quiet-button mt-3"
                  onClick={() => setShowSystem(true)}
                >
                  Afficher les ports système ({counts.windows})
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <div key={filterType} className="ports-groups-scroll ports-filter-transition">
          {grouped.conflictsList.length > 0 && (
            <section className="ports-section is-conflict" aria-label="Conflits détectés">
              <header className="ports-section-head">
                <AlertTriangle size={13} aria-hidden="true" />
                <h2>Conflits détectés</h2>
                <span>{grouped.conflictsList.length}</span>
              </header>
              <div className="ports-list">{grouped.conflictsList.map(renderPortRow)}</div>
            </section>
          )}

          {grouped.projectsList.length > 0 && (
            <section className="ports-section" aria-label="Mes projets">
              <header className="ports-section-head">
                <h2>Mes projets</h2>
                <span>{grouped.projectsList.length}</span>
              </header>
              <div className="ports-list">{grouped.projectsList.map(renderPortRow)}</div>
            </section>
          )}

          {grouped.appsList.length > 0 && (
            <section className="ports-section" aria-label="Applications">
              <header className="ports-section-head">
                <h2>Applications</h2>
                <span>{grouped.appsList.length}</span>
              </header>
              <div className="ports-list">{grouped.appsList.map(renderPortRow)}</div>
            </section>
          )}

          {grouped.windowsList.length > 0 && (
            <section className="ports-section is-system" aria-label="Système Windows">
              <header className="ports-section-head">
                <Shield size={13} aria-hidden="true" />
                <h2>Système Windows</h2>
                <span>{grouped.windowsList.length}</span>
              </header>
              <div className="ports-list">{grouped.windowsList.map(renderPortRow)}</div>
            </section>
          )}
        </div>
      )}

      <ConfirmDialog
        open={!!confirmKill}
        title={confirmKill?.startAfter ? 'Libérer ce port et lancer le serveur ?' : 'Arrêter ce processus ?'}
        message={
          confirmKill?.startAfter
            ? `Arrête le processus bloquant puis lance immédiatement « ${confirmKill.startAfter.project.name} · ${confirmKill.startAfter.server.name} ».`
            : confirmKill?.isSprint
              ? 'L’arrêt forcé ferme ce processus ainsi que ses processus enfants.'
              : 'Ce processus n’est pas géré par Sprint. L’application et ses processus enfants seront fermés immédiatement.'
        }
        details={
          confirmKill && (
            <>
              <div className="confirm-detail-row">
                <span className="confirm-detail-label">Processus</span>
                <span className="confirm-detail-value">
                  <span className="truncate">{prettifyProcessName(confirmKill.processName)}</span>
                  <span className="confirm-detail-chip">PID {confirmKill.pid}</span>
                </span>
              </div>
              {confirmKill.affectedPorts?.length > 0 && (
                <div className="confirm-detail-row">
                  <span className="confirm-detail-label">
                    {confirmKill.affectedPorts.length > 1 ? 'Ports concernés' : 'Port concerné'}
                  </span>
                  <span className="confirm-detail-value">
                    {confirmKill.affectedPorts.map((port) => (
                      <span key={port} className="confirm-detail-chip">
                        :{port}
                      </span>
                    ))}
                  </span>
                </div>
              )}
            </>
          )
        }
        confirmLabel={
          confirmKill?.startAfter
            ? 'Libérer et lancer'
            : `Arrêter le processus ${confirmKill ? `(${confirmKill.pid})` : ''}`.trim()
        }
        danger
        onConfirm={executeKill}
        onCancel={() => setConfirmKill(null)}
      />
    </div>
  );
}
