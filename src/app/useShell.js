import { useProjectIcons } from '../hooks/useProjectIcons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { triggerToast } from '../lib/toastBus';
import { loadPrefs, savePrefs, applyPrefs } from '../lib/prefs';
import { NAV_ITEMS } from '../lib/navigation';
import { APP_VERSION, GITHUB_REPO, isNewerVersion } from '../lib/updates';
import { isTauriEnv, subscribeTauri } from '../lib/tauri';
import { killPty, listAvailableShells, DEFAULT_WINDOWS_SHELLS } from '../lib/ptyStore';
import { useProjects } from '../hooks/useProjects';
import {
  isServerLive,
  readActiveLogId,
  readDismissedLogIds,
  readOpenLogIds,
  saveActiveLogId,
  saveDismissedLogIds,
  saveOpenLogIds,
  syncLogTabs,
} from '../lib/logTabs';
import {
  collectLeaves,
  createLeaf,
  findGroupForServer,
  findLeaf,
  findLeafByServer,
  readLogGroups,
  removeLeaf,
  removeServerFromGroups,
  replaceLeafServer,
  sanitizeLogGroups,
  saveLogGroups,
  simulateDrop,
  updateSplitRatio,
} from '../lib/logLayout';
import { useLogDrag } from '../hooks/useLogDrag';
import {
  initialPreviewSelection,
  readDismissedTabs,
  readOpenTabs,
  saveDismissedTabs,
  saveOpenTabs,
  syncPreviewTabs,
} from '../screens/preview/previewTabs';
import { loadPreviewPrefs } from '../screens/preview/previewPrefs';

const TRAY_TABS = ['dashboard', 'projects', 'terminal', 'settings', 'browser'];

function isTyping(target) {
  return !!target && (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}

export function useShell() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [envModalRoot, setEnvModalRoot] = useState(null);
  const [editProjectTarget, setEditProjectTarget] = useState(null);
  const [serverForm, setServerForm] = useState(null);
  const [openLogIds, setOpenLogIds] = useState(readOpenLogIds);
  const dismissedLogIdsRef = useRef(readDismissedLogIds());
  const [activeLogId, setActiveLogId] = useState(readActiveLogId);
  const [logGroups, setLogGroups] = useState(readLogGroups);
  const [focusedLeafId, setFocusedLeafId] = useState(null);
  const [openPreviewIds, setOpenPreviewIds] = useState([]);
  const dismissedPreviewIdsRef = useRef(readDismissedTabs());
  const previewInitializedRef = useRef(false);
  const [activePreviewId, setActivePreviewId] = useState(null);
  const [browserTarget, setBrowserTarget] = useState({ serverId: null, url: null, seq: 0 });
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [settingsSection, setSettingsSection] = useState('appearance');
  const [availableShells, setAvailableShells] = useState(DEFAULT_WINDOWS_SHELLS);
  const [terminalSessions, setTerminalSessions] = useState([]);
  const termSeqRef = useRef(0);

  const { projects, saveProjectChange, reload: reloadProjects, loading } = useProjects();
  const projectIcons = useProjectIcons(projects);

  useEffect(() => {
    let cancelled = false;
    listAvailableShells().then((shells) => {
      if (!cancelled && shells.length) setAvailableShells(shells);
    });
    return () => {
      cancelled = true;
    };
  }, []);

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

  const allConsoleItems = useMemo(
    () => [...allServers, ...terminalSessions],
    [allServers, terminalSessions],
  );

  const previewServers = useMemo(
    () =>
      allServers
        .filter((server) => server.port > 0)
        .map((server) => ({
          ...server,
          url: server.url || `http://localhost:${server.port}`,
        })),
    [allServers],
  );

  const previewStateRef = useRef({
    previewServers,
    openPreviewIds,
    activePreviewId,
    browserTarget,
  });
  previewStateRef.current = {
    previewServers,
    openPreviewIds,
    activePreviewId,
    browserTarget,
  };

  const activeLogGroup = useMemo(
    () => findGroupForServer(logGroups, activeLogId),
    [logGroups, activeLogId],
  );

  const logLayout = useMemo(() => {
    if (activeLogGroup) return activeLogGroup;
    return activeLogId ? createLeaf(activeLogId, `single-${activeLogId}`) : null;
  }, [activeLogGroup, activeLogId]);

  const logStateRef = useRef({
    allServers: allConsoleItems,
    openLogIds,
    activeLogId,
    logGroups,
    activeLogGroup,
    logLayout,
    focusedLeafId,
  });
  logStateRef.current = {
    allServers: allConsoleItems,
    openLogIds,
    activeLogId,
    logGroups,
    activeLogGroup,
    logLayout,
    focusedLeafId,
  };

  useEffect(() => {
    if (loading) return;
    const liveIds = new Set(allServers.filter(isServerLive).map((item) => item.id));
    let dismissedChanged = false;
    for (const id of dismissedLogIdsRef.current) {
      if (!liveIds.has(id)) {
        dismissedLogIdsRef.current.delete(id);
        dismissedChanged = true;
      }
    }
    if (dismissedChanged) saveDismissedLogIds(dismissedLogIdsRef.current);

    const nextOpen = syncLogTabs(openLogIds, allConsoleItems, dismissedLogIdsRef.current);
    const openChanged =
      nextOpen.length !== openLogIds.length ||
      nextOpen.some((id, index) => id !== openLogIds[index]);
    if (openChanged) {
      setOpenLogIds(nextOpen);
      saveOpenLogIds(nextOpen);
    }

    const validLayoutIds = new Set(nextOpen);
    const nextGroups = sanitizeLogGroups(logGroups, validLayoutIds);
    if (JSON.stringify(nextGroups) !== JSON.stringify(logGroups)) {
      setLogGroups(nextGroups);
      saveLogGroups(nextGroups);
    }

    const nextActive = nextOpen.includes(activeLogId) ? activeLogId : nextOpen[0] || null;
    if (nextActive !== activeLogId) {
      setActiveLogId(nextActive);
      saveActiveLogId(nextActive);
    }

    const nextGroup = findGroupForServer(nextGroups, nextActive);
    const nextLayout = nextGroup || (nextActive ? createLeaf(nextActive, `single-${nextActive}`) : null);
    const currentFocused = findLeaf(nextLayout, focusedLeafId);
    const nextFocused =
      currentFocused ||
      findLeafByServer(nextLayout, nextActive) ||
      collectLeaves(nextLayout)[0] ||
      null;
    const nextFocusedId = nextFocused?.id || null;
    if (nextFocusedId !== focusedLeafId) {
      setFocusedLeafId(nextFocusedId);
    }
  }, [loading, allServers, allConsoleItems, openLogIds, activeLogId, logGroups, focusedLeafId]);

  const commitGroups = useCallback((nextGroups, preferredServerId = null, preferredLeafId = null) => {
    setLogGroups(nextGroups);
    saveLogGroups(nextGroups);
    const targetServerId = preferredServerId || logStateRef.current.activeLogId;
    const group = findGroupForServer(nextGroups, targetServerId);
    const nextLayout = group || (targetServerId ? createLeaf(targetServerId, `single-${targetServerId}`) : null);
    const leaves = collectLeaves(nextLayout);
    const targetLeaf =
      (preferredLeafId && findLeaf(nextLayout, preferredLeafId)) ||
      (preferredServerId && findLeafByServer(nextLayout, preferredServerId)) ||
      leaves[0] ||
      null;
    setFocusedLeafId(targetLeaf?.id || null);
    const nextActive = targetLeaf?.serverId || targetServerId || null;
    setActiveLogId(nextActive);
    saveActiveLogId(nextActive);
  }, []);

  const ensureOpenLogId = useCallback((serverId) => {
    if (!serverId) return;
    if (dismissedLogIdsRef.current.delete(serverId)) {
      saveDismissedLogIds(dismissedLogIdsRef.current);
    }
    const state = logStateRef.current;
    if (!state.openLogIds.includes(serverId)) {
      const nextOpen = [...state.openLogIds, serverId];
      setOpenLogIds(nextOpen);
      saveOpenLogIds(nextOpen);
    }
  }, []);

  const openLogTab = useCallback(
    (serverId, { navigate = true, leafId = null } = {}) => {
      if (!serverId) {
        if (navigate) setActiveTab('terminal');
        return;
      }
      ensureOpenLogId(serverId);
      const state = logStateRef.current;
      if (leafId && state.activeLogGroup) {
        const cleanedGroups = removeServerFromGroups(
          state.logGroups.filter((group) => group !== state.activeLogGroup),
          serverId,
        );
        const updatedGroup = replaceLeafServer(state.activeLogGroup, leafId, serverId);
        const nextGroups = [updatedGroup, ...cleanedGroups];
        commitGroups(nextGroups, serverId, leafId);
      } else {
        const group = findGroupForServer(state.logGroups, serverId);
        const leaf = group ? findLeafByServer(group, serverId) : null;
        setActiveLogId(serverId);
        saveActiveLogId(serverId);
        setFocusedLeafId(leaf?.id || `single-${serverId}`);
      }
      if (navigate) setActiveTab('terminal');
    },
    [commitGroups, ensureOpenLogId],
  );

  const closeLogTab = useCallback(
    (serverId) => {
      const state = logStateRef.current;
      const target = state.allServers.find((server) => server.id === serverId);
      if (target?.kind === 'pty' || String(serverId).startsWith('term:')) {
        killPty(serverId);
        setTerminalSessions((prev) => prev.filter((item) => item.id !== serverId));
      } else if (isServerLive(target)) {
        dismissedLogIdsRef.current.add(serverId);
        saveDismissedLogIds(dismissedLogIdsRef.current);
      }
      const closedIndex = state.openLogIds.indexOf(serverId);
      const remaining = state.openLogIds.filter((id) => id !== serverId);
      setOpenLogIds(remaining);
      saveOpenLogIds(remaining);

      const nextGroups = removeServerFromGroups(state.logGroups, serverId);
      const nextActive =
        state.activeLogId === serverId
          ? remaining[Math.max(0, closedIndex - 1)] || remaining[0] || null
          : state.activeLogId;
      commitGroups(nextGroups, nextActive);
    },
    [commitGroups],
  );

  const openWindowsTerminal = useCallback(
    ({ shellId, cwd, project = null, navigate = true } = {}) => {
      const profile =
        availableShells.find((item) => item.id === shellId) ||
        availableShells[0] ||
        DEFAULT_WINDOWS_SHELLS[0];
      const sessionId = `term:${++termSeqRef.current}`;
      const resolvedCwd = cwd || project?.root || '';
      const folderLabel = resolvedCwd ? resolvedCwd.split(/[/\\]/).filter(Boolean).pop() : '';
      const session = {
        id: sessionId,
        kind: 'pty',
        shellId: profile.id,
        shellLabel: profile.label,
        name: profile.label,
        projectId: project?.id || '__windows__',
        projectName: project?.name || folderLabel || 'Terminal Windows',
        projectRoot: resolvedCwd,
        project: project || { framework: 'terminal', color: 'var(--accent-readable)' },
        cwd: resolvedCwd,
        port: 0,
        state: 'running',
        exitCode: null,
        seq: 1,
        spawnedOnce: false,
      };
      setTerminalSessions((prev) => [...prev, session]);
      const nextOpen = [...logStateRef.current.openLogIds, sessionId];
      setOpenLogIds(nextOpen);
      saveOpenLogIds(nextOpen);
      setActiveLogId(sessionId);
      saveActiveLogId(sessionId);
      setFocusedLeafId(`single-${sessionId}`);
      if (navigate) setActiveTab('terminal');
      return sessionId;
    },
    [availableShells],
  );

  const updateTerminalSessionStatus = useCallback((sessionId, state, exitCode = null) => {
    setTerminalSessions((prev) =>
      prev.map((item) => (item.id === sessionId ? { ...item, state, exitCode } : item)),
    );
  }, []);

  const restartWindowsTerminal = useCallback((sessionId) => {
    killPty(sessionId);
    setTerminalSessions((prev) =>
      prev.map((item) =>
        item.id === sessionId
          ? { ...item, state: 'running', exitCode: null, spawnedOnce: false, seq: (item.seq || 1) + 1 }
          : item,
      ),
    );
  }, []);

  const focusLogLeaf = useCallback((leafId) => {
    const state = logStateRef.current;
    const leaf = findLeaf(state.logLayout, leafId);
    if (!leaf) return;
    setFocusedLeafId(leaf.id);
    if (leaf.serverId !== state.activeLogId) {
      setActiveLogId(leaf.serverId);
      saveActiveLogId(leaf.serverId);
    }
  }, []);

  const detachLogPane = useCallback(
    (leafId) => {
      const state = logStateRef.current;
      if (!state.activeLogGroup) return;
      const remainingLayout = removeLeaf(state.activeLogGroup, leafId);
      const remainingLeaves = collectLeaves(remainingLayout);
      const otherGroups = state.logGroups.filter((group) => group !== state.activeLogGroup);
      const nextGroups =
        remainingLayout && remainingLeaves.length >= 2 ? [remainingLayout, ...otherGroups] : otherGroups;
      const nextActive = remainingLeaves[0]?.serverId || state.activeLogId;
      commitGroups(nextGroups, nextActive, remainingLeaves[0]?.id || null);
    },
    [commitGroups],
  );

  const unmergeLogPanes = useCallback(() => {
    const state = logStateRef.current;
    const targetGroup = state.activeLogGroup || state.logGroups[0];
    if (!targetGroup) return;
    const nextGroups = state.logGroups.filter((group) => group !== targetGroup);
    commitGroups(nextGroups, state.activeLogId);
  }, [commitGroups]);

  const resizeLogSplit = useCallback((splitId, ratio) => {
    setLogGroups((prev) => {
      let changed = false;
      const next = prev.map((group) => {
        const updated = updateSplitRatio(group, splitId, ratio);
        if (updated !== group) changed = true;
        return updated;
      });
      if (changed) saveLogGroups(next);
      return changed ? next : prev;
    });
  }, []);

  const handleDropLogTarget = useCallback(
    (payload, target) => {
      const serverId = payload?.server?.id;
      if (!serverId || !target) return;
      ensureOpenLogId(serverId);
      const state = logStateRef.current;

      if (target.kind === 'empty') {
        setActiveLogId(serverId);
        saveActiveLogId(serverId);
        const group = findGroupForServer(state.logGroups, serverId);
        const leaf = group ? findLeafByServer(group, serverId) : null;
        setFocusedLeafId(leaf?.id || `single-${serverId}`);
        setActiveTab('terminal');
        return;
      }

      if ((target.kind === 'leaf' || target.kind === 'root') && state.logLayout) {
        const otherGroups =
          payload.kind === 'server'
            ? removeServerFromGroups(
                state.logGroups.filter((group) => group !== state.activeLogGroup),
                serverId,
              )
            : state.logGroups.filter((group) => group !== state.activeLogGroup);

        const nextLayout = simulateDrop(state.logLayout, payload, target);

        const nextGroups =
          nextLayout && collectLeaves(nextLayout).length >= 2
            ? [nextLayout, ...otherGroups]
            : otherGroups;
        commitGroups(nextGroups, serverId);
        setActiveTab('terminal');
      }
    },
    [commitGroups, ensureOpenLogId],
  );

  const {
    dragState: logDrag,
    ghostRef: logDragGhostRef,
    startLogDrag,
    consumeSuppressedClick: consumeLogDragClick,
  } = useLogDrag({
    activeTab,
    logLayout,
    onEnterTerminalView: () => setActiveTab('terminal'),
    onDropTarget: handleDropLogTarget,
  });

  const openLogServers = useMemo(
    () =>
      openLogIds
        .map((id) => allConsoleItems.find((server) => server.id === id))
        .filter(Boolean),
    [openLogIds, allConsoleItems],
  );

  const logPaneNumbersByServerId = useMemo(() => {
    const map = {};
    collectLeaves(logLayout).forEach((leaf, index) => {
      map[leaf.serverId] = index + 1;
    });
    return map;
  }, [logLayout]);

  useEffect(() => {
    if (loading) return;
    const runningIds = new Set(
      previewServers.filter((item) => item.state === 'running').map((item) => item.id),
    );
    let dismissedChanged = false;
    for (const id of dismissedPreviewIdsRef.current) {
      if (!runningIds.has(id)) {
        dismissedPreviewIdsRef.current.delete(id);
        dismissedChanged = true;
      }
    }
    if (dismissedChanged) saveDismissedTabs(dismissedPreviewIdsRef.current);

    if (!previewInitializedRef.current) {
      previewInitializedRef.current = true;
      const savedPreview = loadPreviewPrefs();
      const init = initialPreviewSelection(previewServers, {
        initialServerId: previewStateRef.current.browserTarget.serverId,
        savedServerId: savedPreview.serverId,
        savedOpenIds: readOpenTabs(),
        dismissed: dismissedPreviewIdsRef.current,
      });
      setOpenPreviewIds(init.openIds);
      saveOpenTabs(init.openIds);
      setActivePreviewId(init.serverId);
      return;
    }

    const nextOpen = syncPreviewTabs(
      openPreviewIds,
      previewServers,
      dismissedPreviewIdsRef.current,
    );
    const openChanged =
      nextOpen.length !== openPreviewIds.length ||
      nextOpen.some((id, index) => id !== openPreviewIds[index]);
    if (openChanged) {
      setOpenPreviewIds(nextOpen);
      saveOpenTabs(nextOpen);
    }

    const activeValid =
      activePreviewId &&
      nextOpen.includes(activePreviewId) &&
      previewServers.some((item) => item.id === activePreviewId);
    if (!activeValid) {
      const nextActive =
        [...nextOpen].reverse().find((id) => previewServers.some((item) => item.id === id)) ||
        null;
      if (nextActive !== activePreviewId) setActivePreviewId(nextActive);
    }
  }, [loading, previewServers, openPreviewIds, activePreviewId]);

  const openPreviewTab = useCallback((serverId, { navigate = true, url, resetUrl = false } = {}) => {
    const state = previewStateRef.current;
    if (!serverId) {
      if (navigate) setActiveTab('browser');
      return;
    }
    if (!state.previewServers.some((item) => item.id === serverId)) return;
    if (dismissedPreviewIdsRef.current.delete(serverId)) {
      saveDismissedTabs(dismissedPreviewIdsRef.current);
    }
    const nextOpen = state.openPreviewIds.includes(serverId)
      ? state.openPreviewIds
      : [...state.openPreviewIds, serverId];
    if (nextOpen !== state.openPreviewIds) {
      setOpenPreviewIds(nextOpen);
      saveOpenTabs(nextOpen);
    }
    setActivePreviewId(serverId);
    if (resetUrl || url) {
      setBrowserTarget((prev) => ({ serverId, url: url || null, seq: prev.seq + 1 }));
    }
    if (navigate) setActiveTab('browser');
  }, []);

  const closePreviewTab = useCallback((serverId) => {
    const state = previewStateRef.current;
    if (state.previewServers.some((item) => item.id === serverId && isServerLive(item))) {
      dismissedPreviewIdsRef.current.add(serverId);
      saveDismissedTabs(dismissedPreviewIdsRef.current);
    }
    const closedIndex = state.openPreviewIds.indexOf(serverId);
    const remaining = state.openPreviewIds.filter(
      (id) => id !== serverId && state.previewServers.some((item) => item.id === id),
    );
    setOpenPreviewIds(remaining);
    saveOpenTabs(remaining);
    if (serverId === state.activePreviewId) {
      const next = remaining[Math.max(0, closedIndex - 1)] || remaining[0] || null;
      setActivePreviewId(next);
    }
  }, []);

  const openPreviewServers = useMemo(
    () =>
      openPreviewIds
        .map((id) => previewServers.find((server) => server.id === id))
        .filter(Boolean),
    [openPreviewIds, previewServers],
  );

  const consumeBrowserTarget = useCallback(
    () => setBrowserTarget((prev) => (prev.serverId || prev.url ? { serverId: null, url: null, seq: prev.seq } : prev)),
    [],
  );

  const updatePrefs = (patch) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePrefs(next);
      return next;
    });
  };

  const toggleFavoriteProject = (projectId) => {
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
  };

  useEffect(() => {
    if (!isTauriEnv()) return undefined;
    let disposed = false;
    const subscriptions = [];
    const subscribe = (name, handler) => {
      subscribeTauri(name, handler).then((unsubscribe) => {
        if (disposed) unsubscribe();
        else subscriptions.push(unsubscribe);
      }).catch((error) => console.warn('Abonnement tray impossible:', error));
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
          openLogTab(payload.serverId, { navigate: true, pane: 1 });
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

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      const inPty = Boolean(event.target?.closest?.('.win-terminal-host'));
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (mod && key === 'k' && !inPty) {
        event.preventDefault();
        setIsPaletteOpen((prev) => !prev);
        return;
      }
      if (mod && /^[1-5]$/.test(event.key)) {
        event.preventDefault();
        const target = NAV_ITEMS.find((item) => item.key === event.key);
        if (target) setActiveTab(target.id);
        return;
      }
      if (mod && event.key === ',') {
        event.preventDefault();
        setActiveTab('settings');
        return;
      }
      if (mod && key === 'n' && !isTyping(event.target) && !inPty) {
        event.preventDefault();
        setIsAddModalOpen(true);
        return;
      }
      if (mod && key === 'b' && !inPty) {
        event.preventDefault();
        setPrefs((prev) => {
          const next = { ...prev, sidebarCollapsed: !prev.sidebarCollapsed };
          savePrefs(next);
          return next;
        });
        return;
      }
      if ((event.key === '?' || event.key === 'F1') && !isTyping(event.target) && !inPty && !mod) {
        event.preventDefault();
        setIsHelpOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const activeServersCount = projects.reduce(
    (count, project) => count + (project.servers || []).filter((server) => server.state === 'running').length,
    0,
  );

  const handleOpenTerminal = useCallback(
    (serverId) => {
      openLogTab(serverId, { navigate: true, pane: 1 });
    },
    [openLogTab],
  );
  const handleOpenBrowser = useCallback(
    (serverId, url) => {
      openPreviewTab(serverId, { navigate: true, url: url || null, resetUrl: true });
    },
    [openPreviewTab],
  );
  const handleAddProject = (project) => saveProjectChange({ type: 'addProject', project });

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
    allConsoleItems,
    availableShells,
    openLogIds,
    openLogServers,
    activeLogId,
    logGroups,
    logLayout,
    focusedLeafId,
    logPaneNumbersByServerId,
    logDrag,
    logDragGhostRef,
    startLogDrag,
    consumeLogDragClick,
    focusLogLeaf,
    openLogTab,
    closeLogTab,
    openWindowsTerminal,
    updateTerminalSessionStatus,
    restartWindowsTerminal,
    detachLogPane,
    unmergeLogPanes,
    resizeLogSplit,
    previewServers,
    openPreviewIds,
    openPreviewServers,
    activePreviewId,
    openPreviewTab,
    closePreviewTab,
    browserTarget,
    consumeBrowserTarget,
    isHelpOpen,
    setIsHelpOpen,
    prefs,
    updatePrefs,
    toggleFavoriteProject,
    settingsSection,
    setSettingsSection,
    projects,
    projectIcons,
    saveProjectChange,
    reloadProjects,
    loading,
    activeServersCount,
    handleOpenTerminal,
    handleOpenBrowser,
    handleAddProject,
    appVersion: APP_VERSION,
  };
}
