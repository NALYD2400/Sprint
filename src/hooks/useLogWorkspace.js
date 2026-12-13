import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { killPty, listAvailableShells, DEFAULT_WINDOWS_SHELLS } from '../lib/ptyStore';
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
import { useLogDrag } from './useLogDrag';

export function useLogWorkspace({ loading, allServers, activeTab, setActiveTab }) {
  const [openLogIds, setOpenLogIds] = useState(readOpenLogIds);
  const dismissedLogIdsRef = useRef(readDismissedLogIds());
  const [activeLogId, setActiveLogId] = useState(readActiveLogId);
  const [logGroups, setLogGroups] = useState(readLogGroups);
  const [focusedLeafId, setFocusedLeafId] = useState(null);
  const [availableShells, setAvailableShells] = useState(DEFAULT_WINDOWS_SHELLS);
  const [terminalSessions, setTerminalSessions] = useState([]);
  const termSeqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    listAvailableShells().then((shells) => {
      if (!cancelled && shells.length) setAvailableShells(shells);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const allConsoleItems = useMemo(
    () => [...allServers, ...terminalSessions],
    [allServers, terminalSessions],
  );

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
    const nextLayout =
      nextGroup || (nextActive ? createLeaf(nextActive, `single-${nextActive}`) : null);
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

  const commitGroups = useCallback(
    (nextGroups, preferredServerId = null, preferredLeafId = null) => {
      setLogGroups(nextGroups);
      saveLogGroups(nextGroups);
      const targetServerId = preferredServerId || logStateRef.current.activeLogId;
      const group = findGroupForServer(nextGroups, targetServerId);
      const nextLayout =
        group || (targetServerId ? createLeaf(targetServerId, `single-${targetServerId}`) : null);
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
    },
    [],
  );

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
    [commitGroups, ensureOpenLogId, setActiveTab],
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
    [availableShells, setActiveTab],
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
          ? { ...item, state: 'running', exitCode: null, seq: (item.seq || 1) + 1 }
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
        remainingLayout && remainingLeaves.length >= 2
          ? [remainingLayout, ...otherGroups]
          : otherGroups;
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
    [commitGroups, ensureOpenLogId, setActiveTab],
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

  return {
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
  };
}
