import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  canDropOnRoot,
  computeLeafRects,
  findLeafByServer,
  getPossibleDropZones,
  simulateDrop,
} from '../lib/logLayout';

const DRAG_THRESHOLD_PX = 6;
const EDGE_ZONE_RATIO = 0.28;
const ROOT_EDGE_PX = 24;

function previewRectForTarget(currentLayout, payload, target) {
  const nextLayout = simulateDrop(currentLayout, payload, target);
  const movedLeaf = findLeafByServer(nextLayout, payload.server.id);
  if (!movedLeaf) return { x: 0, y: 0, w: 1, h: 1 };
  const rects = computeLeafRects(nextLayout);
  return rects[movedLeaf.id] || { x: 0, y: 0, w: 1, h: 1 };
}

function resolveDropTarget(clientX, clientY, payload, currentLayout) {
  const workspaceEl = document.querySelector('.terminal-workspace');
  const wsRect = workspaceEl?.getBoundingClientRect() || null;

  if (
    wsRect &&
    clientX >= wsRect.left &&
    clientX <= wsRect.right &&
    clientY >= wsRect.top &&
    clientY <= wsRect.bottom
  ) {
    const outerEdges = [
      ['left', clientX - wsRect.left],
      ['right', wsRect.right - clientX],
      ['top', clientY - wsRect.top],
      ['bottom', wsRect.bottom - clientY],
    ]
      .filter(([, dist]) => dist <= ROOT_EDGE_PX)
      .sort((a, b) => a[1] - b[1]);

    for (const [edge] of outerEdges) {
      if (canDropOnRoot(currentLayout, payload, edge, wsRect)) {
        const target = { kind: 'root', zone: edge, possibleZones: [edge] };
        return {
          ...target,
          previewRect: previewRectForTarget(currentLayout, payload, target),
        };
      }
    }
  }

  const leafNodes = document.querySelectorAll('[data-log-drop-leaf]');
  for (const el of leafNodes) {
    const rect = el.getBoundingClientRect();
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      const leafId = el.getAttribute('data-log-drop-leaf');
      if (!leafId) continue;

      const possibleZones = getPossibleDropZones(currentLayout, payload, leafId, wsRect);
      if (!possibleZones.length) return null;

      const rx = (clientX - rect.left) / Math.max(1, rect.width);
      const ry = (clientY - rect.top) / Math.max(1, rect.height);
      const edgeDistances = [
        ['left', rx],
        ['right', 1 - rx],
        ['top', ry],
        ['bottom', 1 - ry],
      ].filter(([edge]) => possibleZones.includes(edge));
      edgeDistances.sort((a, b) => a[1] - b[1]);

      let zone = 'center';
      if (edgeDistances.length && edgeDistances[0][1] < EDGE_ZONE_RATIO) {
        zone = edgeDistances[0][0];
      } else if (possibleZones.includes('center')) {
        zone = 'center';
      } else {
        zone = edgeDistances[0]?.[0] || possibleZones[0];
      }

      const target = { kind: 'leaf', leafId, zone, possibleZones };
      return {
        ...target,
        previewRect: previewRectForTarget(currentLayout, payload, target),
      };
    }
  }

  const emptyEl = document.querySelector('[data-log-empty-drop]');
  if (emptyEl) {
    const rect = emptyEl.getBoundingClientRect();
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      return {
        kind: 'empty',
        zone: 'center',
        possibleZones: ['center'],
        previewRect: { x: 0, y: 0, w: 1, h: 1 },
      };
    }
  }

  return null;
}

function sameDropTarget(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const pa = a.previewRect;
  const pb = b.previewRect;
  return (
    a.kind === b.kind &&
    a.leafId === b.leafId &&
    a.zone === b.zone &&
    (a.possibleZones?.join(',') || '') === (b.possibleZones?.join(',') || '') &&
    pa?.x === pb?.x &&
    pa?.y === pb?.y &&
    pa?.w === pb?.w &&
    pa?.h === pb?.h
  );
}

export function useLogDrag({ activeTab, logLayout, onEnterTerminalView, onDropTarget }) {
  const [dragState, setDragState] = useState(null);
  const ghostRef = useRef(null);
  const pointerPosRef = useRef({ x: 0, y: 0 });
  const sessionRef = useRef(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef(null);
  const callbacksRef = useRef({ activeTab, logLayout, onEnterTerminalView, onDropTarget });
  callbacksRef.current = { activeTab, logLayout, onEnterTerminalView, onDropTarget };

  const positionGhost = useCallback((x, y) => {
    const el = ghostRef.current;
    if (!el) return;
    const zoom = Number(getComputedStyle(document.documentElement).zoom) || 1;
    const maxLeft = Math.max(8, window.innerWidth / zoom - el.offsetWidth - 8);
    const maxTop = Math.max(8, window.innerHeight / zoom - el.offsetHeight - 8);
    const left = Math.min(x / zoom + 8, maxLeft);
    const top = Math.min(y / zoom + 8, maxTop);
    el.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }, []);

  useLayoutEffect(() => {
    if (dragState?.active) {
      positionGhost(pointerPosRef.current.x, pointerPosRef.current.y);
    }
  }, [dragState, positionGhost]);

  const cleanup = useCallback(() => {
    document.body.classList.remove('is-dragging-terminal');
    sessionRef.current = null;
    setDragState(null);
  }, []);

  useEffect(
    () => () => {
      document.body.classList.remove('is-dragging-terminal');
      clearTimeout(suppressTimerRef.current);
    },
    [],
  );

  const consumeSuppressedClick = useCallback(() => {
    if (!suppressClickRef.current) return false;
    suppressClickRef.current = false;
    clearTimeout(suppressTimerRef.current);
    return true;
  }, []);

  const startLogDrag = useCallback(
    (payload, event) => {
      if (event.button !== 0 || !payload?.server) return;
      if (
        payload.kind === 'pane' &&
        event.target?.closest?.('button, select, input, textarea, a')
      ) {
        return;
      }

      const startX = event.clientX;
      const startY = event.clientY;
      pointerPosRef.current = { x: startX, y: startY };
      sessionRef.current = {
        payload,
        startX,
        startY,
        active: false,
        target: null,
      };

      const onPointerMove = (moveEvent) => {
        const session = sessionRef.current;
        if (!session) return;

        pointerPosRef.current = { x: moveEvent.clientX, y: moveEvent.clientY };

        let activatedNow = false;
        if (!session.active) {
          const distance = Math.hypot(
            moveEvent.clientX - session.startX,
            moveEvent.clientY - session.startY,
          );
          if (distance < DRAG_THRESHOLD_PX) return;
          session.active = true;
          activatedNow = true;
          document.body.classList.add('is-dragging-terminal');
        }

        positionGhost(moveEvent.clientX, moveEvent.clientY);

        const { activeTab: tab, onEnterTerminalView: enterLogs } = callbacksRef.current;
        if (tab !== 'terminal' && session.payload.kind === 'server') {
          const mainEl = document.getElementById('main-content');
          const mainRect = mainEl?.getBoundingClientRect();
          if (mainRect && moveEvent.clientX >= mainRect.left) {
            enterLogs?.();
          }
        }

        const nextTarget = resolveDropTarget(
          moveEvent.clientX,
          moveEvent.clientY,
          session.payload,
          callbacksRef.current.logLayout,
        );
        if (activatedNow || !sameDropTarget(session.target, nextTarget)) {
          session.target = nextTarget;
          setDragState({
            active: true,
            payload: session.payload,
            target: nextTarget,
          });
        }
      };

      const finish = (applyDrop) => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);

        const session = sessionRef.current;
        if (session?.active) {
          suppressClickRef.current = true;
          clearTimeout(suppressTimerRef.current);
          suppressTimerRef.current = setTimeout(() => {
            suppressClickRef.current = false;
          }, 120);

          if (applyDrop && session.target) {
            callbacksRef.current.onDropTarget?.(session.payload, session.target);
          }
        }
        cleanup();
      };

      const onPointerUp = () => finish(true);
      const onPointerCancel = () => finish(false);

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
    },
    [cleanup, positionGhost],
  );

  return { dragState, ghostRef, startLogDrag, consumeSuppressedClick };
}
