import ProjectAvatar from '../../components/ui/ProjectAvatar';
import SprintNavIcon, { PageLogo } from '../../components/layout/SprintNavIcon';
import React, { useState, useEffect } from 'react';
import FloatingMenu from '../../components/ui/FloatingMenu';
import { invoke } from '@tauri-apps/api/core';
import {
  ExternalLink,
  Code2,
  Folder,
  FileText,
  Trash2,
  Plus,
  Terminal,
  Edit3,
  ChevronDown,
  Globe,
  Search,
  Monitor,
  MoreHorizontal,
  Copy,
  AlertTriangle,
  Pin,
  Play,
  Square,
  RotateCw,
} from 'lucide-react';
import { triggerToast } from '../../lib/toastBus';
import { getServerStart, subscribeToUptime } from '../../lib/serverLifecycle';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import ServerControls from '../../components/ui/ServerControls';
import useServerOperations from '../../hooks/useServerOperations';
import { startProject, stopProject, openUrl, projectUrl, performServerAction } from '../../lib/serverActions';

function MenuItem({ icon: Icon, danger, onClick, children }) {
  return (
    <button
      onClick={onClick}
      role="menuitem"
      className={`w-full flex items-center gap-2.5 px-2.5 min-h-8 py-1.5 rounded-md transition-colors cursor-pointer text-left ${
        danger ? 'text-rose-400 hover:bg-rose-500/10' : 'text-[var(--text-mid)] hover:text-[var(--text-hi)] hover:bg-[var(--surface-3)]'
      }`}
    >
      <Icon className="w-3.5 h-3.5 opacity-80 shrink-0" />
      <span>{children}</span>
    </button>
  );
}

function IconBtn({ title, onClick, children }) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-label={title}
      className="w-7 h-7 flex items-center justify-center rounded-md text-[var(--text-mid)] hover:text-[var(--text-hi)] hover:bg-[var(--surface-3)] transition-colors cursor-pointer"
    >
      {children}
    </button>
  );
}

function formatUptime(serverId, now) {
  const startTime = getServerStart(serverId) ?? now;
  const diffSec = Math.max(0, Math.floor((now - startTime) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  if (diffSec < 3600) {
    const m = Math.floor(diffSec / 60);
    const s = diffSec % 60;
    return `${m}m ${s}s`;
  }
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  return `${h}h ${m}m`;
}

function ServerUptimeBadge({ serverId }) {
  const [uptime, setUptime] = useState(() => formatUptime(serverId, Date.now()));
  useEffect(() => subscribeToUptime((now) => setUptime(formatUptime(serverId, now))), [serverId]);

  return <span className="text-xs font-mono stat-value text-zinc-500 mr-2">{uptime}</span>;
}

export default function ProjectsView({
  projects,
  saveProjectChange,
  onOpenTerminal,
  onOpenTerminalFolder,
  onOpenBrowser,
  onOpenEnvModal,
  onAddProject,
  onEditProject,
  onEditServer,
  onAddServer,
  favoriteProjectIds = [],
  onToggleFavorite,
  projectIcons = {},
}) {
  const [collapsedProjects, setCollapsedProjects] = useState(() => {
    try {
      const saved = localStorage.getItem('sprint_collapsed_projects') || localStorage.getItem('portly_collapsed_projects');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [tunnels, setTunnels] = useState([]);
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');

  const refreshTunnels = async () => {
    try {
      const list = await invoke('list_tunnels_cmd');
      setTunnels(Array.isArray(list) ? list : []);
    } catch {}
  };

  useEffect(() => {
    refreshTunnels();
  }, []);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const getOperation = useServerOperations();
  const [openMenu, setOpenMenu] = useState(null); // { type: 'project'|'server', id: string } | null

  // Fermer le menu au clic a l'exterieur ou via la touche Echap
  useEffect(() => {
    if (!openMenu) return undefined;

    const handlePointerDown = (e) => {
      if (e.button === 2) return;
      if (!e.target.closest('[data-dropdown-container]')) {
        setOpenMenu(null);
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);

  const toggleProjectCollapse = (projectId) => {
    setOpenMenu(null);
    setCollapsedProjects((prev) => {
      const updated = { ...prev, [projectId]: !prev[projectId] };
      try {
        localStorage.setItem('sprint_collapsed_projects', JSON.stringify(updated));
      } catch {}
      return updated;
    });
  };

  const handleToggleAll = () => {
    setOpenMenu(null);
    const allCollapsed = projects.every((p) => collapsedProjects[p.id]);
    const nextState = {};
    projects.forEach((p) => {
      nextState[p.id] = !allCollapsed;
    });
    setCollapsedProjects(nextState);
    try {
      localStorage.setItem('sprint_collapsed_projects', JSON.stringify(nextState));
    } catch {}
  };

  const handleShareTunnel = async (port) => {
    if (!port) return;
    triggerToast({
      title: 'Génération du tunnel',
      message: `Création de l'URL publique pour le port ${port}`,
      type: 'info',
      duration: 3000,
    });

    try {
      const publicUrl = await invoke('start_localtunnel_cmd', { port: Number(port) });
      await refreshTunnels();
      if (publicUrl) {
        navigator.clipboard.writeText(publicUrl);
        triggerToast({
          title: 'Tunnel public actif',
          message: `${publicUrl} (copié dans le presse-papiers)`,
          type: 'success',
          duration: 7000,
        });
      }
    } catch (e) {
      await refreshTunnels();
      triggerToast({
        title: 'Échec du tunnel',
        message: String(e),
        type: 'error',
        duration: 7000,
      });
    }
  };

  const handleStopTunnel = async (port) => {
    try {
      await invoke('stop_localtunnel_cmd', { port: Number(port) });
      await refreshTunnels();
      triggerToast({
        title: 'Tunnel arrêté',
        message: `Le partage du port ${port} est fermé.`,
        type: 'success',
      });
    } catch (e) {
      await refreshTunnels();
      triggerToast({
        title: 'Arrêt impossible',
        message: String(e),
        type: 'error',
      });
    }
  };

  const handleOpenVSCode = (path) =>
    invoke('open_vscode', { path }).catch((e) =>
      triggerToast({ title: 'VS Code', message: String(e), type: 'error' })
    );
  const handleOpenExplorer = (path) =>
    invoke('open_explorer', { path }).catch((e) =>
      triggerToast({ title: 'Explorateur', message: String(e), type: 'error' })
    );
  const handleOpenBrowser = openUrl;
  const handleStartProjectServers = startProject;
  const [confirmStopProject, setConfirmStopProject] = useState(null);
  const handleStopProjectServers = (project) => setConfirmStopProject(project);
  const executeStopProject = async () => {
    const project = confirmStopProject;
    setConfirmStopProject(null);
    if (project) await stopProject(project);
  };
  const handleCopyPath = async (path, title = 'Chemin copié') => {
    try {
      await navigator.clipboard.writeText(path);
      triggerToast({ title, message: path, type: 'success' });
    } catch (error) {
      triggerToast({ title: 'Copie impossible', message: String(error), type: 'error' });
    }
  };
  const openAtPointer = (event, menu) => {
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    setOpenMenu({ ...menu, x: event.clientX, y: event.clientY });
  };

  const confirmDeleteTarget = confirmDelete || {};
  const confirmDeleteMessage =
    confirmDeleteTarget.type === 'server'
      ? `Supprimer le serveur « ${confirmDeleteTarget.name} » de « ${confirmDeleteTarget.projectName} » ? Sa configuration (commande, port, .env du serveur) sera définitivement perdue.`
      : `Supprimer le projet « ${confirmDeleteTarget.name} » et ses ${confirmDeleteTarget.serverCount ?? 0} serveur(s) configurés ? Les fichiers du projet ne seront PAS touchés, mais la configuration Sprint sera définitivement perdue.`;

  const executeConfirmedDelete = async () => {
    if (!confirmDelete) return;

    if (confirmDelete.type === 'project') {
      if (!await saveProjectChange({ type: 'removeProject', projectId: confirmDelete.projectId })) return;
      triggerToast({
        title: 'Projet supprimé',
        message: `« ${confirmDelete.name} » a été retiré de Sprint.`,
        type: 'warning',
      });
    } else if (confirmDelete.type === 'server') {
      const { projectId, serverId } = confirmDelete;
      if (!await saveProjectChange({ type: 'removeServer', projectId, serverId })) return;
      triggerToast({
        title: 'Serveur supprimé',
        message: `« ${confirmDelete.name} » a été retiré du projet.`,
        type: 'warning',
      });
    }

    setConfirmDelete(null);
  };

  const q = search.trim().toLowerCase();
  const matchingProjects = q
    ? projects.filter((p) => {
        const inProject =
          p.name.toLowerCase().includes(q) ||
          (p.root || '').toLowerCase().includes(q) ||
          (p.framework || '').toLowerCase().includes(q);
        const inServers = (p.servers || []).some(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            (s.command || '').toLowerCase().includes(q) ||
            String(s.port || '').includes(q)
        );
        return inProject || inServers;
      })
    : projects;
  const favorites = new Set(favoriteProjectIds);
  const projectActive = project => (project.servers || []).some(server => ['running', 'starting'].includes(server.state));
  const projectError = project => (project.servers || []).some(server => server.state === 'error' || server.lastExitReason);
  const projectFilters = [
    ['all', 'Tous', projects.length],
    ['favorites', 'Favoris', projects.filter(project => favorites.has(project.id)).length],
    ['active', 'Actifs', projects.filter(projectActive).length],
    ['errors', 'À vérifier', projects.filter(projectError).length],
  ];
  const scopedProjects = matchingProjects.filter(project => projectFilter === 'all' ||
    (projectFilter === 'favorites' ? favorites.has(project.id) : projectFilter === 'active' ? projectActive(project) : projectError(project)));
  const filteredProjects = [...scopedProjects].sort(
    (a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)),
  );

  const totalRunningServers = projects.reduce(
    (acc, p) => acc + (p.servers || []).filter((s) => s.state === 'running').length,
    0
  );
  return (
    <div className="projects-page select-none pb-12">
      {/* En-tête */}
      <div className="page-header flex flex-wrap items-center justify-between gap-4 mb-5">
        <div className="page-header-intro">
          <span className="page-header-icon" aria-hidden="true"><SprintNavIcon name="projects" active /></span>
          <div>
          <h1 className="text-[22px] font-semibold text-zinc-50 tracking-tight">Projets</h1>
          <p className="text-[13px] text-zinc-500 mt-1">
            {projects.length} projet{projects.length > 1 ? 's' : ''}
            {totalRunningServers > 0 && (
              <span className="text-emerald-400"> · {totalRunningServers} en cours</span>
            )}
          </p>
          </div>
        </div>

        <div className="project-tools flex flex-wrap items-center gap-2 min-w-0">
          <button
            onClick={onAddProject}
            className="btn"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nouveau</span>
          </button>
        </div>
      </div>

      {projects.length > 0 && <div className="projects-toolbar workspace-toolbar">
        <div className="server-filters" role="group" aria-label="Filtrer les projets">
          {projectFilters.map(([id, label, count]) => <button type="button" key={id} aria-pressed={projectFilter === id} onClick={() => setProjectFilter(id)}>{id === 'favorites' && <Pin size={12} aria-hidden="true" />}{label}<span>{count}</span></button>)}
        </div>
        <div className="projects-toolbar-end">
          <label className="workspace-search"><Search size={14} aria-hidden="true" /><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Nom, commande, port…" aria-label="Filtrer les projets" /></label>
          <button type="button" className="quiet-button" onClick={handleToggleAll} title="Déplier ou replier tous les projets" aria-expanded={!projects.every(project => collapsedProjects[project.id])}>
            <ChevronDown size={14} className={projects.every(project => collapsedProjects[project.id]) ? '' : 'rotate-180'} />
            {projects.every(project => collapsedProjects[project.id]) ? 'Tout déplier' : 'Tout replier'}
          </button>
        </div>
      </div>}

      <div className="projects-filter-transition" key={projectFilter}>
      {projects.length === 0 ? (
        <div className="py-20 text-center space-y-4">
          <PageLogo name="projects" />
          <div>
            <h3 className="text-sm font-medium text-white">Aucun projet</h3>
            <p className="text-xs text-zinc-500 max-w-sm mx-auto mt-1">
              Ajoutez un dossier pour détecter automatiquement ses commandes.
            </p>
          </div>
          <button
            onClick={onAddProject}
            className="btn"
          >
            Choisir un dossier
          </button>
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="py-20 text-center">
          <Search className="w-7 h-7 text-zinc-600 mx-auto mb-3" />
          <p className="text-sm text-zinc-300">{search ? `Aucun résultat pour « ${search} »` : projectFilter === 'favorites' ? 'Épinglez un projet pour le retrouver ici.' : projectFilter === 'active' ? 'Aucun projet actif.' : 'Aucun projet à vérifier.'}</p>
          <button className="quiet-button mt-3" onClick={() => { setProjectFilter('all'); setSearch(''); }}>Afficher tous les projets</button>
        </div>
      ) : (
        <div className="projects-list">
          {filteredProjects.map((project) => {
            const isCollapsed = !!collapsedProjects[project.id];
            const servers = project.servers || [];
            const activeServersCount = servers.filter((s) => s.state === 'running').length;
            const isProjectMenuOpen = openMenu?.type === 'project' && openMenu.id === project.id;
            const hasActiveMenu =
              isProjectMenuOpen || (openMenu?.type === 'server' && servers.some((s) => s.id === openMenu?.id));
            const meta = [project.framework, project.branch].filter(Boolean).join(' · ');

            return (
              <section key={project.id} data-project-id={project.id} className={`project-section ${hasActiveMenu ? 'relative z-30' : ''}`}
                onContextMenu={(event) => openAtPointer(event, { type: 'project', id: project.id })}>
                {/* Titre de projet */}
                <div className="group/head project-section-header flex items-center justify-between gap-3">
                  <button
                    onClick={() => toggleProjectCollapse(project.id)}
                    className="flex items-center gap-2.5 min-w-0 min-h-6 cursor-pointer text-left"
                    aria-label={isCollapsed ? 'Déplier le projet' : 'Replier le projet'}
                    aria-expanded={!isCollapsed}
                  >
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-zinc-600 transition-transform ${isCollapsed ? '-rotate-90' : ''}`}
                    />
                    <ProjectAvatar project={project} image={projectIcons[project.id]} />
                    <span className="text-sm font-medium text-[var(--text-hi)] truncate">{project.name}</span>
                    {meta && <span className="project-meta text-xs text-[var(--text-lo)] truncate" title={meta}>{meta}</span>}
                    <span className="project-server-count">{servers.length} serveur{servers.length > 1 ? 's' : ''}</span>
                    {isCollapsed && activeServersCount > 0 && (
                      <span className="text-xs text-emerald-400">{activeServersCount} en cours</span>
                    )}
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      className="icon-button project-pin"
                      aria-label={`${favorites.has(project.id) ? 'Désépingler' : 'Épingler'} ${project.name}`}
                      title={favorites.has(project.id) ? 'Retirer des favoris' : 'Épingler en haut des projets'}
                      aria-pressed={favorites.has(project.id)}
                      onClick={() => onToggleFavorite?.(project.id)}
                    >
                      <Pin size={15} fill={favorites.has(project.id) ? 'currentColor' : 'none'} />
                    </button>
                    {servers.length > 1 &&
                      (activeServersCount > 0 ? (
                        <button
                          disabled={servers.some((server) => getOperation(server.id))}
                          onClick={() => handleStopProjectServers(project)}
                          className="h-7 px-2.5 mr-1 inline-flex items-center gap-1.5 rounded-md text-xs text-[var(--text-mid)] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                        >
                          <Square size={11} aria-hidden="true" />
                          <span>Tout arrêter</span>
                        </button>
                      ) : (
                        <button
                          disabled={servers.some((server) => getOperation(server.id))}
                          onClick={() => handleStartProjectServers(project)}
                          className="h-7 px-2.5 mr-1 inline-flex items-center gap-1.5 rounded-md text-xs text-[var(--text-mid)] hover:text-emerald-400 hover:bg-emerald-500/10 transition-colors cursor-pointer"
                        >
                          <Play size={11} aria-hidden="true" />
                          <span>Tout lancer</span>
                        </button>
                      ))}

                    <div className="relative" data-dropdown-container>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenu((prev) =>
                            prev?.type === 'project' && prev?.id === project.id
                              ? null
                              : { type: 'project', id: project.id, x: e.clientX, y: e.clientY }
                          );
                        }}
                        className={`w-7 h-7 flex items-center justify-center rounded-md transition-colors cursor-pointer ${
                          isProjectMenuOpen
                            ? 'bg-[var(--surface-3)] text-[var(--text-hi)]'
                            : 'text-[var(--text-mid)] hover:text-[var(--text-hi)] hover:bg-[var(--surface-3)]'
                        }`}
                        title="Options du projet"
                        aria-label="Options du projet"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>

                      {isProjectMenuOpen && (
                        <FloatingMenu point={{ x: openMenu.x, y: openMenu.y }} width={228} className="context-menu text-xs">
                          <MenuItem
                            icon={Code2}
                            onClick={() => {
                              setOpenMenu(null);
                              handleOpenVSCode(project.root);
                            }}
                          >
                            Ouvrir dans VS Code
                          </MenuItem>
                          <MenuItem
                            icon={Folder}
                            onClick={() => {
                              setOpenMenu(null);
                              handleOpenExplorer(project.root);
                            }}
                          >
                            Ouvrir le dossier
                          </MenuItem>
                          {onOpenTerminalFolder && (
                            <MenuItem
                              icon={Terminal}
                              onClick={() => {
                                setOpenMenu(null);
                                onOpenTerminalFolder(project);
                              }}
                            >
                              Ouvrir un terminal ici
                            </MenuItem>
                          )}
                          <MenuItem
                            icon={Copy}
                            onClick={() => {
                              setOpenMenu(null);
                              handleCopyPath(project.root);
                            }}
                          >
                            Copier le chemin
                          </MenuItem>
                          <MenuItem
                            icon={FileText}
                            onClick={() => {
                              setOpenMenu(null);
                              onOpenEnvModal(project.root);
                            }}
                          >
                            Variables .env
                          </MenuItem>
                          <MenuItem
                            icon={Pin}
                            onClick={() => {
                              setOpenMenu(null);
                              onToggleFavorite?.(project.id);
                            }}
                          >
                            {favorites.has(project.id) ? 'Retirer des favoris' : 'Épingler le projet'}
                          </MenuItem>
                          {servers.length > 0 && (activeServersCount > 0 ? (
                            <MenuItem
                              icon={Square}
                              onClick={() => {
                                setOpenMenu(null);
                                handleStopProjectServers(project);
                              }}
                            >
                              Tout arrêter
                            </MenuItem>
                          ) : (
                            <MenuItem
                              icon={Play}
                              onClick={() => {
                                setOpenMenu(null);
                                handleStartProjectServers(project);
                              }}
                            >
                              Tout lancer
                            </MenuItem>
                          ))}
                          {(project.url || (servers[0] && (servers[0].url || servers[0].port > 0))) && (
                            <MenuItem
                              icon={Monitor}
                              onClick={() => {
                                setOpenMenu(null);
                                const targetUrl = projectUrl(project);
                                const targetServer = servers.find((item) => item.state === 'running' && (item.url || item.port)) || servers.find((item) => item.url || item.port);
                                onOpenBrowser(targetServer?.id, targetUrl);
                              }}
                            >
                              Aperçu Web & Devices
                            </MenuItem>
                          )}
                          <MenuItem
                            icon={Edit3}
                            onClick={() => {
                              setOpenMenu(null);
                              onEditProject?.(project);
                            }}
                          >
                            Modifier le projet
                          </MenuItem>
                          <div className="my-1 border-t border-[var(--line)]" />
                          <MenuItem
                            icon={Trash2}
                            danger
                            onClick={() => {
                              setOpenMenu(null);
                              setConfirmDelete({
                                type: 'project',
                                projectId: project.id,
                                name: project.name,
                                serverCount: servers.length,
                              });
                            }}
                          >
                            Supprimer le projet
                          </MenuItem>
                        </FloatingMenu>
                      )}
                    </div>
                  </div>
                </div>

                {/* Serveurs : simples lignes sous un filet fin */}
                <div className={`project-server-drawer${isCollapsed ? ' is-collapsed' : ''}`}
                  aria-hidden={isCollapsed} inert={isCollapsed ? true : undefined}>
                  <div className="project-server-drawer-inner">
                  <div className="project-server-list">
                    {servers.map((srv) => {
                      const isRunning = srv.state === 'running';
                      const isServerMenuOpen = openMenu?.type === 'server' && openMenu.id === srv.id;

                      return (
                        <div
                          key={srv.id}
                          data-server-id={srv.id}
                          onContextMenu={(event) => openAtPointer(event, { type: 'server', id: srv.id })}
                          className={`group/row flex items-center justify-between gap-3 h-11 px-3 -ml-1 rounded-lg transition-colors ${
                            isServerMenuOpen ? 'bg-white/[0.04] relative z-40' : 'hover:bg-white/[0.03]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <span className="server-project-avatar">
                              <ProjectAvatar project={project} image={projectIcons[project.id]} small />
                              <span className={`server-avatar-status ${isRunning ? 'is-running' : ''}`} />
                            </span>
                            <div className="min-w-0">
                              <span className="text-[13px] text-zinc-100 truncate block">{srv.name}</span>
                              {srv.lastExitReason && <button className="server-exit-note" title={srv.lastExitReason}
                                onClick={() => onOpenTerminal(srv.id, srv.name)}>
                                <AlertTriangle size={11} /> Arrêt inattendu · Voir les logs
                              </button>}
                            </div>
                            <span
                              className="project-server-command text-xs font-mono text-zinc-600 truncate hidden xl:block"
                              title={srv.command}
                            >
                              {srv.command}
                            </span>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {srv.port > 0 && (
                              <span className="text-xs font-mono text-zinc-500 mr-2">:{srv.port}</span>
                            )}
                            {isRunning && <ServerUptimeBadge serverId={srv.id} />}

                            {srv.port > 0 && isRunning && (
                              <IconBtn
                                title={`Ouvrir http://localhost:${srv.port}`}
                                onClick={() => handleOpenBrowser(`http://localhost:${srv.port}`)}
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </IconBtn>
                            )}
                            <IconBtn title="Logs" onClick={() => onOpenTerminal(srv.id, srv.name)}>
                              <Terminal className="w-3.5 h-3.5" />
                            </IconBtn>

                            <ServerControls project={project} server={srv} compact />

                            <div className="relative" data-dropdown-container>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenMenu((prev) =>
                                    prev?.type === 'server' && prev?.id === srv.id
                                      ? null
                                      : { type: 'server', id: srv.id, x: e.clientX, y: e.clientY }
                                  );
                                }}
                                className={`w-7 h-7 flex items-center justify-center rounded-md transition-colors cursor-pointer ${
                                  isServerMenuOpen
                                    ? 'bg-[var(--surface-3)] text-[var(--text-hi)]'
                                    : 'text-[var(--text-mid)] hover:text-[var(--text-hi)] hover:bg-[var(--surface-3)]'
                                }`}
                                title="Options du serveur"
                                aria-label="Options du serveur"
                              >
                                <MoreHorizontal className="w-3.5 h-3.5" />
                              </button>

                              {isServerMenuOpen && (
                                <FloatingMenu point={{ x: openMenu.x, y: openMenu.y }} width={228} className="context-menu text-xs">
                                  <MenuItem
                                    icon={isRunning ? Square : Play}
                                    onClick={() => {
                                      setOpenMenu(null);
                                      performServerAction(isRunning ? 'stop' : 'start', project, srv);
                                    }}
                                  >
                                    {isRunning ? 'Arrêter le serveur' : 'Lancer le serveur'}
                                  </MenuItem>
                                  {isRunning && (
                                    <MenuItem
                                      icon={RotateCw}
                                      onClick={() => {
                                        setOpenMenu(null);
                                        performServerAction('restart', project, srv);
                                      }}
                                    >
                                      Redémarrer
                                    </MenuItem>
                                  )}
                                  <MenuItem
                                    icon={Terminal}
                                    onClick={() => {
                                      setOpenMenu(null);
                                      onOpenTerminal(srv.id, srv.name);
                                    }}
                                  >
                                    Voir les logs
                                  </MenuItem>
                                  {(srv.url || srv.port > 0) && (
                                    <MenuItem
                                      icon={Monitor}
                                      onClick={() => {
                                        setOpenMenu(null);
                                        const targetUrl = srv.url || `http://localhost:${srv.port}`;
                                        onOpenBrowser(srv.id, targetUrl);
                                      }}
                                    >
                                      Aperçu Web & Devices
                                    </MenuItem>
                                  )}
                                  <div className="my-1 border-t border-[var(--line)]" />
                                  <MenuItem
                                    icon={Folder}
                                    onClick={() => {
                                      setOpenMenu(null);
                                      handleOpenExplorer(project.root);
                                    }}
                                  >
                                    Ouvrir le dossier
                                  </MenuItem>
                                  <MenuItem
                                    icon={Copy}
                                    onClick={() => {
                                      setOpenMenu(null);
                                      handleCopyPath(project.root);
                                    }}
                                  >
                                    Copier le chemin
                                  </MenuItem>
                                  <MenuItem
                                    icon={Copy}
                                    onClick={() => {
                                      setOpenMenu(null);
                                      handleCopyPath(srv.command, 'Commande copiée');
                                    }}
                                  >
                                    Copier la commande
                                  </MenuItem>
                                  {srv.port > 0 && (
                                    <MenuItem
                                      icon={Copy}
                                      onClick={() => {
                                        setOpenMenu(null);
                                        handleCopyPath(String(srv.port), 'Port copié');
                                      }}
                                    >
                                      Copier le port
                                    </MenuItem>
                                  )}
                                  {srv.port > 0 && (tunnels.some((tunnel) => tunnel.port === srv.port) ? (
                                    <MenuItem
                                      icon={Globe}
                                      danger
                                      onClick={() => {
                                        setOpenMenu(null);
                                        handleStopTunnel(srv.port);
                                      }}
                                    >
                                      Arrêter le tunnel public
                                    </MenuItem>
                                  ) : (
                                    <MenuItem
                                      icon={Globe}
                                      onClick={() => {
                                        setOpenMenu(null);
                                        handleShareTunnel(srv.port);
                                      }}
                                    >
                                      Créer un tunnel public
                                    </MenuItem>
                                  ))}
                                  <MenuItem
                                    icon={Edit3}
                                    onClick={() => {
                                      setOpenMenu(null);
                                      onEditServer?.({ projectId: project.id, project, server: srv });
                                    }}
                                  >
                                    Modifier le serveur
                                  </MenuItem>
                                  <div className="my-1 border-t border-[var(--line)]" />
                                  <MenuItem
                                    icon={Trash2}
                                    danger
                                    onClick={() => {
                                      setOpenMenu(null);
                                      setConfirmDelete({
                                        type: 'server',
                                        projectId: project.id,
                                        serverId: srv.id,
                                        name: srv.name,
                                        projectName: project.name,
                                      });
                                    }}
                                  >
                                    Supprimer le serveur
                                  </MenuItem>
                                </FloatingMenu>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    <button
                      onClick={() => onAddServer && onAddServer(project)}
                      className="h-9 px-3 -ml-1 flex items-center gap-2 rounded-lg text-xs text-zinc-600 hover:text-zinc-300 hover:bg-white/[0.03] transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Ajouter un serveur</span>
                    </button>
                  </div>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}
      </div>

      <ConfirmDialog
        open={!!confirmDelete}
        title={confirmDeleteTarget.type === 'server' ? 'Supprimer ce serveur ?' : 'Supprimer ce projet ?'}
        message={confirmDeleteMessage}
        confirmLabel="Supprimer définitivement"
        danger
        onConfirm={executeConfirmedDelete}
        onCancel={() => setConfirmDelete(null)}
      />

      <ConfirmDialog
        open={!!confirmStopProject}
        title="Arrêter les serveurs de ce projet ?"
        message={(() => {
          const count = (confirmStopProject?.servers || []).filter((server) => server.state === 'running').length;
          return `${count} serveur${count > 1 ? 's' : ''} en cours dans « ${confirmStopProject?.name ?? ''} » ${count > 1 ? 'seront arrêtés' : 'sera arrêté'}. Les autres projets ne sont pas touchés.`;
        })()}
        confirmLabel="Arrêter les serveurs"
        danger
        onConfirm={executeStopProject}
        onCancel={() => setConfirmStopProject(null)}
      />
    </div>
  );
}
