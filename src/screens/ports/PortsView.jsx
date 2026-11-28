import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { RefreshCw, ExternalLink, Search, ShieldAlert, XCircle, Copy, MoreHorizontal, X, Folder, AppWindow, Shield, ChevronDown, ChevronUp, Braces } from 'lucide-react';
import { triggerToast } from '../../lib/toastBus';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import PageHeader from '../../components/ui/PageHeader';
import SprintNavIcon, { PageLogo } from '../../components/layout/SprintNavIcon';
import SprintLoader from '../../components/ui/SprintLoader';
import FloatingMenu from '../../components/ui/FloatingMenu';
import ProjectAvatar from '../../components/ui/ProjectAvatar';
import { formatProcessSubtitle, isRuntimeProcess, portAccess, portCategory, prettifyProcessName, projectWebUrl } from './portPresentation';
import { markManualStop, unmarkManualStop } from '../../lib/serverLifecycle';
import { isTauriEnv } from '../../lib/tauri';

const POLL_INTERVAL_MS = 3000;

function PortActions({ entry, project, category, onKill }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const dismiss = (event) => {
      if (event.type === 'keydown' ? event.key === 'Escape' || event.key === 'Tab'
        : !root.current?.contains(event.target) && !event.target.closest('[role="menu"]')) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', dismiss);
    };
  }, [open]);
  const access = portAccess(entry);
  const webUrl = projectWebUrl(project, entry);
  const openBrowser = (url) => invoke('open_browser', { url }).catch((error) =>
    triggerToast({ title: 'Ouverture impossible', message: String(error), type: 'error' }));
  const copy = async () => {
    setOpen(false);
    try {
      await navigator.clipboard.writeText(access.address);
      triggerToast({ title: 'Adresse copiée', message: access.address, type: 'success' });
    } catch (error) {
      triggerToast({ title: 'Copie impossible', message: String(error), type: 'error' });
    }
  };
  return (
    <div className="port-row-actions" ref={root}>
      {webUrl && <button className="quiet-button" onClick={() => openBrowser(webUrl)}
        aria-label={'Ouvrir le port ' + entry.port} title="Ouvrir l’URL du serveur web">
        <ExternalLink size={14} /> Ouvrir
      </button>}
      <button className="icon-button" aria-label={'Actions du port ' + entry.port}
        title="Copier l’adresse ou arrêter le processus" aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen((previous) => !previous)}><MoreHorizontal size={16} /></button>
      {open && <FloatingMenu className="context-menu" width={240}>
        <button role="menuitem" className="context-menu-item" onClick={copy}><Copy size={14} /> Copier l’adresse</button>
        {!webUrl && category !== 'windows' && <button role="menuitem" className="context-menu-item"
          onClick={() => { setOpen(false); openBrowser(access.url); }}><ExternalLink size={14} /> Essayer l’URL web</button>}
        <button role="menuitem" className="context-menu-item text-rose-400" disabled={!entry.pid || entry.pid <= 4}
          onClick={() => { setOpen(false); onKill(entry); }}><XCircle size={14} /> Arrêter le processus</button>
      </FloatingMenu>}
    </div>
  );
}

export default function PortsView({ projects = [], projectIcons = {} }) {
  const [ports, setPorts] = useState([]);
  const [processIcons, setProcessIcons] = useState({});
  const fetchedIconPathsRef = useRef(new Set());
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [fetchError, setFetchError] = useState('');
  const [confirmKill, setConfirmKill] = useState(null); // { pid, processName, port, isSprint }
  const manualRefreshRef = useRef(false);
  const fetchingRef = useRef(false);
  const [sort, setSort] = useState({ key: 'priority', ascending: true });
  const [updatedAt, setUpdatedAt] = useState(null);
  const [showTools, setShowTools] = useState(true);
  const [toolsHeight, setToolsHeight] = useState(0);
  const toolsRef = useRef(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setToolsHeight(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height));
    if (toolsRef.current) observer.observe(toolsRef.current);
    return () => observer.disconnect();
  }, []);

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
      setUpdatedAt(new Date());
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

  const executeKill = async () => {
    if (!confirmKill) return;
    const { pid, processName, serverIds = [] } = confirmKill;
    setConfirmKill(null);
    serverIds.forEach(markManualStop);
    try {
      await invoke('kill_port_cmd', { pid });
      triggerToast({
        title: '⏹ Processus Terminé',
        message: `${processName} (PID ${pid}) a été arrêté avec succès.`,
        type: 'warning',
      });
      fetchPorts();
    } catch (e) {
      serverIds.forEach(unmarkManualStop);
      triggerToast({
        title: '⚠️ Échec de la Fermeture',
        message: String(e),
        type: 'error',
      });
    }
  };

  // Mapper les serveurs Sprint actifs (ou correspondants par dossier de travail) par port
  const { sprintServersMap, projectByPortAndRoot } = useMemo(() => {
    const runningMap = {};
    const configByPort = new Map();
    const normPath = (value) => String(value || '').replace(/[\\/]+$/, '').toLowerCase();

    projects.forEach((p) => {
      const rootNorm = normPath(p.root);
      (p.servers || []).forEach((srv) => {
        if (!srv.port) return;
        const descriptor = {
          id: srv.id,
          project: p,
          projectName: p.name,
          projectColor: p.color || 'var(--accent-color)',
          projectRootNorm: rootNorm,
          serverName: srv.name,
          command: srv.command,
          state: srv.state,
          pid: srv.pid,
          url: srv.url,
        };
        if (srv.state === 'running') {
          runningMap[srv.port] = descriptor;
        }
        const list = configByPort.get(srv.port) || [];
        list.push(descriptor);
        configByPort.set(srv.port, list);
      });
    });

    const resolvedByKey = {};
    ports.forEach((entry) => {
      if (runningMap[entry.port]) {
        resolvedByKey[`${entry.port}:${entry.pid}`] = runningMap[entry.port];
        return;
      }
      const candidates = configByPort.get(entry.port);
      if (!candidates?.length) return;
      const cwdNorm = normPath(entry.cwd);
      const byCwd = cwdNorm
        ? candidates.find(
            (item) =>
              item.projectRootNorm &&
              (cwdNorm === item.projectRootNorm || cwdNorm.startsWith(`${item.projectRootNorm}\\`) || cwdNorm.startsWith(`${item.projectRootNorm}/`)),
          )
        : null;
      if (byCwd) {
        resolvedByKey[`${entry.port}:${entry.pid}`] = byCwd;
      } else if (candidates.length === 1 && isRuntimeProcess(entry.process_name)) {
        resolvedByKey[`${entry.port}:${entry.pid}`] = candidates[0];
      }
    });

    return { sprintServersMap: runningMap, projectByPortAndRoot: resolvedByKey };
  }, [projects, ports]);

  const matchPortProject = useCallback(
    (entry) => projectByPortAndRoot[`${entry.port}:${entry.pid}`] || sprintServersMap[entry.port] || null,
    [projectByPortAndRoot, sprintServersMap],
  );

  const counts = { projects: 0, applications: 0, windows: 0 };
  ports.forEach((entry) => counts[portCategory(entry, matchPortProject(entry))]++);

  const filteredPorts = ports
    .filter((p) => {
      const match = matchPortProject(p);
      const isSprint = !!match;

      if (filterType !== 'all' && portCategory(p, match) !== filterType) return false;

      if (!search) return true;
      const q = search.toLowerCase();
      return (
        p.port.toString().includes(q) ||
        (p.process_name || '').toLowerCase().includes(q) ||
        prettifyProcessName(p.process_name).toLowerCase().includes(q) ||
        (p.command_line || '').toLowerCase().includes(q) ||
        (p.cwd || '').toLowerCase().includes(q) ||
        (p.local_address || '').toLowerCase().includes(q) ||
        String(p.pid ?? '').includes(q) ||
        (isSprint && (match.projectName + ' ' + match.serverName).toLowerCase().includes(q))
      );
    })
    .sort((a, b) => {
      const priorities = { projects: 0, applications: 1, windows: 2 };
      const matchA = matchPortProject(a);
      const matchB = matchPortProject(b);
      const comparison = sort.key === 'priority'
        ? priorities[portCategory(a, matchA)] - priorities[portCategory(b, matchB)] || a.port - b.port :
        sort.key === 'port' || sort.key === 'pid'
          ? Number(a[sort.key]) - Number(b[sort.key])
          : String(a[sort.key] || '').localeCompare(String(b[sort.key] || ''), 'fr');
      return sort.ascending ? comparison : -comparison;
    });

  const showSpinner = loading && manualRefreshRef.current;

  const filters = [
    { id: 'all', label: 'Tous', count: ports.length },
    { id: 'projects', label: 'Mes projets', count: counts.projects },
    { id: 'applications', label: 'Applications', count: counts.applications },
    { id: 'windows', label: 'Windows', count: counts.windows },
  ];

  const changeSort = (key) =>
    setSort((previous) => ({
      key,
      ascending: previous.key === key ? !previous.ascending : true,
    }));
  const countSummary = `${filteredPorts.length} ${filteredPorts.length <= 1 ? 'port' : 'ports'}${
    filteredPorts.length !== ports.length ? ` sur ${ports.length}` : ''
  }`;
  const headerLead = fetchError
    ? isTauriEnv()
      ? `${countSummary} · Actualisation en pause`
      : 'Aperçu web · Scan système indisponible'
    : updatedAt
      ? `${countSummary} · ${updatedAt.toLocaleTimeString('fr-FR')}`
      : 'Recherche des ports…';

  return (
    <div className="page ports-page">
      <PageHeader
        title="Ports"
        lead={headerLead}
        icon={<SprintNavIcon name="ports" active />}
        actions={
          <>
            <button
              type="button"
              className="quiet-button ports-refresh-btn"
              onClick={handleManualRefresh}
              disabled={loading}
            >
              <RefreshCw size={14} className={showSpinner ? 'animate-spin' : ''} />
              <span>Actualiser</span>
            </button>
            <button
              type="button"
              className="icon-button ports-controls-toggle"
              aria-expanded={showTools}
              aria-controls="ports-controls"
              aria-label={showTools ? 'Replier les filtres des ports' : 'Afficher les filtres des ports'}
              title={showTools ? 'Replier les filtres des ports' : 'Afficher les filtres des ports'}
              onClick={() => setShowTools((shown) => !shown)}
            >
              <SprintNavIcon name="previewControls" active />
              {showTools ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          </>
        }
      />
      <div
        id="ports-controls"
        className="workspace-controls-drawer"
        aria-hidden={!showTools}
        inert={!showTools ? true : undefined}
        style={{ height: showTools ? toolsHeight : 0 }}
      >
        <div className="ports-tools workspace-toolbar" ref={toolsRef}>
          <div className="server-filters" role="group" aria-label="Filtrer les ports">
            {filters.map((filter) => (
              <button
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
            <label className="ports-sort">
              <span>Tri</span>
              <select
                className="control-input"
                aria-label="Ordre des ports"
                value={sort.key}
                onChange={(event) => setSort({ key: event.target.value, ascending: true })}
              >
                <option value="priority">Projets en premier</option>
                <option value="port">Numéro de port</option>
                <option value="process_name">Processus</option>
                <option value="pid">PID</option>
              </select>
            </label>
          </div>
        </div>
      </div>
      {fetchError && (
        <div role="alert" className="text-xs text-rose-300 flex items-start gap-2 py-3">
          <ShieldAlert size={16} />
          <span>Impossible de lire les ports : {fetchError}</span>
        </div>
      )}
      {filteredPorts.length === 0 ? (
        <div key={filterType} className="empty-state ports-filter-transition">
          {loading ? (
            <SprintLoader label="Chargement" detail="Recherche des ports…" />
          ) : (
            <>
              <PageLogo name="ports" />
              <p className="text-zinc-100 mt-2">Aucun port trouvé</p>
            </>
          )}
          {!loading && (
            <p className="text-xs mt-2">
              {search || filterType !== 'all'
                ? 'Essayez une autre recherche ou affichez tous les ports.'
                : 'Les connexions actives apparaîtront ici.'}
            </p>
          )}
          {(search || filterType !== 'all') && (
            <button
              className="btn mt-4"
              onClick={() => {
                setSearch('');
                setFilterType('all');
              }}
            >
              Afficher tous les ports
            </button>
          )}
        </div>
      ) : (
        <div key={filterType} className="ports-table-scroll ports-filter-transition" onScroll={(event) => {
          const container = event.currentTarget;
          container.style.setProperty('--ports-scroll-offset', `${container.scrollTop}px`);
        }}>
          <table className="ports-table">
            <thead>
              <tr>
                {[
                  ['port', 'Port'],
                  ['process_name', 'Projet / processus'],
                  ['pid', 'PID'],
                  ['local_address', 'Accès / adresse'],
                ].map(([key, label]) => (
                  <th
                    key={key}
                    aria-sort={
                      sort.key === key ? (sort.ascending ? 'ascending' : 'descending') : 'none'
                    }
                  >
                    <button className="cursor-pointer inline-flex items-center min-h-6" onClick={() => changeSort(key)}>
                      {label}
                      {sort.key === key ? (sort.ascending ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                ))}
                <th className="ports-actions text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredPorts.map((entry) => {
                const match = matchPortProject(entry);
                const access = portAccess(entry);
                const category = portCategory(entry, match);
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
                const fullTooltip = [
                  match ? `${match.projectName} · ${match.serverName}` : entry.process_name,
                  entry.cwd ? `Dossier : ${entry.cwd}` : null,
                  entry.exe_path ? `Exécutable : ${entry.exe_path}` : null,
                  entry.command_line ? `Commande : ${entry.command_line}` : null,
                ]
                  .filter(Boolean)
                  .join('\n');
                return (
                  <tr key={entry.protocol + '-' + entry.local_address + '-' + entry.port + '-' + entry.pid}>
                    <td>
                      <div className="port-number-cell">
                        <span className={`port-live-dot is-${category}`} aria-hidden="true" />
                        <div>
                          <strong className="port-number">:{entry.port}</strong>
                          <span className="port-detail">{entry.protocol || 'TCP'}</span>
                        </div>
                      </div>
                    </td>
                    <td className="port-process">
                      <div className="port-identity" title={fullTooltip}>
                        {match ? (
                          <ProjectAvatar project={match.project} image={projectIcons[match.project.id]} />
                        ) : nativeIcon ? (
                          <span className="port-exe-icon" aria-hidden="true">
                            <img src={nativeIcon} alt="" draggable="false" />
                          </span>
                        ) : (
                          <span className={`port-category-icon is-${category}`} aria-hidden="true">
                            <CategoryIcon size={20} strokeWidth={1.75} />
                          </span>
                        )}
                        <div className="port-identity-text">
                          <span className="port-process-title">{title}</span>
                          <span className="port-detail">{subtitle}</span>
                        </div>
                      </div>
                    </td>
                    <td className="port-pid-cell">
                      <span className="port-pid-badge">{entry.pid ?? '—'}</span>
                    </td>
                    <td>
                      <span className="port-access">{access.label}</span>
                      <span className="port-detail font-mono" title={access.address}>{access.address}</span>
                    </td>
                    <td className="ports-actions">
                      <PortActions entry={entry} project={match} category={category} onKill={(selected) => {
                        const affected = ports.filter((item) => item.pid === selected.pid);
                        setConfirmKill({ pid: selected.pid, processName: selected.process_name, port: selected.port,
                          isSprint: !!match, affectedPorts: [...new Set(affected.map((item) => item.port))],
                          serverIds: [...new Set(affected.map((item) => matchPortProject(item)?.id).filter(Boolean))] });
                      }} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog
        open={!!confirmKill}
        title={
          'Arrêter ce processus ?'
        }
        message={
          `L’arrêt forcé de « ${confirmKill?.processName} » (PID ${confirmKill?.pid}) termine aussi ses processus enfants. Ports concernés : ${confirmKill?.affectedPorts?.join(', ')}. ${confirmKill?.isSprint ? 'Ce processus appartient à un de vos projets.' : 'Ce processus n’est pas associé à Sprint : l’application ou le service sera interrompu.'}`
        }
        confirmLabel={`Arrêter le processus ${confirmKill ? `(${confirmKill.pid})` : ''}`.trim()}
        danger
        onConfirm={executeKill}
        onCancel={() => setConfirmKill(null)}
      />
    </div>
  );
}
