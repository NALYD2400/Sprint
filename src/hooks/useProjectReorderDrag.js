import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GripVertical } from 'lucide-react';

const DRAG_THRESHOLD_PX = 6;

/**
 * Glisser-déposer basé sur Pointer Events (compatible Tauri 2 WebView2,
 * contrairement à HTML5 draggable intercepté par le gestionnaire de fichiers natif).
 */
export function useProjectReorderDrag({ enabled = true, itemSelector, onReorder }) {
  const [drag, setDrag] = useState(null);
  const stateRef = useRef({
    pending: null,
    active: null,
    suppressClickUntil: 0,
  });
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;

  const findDropTarget = useCallback(
    (clientY, sourceProjectId) => {
      const nodes = [...document.querySelectorAll(itemSelector)];
      let best = null;
      let bestDistance = Infinity;
      for (const node of nodes) {
        const pid = node.getAttribute('data-project-id');
        if (!pid) continue;
        const rect = node.getBoundingClientRect();
        const mid = rect.top + rect.height / 2;
        const inside = clientY >= rect.top && clientY <= rect.bottom;
        const distance = inside ? 0 : Math.min(Math.abs(clientY - rect.top), Math.abs(clientY - rect.bottom));
        if (distance < bestDistance) {
          bestDistance = distance;
          best = {
            projectId: pid,
            position: clientY < mid ? 'before' : 'after',
          };
        }
      }
      if (!best || best.projectId === sourceProjectId) return null;
      return best;
    },
    [itemSelector],
  );

  const cleanup = useCallback(() => {
    stateRef.current.pending = null;
    stateRef.current.active = null;
    document.body.classList.remove('is-reordering-projects');
    setDrag(null);
  }, []);

  useEffect(() => {
    const handlePointerMove = (event) => {
      const { pending, active } = stateRef.current;
      if (!pending && !active) return;

      let current = active;
      if (!current && pending) {
        const dx = event.clientX - pending.startX;
        const dy = event.clientY - pending.startY;
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        current = {
          projectId: pending.projectId,
          label: pending.label,
          x: event.clientX,
          y: event.clientY,
          target: null,
        };
        stateRef.current.pending = null;
        stateRef.current.active = current;
        document.body.classList.add('is-reordering-projects');
      }

      if (!current) return;

      // Auto-scroll doux du conteneur principal près des bords haut/bas.
      const scroller = document.getElementById('main-content');
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        if (event.clientY < rect.top + 56) {
          scroller.scrollTop -= 12;
        } else if (event.clientY > rect.bottom - 56) {
          scroller.scrollTop += 12;
        }
      }

      const target = findDropTarget(event.clientY, current.projectId);
      const next = {
        ...current,
        x: event.clientX,
        y: event.clientY,
        target,
      };
      stateRef.current.active = next;
      setDrag(next);
    };

    const handlePointerUp = () => {
      const { active } = stateRef.current;
      if (active) {
        stateRef.current.suppressClickUntil = performance.now() + 120;
        if (active.target && active.target.projectId !== active.projectId) {
          onReorderRef.current?.(
            active.projectId,
            active.target.projectId,
            active.target.position,
          );
        }
      }
      cleanup();
    };

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && (stateRef.current.active || stateRef.current.pending)) {
        event.preventDefault();
        cleanup();
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', cleanup);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', cleanup);
      window.removeEventListener('keydown', handleKeyDown);
      document.body.classList.remove('is-reordering-projects');
    };
  }, [cleanup, findDropTarget]);

  const startDrag = useCallback(
    (event, { projectId, label }) => {
      if (!enabled || event.button !== 0) return;
      stateRef.current.pending = {
        projectId,
        label,
        startX: event.clientX,
        startY: event.clientY,
      };
    },
    [enabled],
  );

  const shouldIgnoreClick = useCallback(
    () => performance.now() < stateRef.current.suppressClickUntil,
    [],
  );

  return { drag, startDrag, shouldIgnoreClick };
}

export function ProjectDragGhost({ drag }) {
  if (!drag) return null;
  return createPortal(
    React.createElement(
      'div',
      {
        className: 'project-drag-ghost',
        style: { transform: `translate3d(${drag.x + 14}px, ${drag.y + 14}px, 0)` },
        'aria-hidden': 'true',
      },
      React.createElement(GripVertical, { size: 13 }),
      React.createElement('span', null, drag.label),
    ),
    document.body,
  );
}
