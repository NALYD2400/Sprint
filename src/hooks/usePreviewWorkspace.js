import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isServerLive } from '../lib/logTabs';
import {
  initialPreviewSelection,
  readDismissedTabs,
  readOpenTabs,
  saveDismissedTabs,
  saveOpenTabs,
  syncPreviewTabs,
} from '../screens/preview/previewTabs';
import { loadPreviewPrefs } from '../screens/preview/previewPrefs';

export function usePreviewWorkspace({ loading, allServers, setActiveTab }) {
  const [openPreviewIds, setOpenPreviewIds] = useState([]);
  const dismissedPreviewIdsRef = useRef(readDismissedTabs());
  const previewInitializedRef = useRef(false);
  const [activePreviewId, setActivePreviewId] = useState(null);
  const [browserTarget, setBrowserTarget] = useState({ serverId: null, url: null, seq: 0 });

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

  const openPreviewTab = useCallback(
    (serverId, { navigate = true, url, resetUrl = false } = {}) => {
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
    },
    [setActiveTab],
  );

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
    () =>
      setBrowserTarget((prev) =>
        prev.serverId || prev.url ? { serverId: null, url: null, seq: prev.seq } : prev,
      ),
    [],
  );

  return {
    previewServers,
    openPreviewIds,
    openPreviewServers,
    activePreviewId,
    openPreviewTab,
    closePreviewTab,
    browserTarget,
    consumeBrowserTarget,
  };
}
