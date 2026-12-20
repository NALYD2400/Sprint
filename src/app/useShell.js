import { useCallback, useEffect, useMemo, useState } from 'react';
import { triggerToast } from '../lib/toastBus';
import { loadPrefs, savePrefs, applyPrefs } from '../lib/prefs';
import { APP_VERSION, GITHUB_REPO, isNewerVersion } from '../lib/updates';
import { isTauriEnv, subscribeTauri } from '../lib/tauri';
import { useProjects } from '../hooks/useProjects';
import { useProjectIcons } from '../hooks/useProjectIcons';
import { useLogWorkspace } from '../hooks/useLogWorkspace';
import { usePreviewWorkspace } from '../hooks/usePreviewWorkspace';
import { useAppShortcuts } from '../hooks/useAppShortcuts';

const TRAY_TABS = ['dashboard', 'projects', 'terminal', 'settings', 'browser'];

export function useShell() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [envModalRoot, setEnvModalRoot] = useState(null);
  const [editProjectTarget, setEditProjectTarget] = useState(null);
  const [serverForm, setServerForm] = useState(null);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [settingsSection, setSettingsSection] = useState('interface');

  const { projects, saveProjectChange, reload: reloadProjects, loading } = useProjects();
  const projectIcons = useProjectIcons(projects);

  const allServers = useMemo(
    () =>
      projects.flatMap((project) =>
        (project.servers || []).map((server) => ({
          ...server,
          project,
          projectId: project.id,
          projectName: project.name,
          projectRoot: project.root,
        })),
      ),
    [projects],
  );

  const logs = useLogWorkspace({ loading, allServers, activeTab, setActiveTab });
  const preview = usePreviewWorkspace({ loading, allServers, setActiveTab });
  const { openLogTab } = logs;
  const { openPreviewTab } = preview;

  const updatePrefs = useCallback((patch) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);

  const toggleFavoriteProject = useCallback((projectId) => {
    setPrefs((prev) => {
      const ids = prev.favoriteProjectIds;
      const next = {
        ...prev,
        favoriteProjectIds: ids.includes(projectId)
          ? ids.filter((id) => id !== projectId)
          : [...ids, projectId],
      };
      savePrefs(next);
      return next;
    });
  }, []);

  const reorderProjects = useCallback(
    (sourceId, targetId, position = 'before') => {
      if (!sourceId || !targetId || sourceId === targetId) return;
      const currentProjectIds = projects.map((project) => project.id);
      setPrefs((prev) => {
        const existing = (prev.projectOrder || []).filter((id) => currentProjectIds.includes(id));
        const missing = currentProjectIds.filter((id) => !existing.includes(id));
        const order = [...existing, ...missing];
        const fromIndex = order.indexOf(sourceId);
        if (fromIndex === -1 || !order.includes(targetId)) return prev;
        order.splice(fromIndex, 1);
        const targetIndex = order.indexOf(targetId);
        const insertIndex = position === 'after' ? targetIndex + 1 : targetIndex;
        order.splice(insertIndex, 0, sourceId);

        // Si on glisse un projet vers/hors de la zone favoris, aligne son statut favori
        // pour que le projet atterrisse exactement à l'endroit déposé.
        const favs = prev.favoriteProjectIds || [];
        const sourceFav = favs.includes(sourceId);
        const targetFav = favs.includes(targetId);
        let nextFavs = favs;
        if (sourceFav !== targetFav) {
          nextFavs = targetFav
            ? [...favs, sourceId]
            : favs.filter((id) => id !== sourceId);
        }

        const next = { ...prev, projectOrder: order, favoriteProjectIds: nextFavs };
        savePrefs(next);
        return next;
      });
    },
    [projects],
  );

  useEffect(() => {
    if (!isTauriEnv()) return undefined;
    let disposed = false;
    const subscriptions = [];
    const subscribe = (name, handler) => {
      subscribeTauri(name, handler)
        .then((unsubscribe) => {
          if (disposed) unsubscribe();
          else subscriptions.push(unsubscribe);
        })
        .catch((error) => console.warn('Abonnement tray impossible:', error));
    };
    subscribe('tray-navigate', ({ payload }) => {
      const tab = typeof payload === 'string' ? payload : payload?.tab;
      if (!TRAY_TABS.includes(tab)) return;
      setIsPaletteOpen(false);
      if (payload?.serverId) {
        if (tab === 'browser') {
          openPreviewTab(payload.serverId, {
            navigate: true,
            url: payload.url || null,
            resetUrl: true,
          });
          return;
        }
        if (tab === 'terminal') {
          openLogTab(payload.serverId, { navigate: true });
          return;
        }
      }
      setActiveTab(tab);
    });
    subscribe('tray-action-error', ({ payload }) => {
      triggerToast({ title: 'Action impossible', message: payload, type: 'error' });
    });
    subscribe('shutdown-error', ({ payload }) => {
      triggerToast({ title: 'Fermeture impossible', message: payload, type: 'error' });
    });
    return () => {
      disposed = true;
      subscriptions.forEach((unsubscribe) => unsubscribe());
    };
  }, [openLogTab, openPreviewTab]);

  useEffect(() => {
    applyPrefs(prefs);
    const queries = [
      window.matchMedia('(prefers-color-scheme: light)'),
      window.matchMedia('(prefers-reduced-motion: reduce)'),
    ];
    const onSystemChange = () => applyPrefs(prefs);
    queries.forEach((query) => query.addEventListener('change', onSystemChange));
    return () => queries.forEach((query) => query.removeEventListener('change', onSystemChange));
  }, [prefs]);

  useEffect(() => {
    let cancelled = false;
    fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github.v3+json' },
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        const tag = data?.tag_name ? data.tag_name.replace(/^v/, '') : '';
        if (!cancelled && tag && isNewerVersion(tag, APP_VERSION)) setUpdateAvailable(true);
      })
      .catch((error) => console.warn('Update check at launch failed:', error));
    return () => {
      cancelled = true;
    };
  }, []);

  useAppShortcuts({
    setActiveTab,
    setIsPaletteOpen,
    setIsAddModalOpen,
    setIsHelpOpen,
    setPrefs,
  });

  const activeServersCount = useMemo(
    () =>
      projects.reduce(
        (count, project) =>
          count + (project.servers || []).filter((server) => server.state === 'running').length,
        0,
      ),
    [projects],
  );

  const errorServersCount = useMemo(
    () =>
      projects.reduce(
        (count, project) =>
          count +
          (project.servers || []).filter(
            (server) =>
              server.state === 'error' ||
              (server.state !== 'running' && server.state !== 'starting' && Boolean(server.lastExitReason)),
          ).length,
        0,
      ),
    [projects],
  );

  const handleOpenTerminal = useCallback(
    (serverId) => {
      openLogTab(serverId, { navigate: true });
    },
    [openLogTab],
  );

  const handleOpenBrowser = useCallback(
    (serverId, url) => {
      openPreviewTab(serverId, { navigate: true, url: url || null, resetUrl: true });
    },
    [openPreviewTab],
  );

  const handleAddProject = useCallback(
    (project) => saveProjectChange({ type: 'addProject', project }),
    [saveProjectChange],
  );

  return {
    activeTab,
    setActiveTab,
    isAddModalOpen,
    setIsAddModalOpen,
    isPaletteOpen,
    setIsPaletteOpen,
    isUpdateModalOpen,
    setIsUpdateModalOpen,
    updateAvailable,
    envModalRoot,
    setEnvModalRoot,
    editProjectTarget,
    setEditProjectTarget,
    serverForm,
    setServerForm,
    allServers,
    ...logs,
    ...preview,
    isHelpOpen,
    setIsHelpOpen,
    prefs,
    updatePrefs,
    toggleFavoriteProject,
    reorderProjects,
    settingsSection,
    setSettingsSection,
    projects,
    projectIcons,
    saveProjectChange,
    reloadProjects,
    loading,
    activeServersCount,
    errorServersCount,
    handleOpenTerminal,
    handleOpenBrowser,
    handleAddProject,
    appVersion: APP_VERSION,
  };
}
