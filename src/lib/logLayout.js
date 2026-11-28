/** Pure binary split-tree helpers for multi-pane terminal layouts. */

const GROUPS_KEY = 'sprint_logs_groups';
export const MAX_LOG_PANES = 6;
export const MIN_SPLIT_RATIO = 0.18;
export const MAX_SPLIT_RATIO = 0.82;
export const MIN_RESULT_PANE_WIDTH = 220;
export const MIN_RESULT_PANE_HEIGHT = 140;

let nextNodeSeq = 1;
function makeId(prefix) {
  nextNodeSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${nextNodeSeq}`;
}

export function clampSplitRatio(ratio) {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, ratio));
}

export function createLeaf(serverId, id = makeId('pane')) {
  return { type: 'leaf', id, serverId };
}

export function createSplit(direction, first, second, ratio = 0.5, id = makeId('split')) {
  return {
    type: 'split',
    id,
    direction: direction === 'vertical' ? 'vertical' : 'horizontal',
    ratio: clampSplitRatio(ratio),
    first,
    second,
  };
}

export function readLogGroups() {
  try {
    const raw = sessionStorage.getItem(GROUPS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLogGroups(groups) {
  try {
    sessionStorage.setItem(GROUPS_KEY, JSON.stringify(Array.isArray(groups) ? groups : []));
  } catch {
    /* Keep the current session usable. */
  }
}

export function sanitizeLogGroups(groups, validServerIds) {
  if (!Array.isArray(groups)) return [];
  const seenServers = new Set();
  const next = [];
  for (const group of groups) {
    const clean = sanitizeLayout(group, validServerIds, seenServers);
    if (clean && collectLeaves(clean).length >= 2) {
      next.push(clean);
    }
  }
  return next;
}

export function findGroupForServer(groups, serverId) {
  if (!Array.isArray(groups) || !serverId) return null;
  return groups.find((group) => Boolean(findLeafByServer(group, serverId))) || null;
}

export function removeServerFromGroups(groups, serverId) {
  if (!Array.isArray(groups) || !serverId) return groups || [];
  const next = [];
  for (const group of groups) {
    const leaf = findLeafByServer(group, serverId);
    if (!leaf) {
      next.push(group);
      continue;
    }
    const reduced = removeLeaf(group, leaf.id);
    if (reduced && collectLeaves(reduced).length >= 2) {
      next.push(reduced);
    }
  }
  return next;
}

export function collectLeaves(node, acc = []) {
  if (!node) return acc;
  if (node.type === 'leaf') {
    acc.push(node);
    return acc;
  }
  if (node.type === 'split') {
    collectLeaves(node.first, acc);
    collectLeaves(node.second, acc);
  }
  return acc;
}

export function findLeaf(node, leafId) {
  if (!node || !leafId) return null;
  if (node.type === 'leaf') return node.id === leafId ? node : null;
  return findLeaf(node.first, leafId) || findLeaf(node.second, leafId);
}

export function findLeafByServer(node, serverId) {
  if (!node || !serverId) return null;
  if (node.type === 'leaf') return node.serverId === serverId ? node : null;
  return findLeafByServer(node.first, serverId) || findLeafByServer(node.second, serverId);
}

export function sanitizeLayout(node, validServerIds, seenServers = new Set()) {
  if (!node) return null;
  if (node.type === 'leaf') {
    if (
      typeof node.serverId !== 'string' ||
      !validServerIds.has(node.serverId) ||
      seenServers.has(node.serverId)
    ) {
      return null;
    }
    seenServers.add(node.serverId);
    return {
      type: 'leaf',
      id: typeof node.id === 'string' && node.id ? node.id : makeId('pane'),
      serverId: node.serverId,
    };
  }
  if (node.type === 'split') {
    const first = sanitizeLayout(node.first, validServerIds, seenServers);
    const second = sanitizeLayout(node.second, validServerIds, seenServers);
    if (!first) return second;
    if (!second) return first;
    return createSplit(
      node.direction,
      first,
      second,
      node.ratio,
      typeof node.id === 'string' && node.id ? node.id : makeId('split'),
    );
  }
  return null;
}

export function removeLeaf(node, leafId) {
  if (!node || !leafId) return node;
  if (node.type === 'leaf') return node.id === leafId ? null : node;
  const first = removeLeaf(node.first, leafId);
  const second = removeLeaf(node.second, leafId);
  if (!first) return second;
  if (!second) return first;
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

function mapLeaves(node, mapper) {
  if (!node) return null;
  if (node.type === 'leaf') return mapper(node);
  const first = mapLeaves(node.first, mapper);
  const second = mapLeaves(node.second, mapper);
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

export function replaceLeafServer(node, targetLeafId, serverId) {
  if (!node || !serverId) return createLeaf(serverId);
  const targetLeaf = findLeaf(node, targetLeafId) || collectLeaves(node)[0];
  if (!targetLeaf) return createLeaf(serverId);
  if (targetLeaf.serverId === serverId) return node;

  const existingLeaf = findLeafByServer(node, serverId);
  if (existingLeaf && existingLeaf.id !== targetLeaf.id) {
    const previousTargetServer = targetLeaf.serverId;
    return mapLeaves(node, (leaf) => {
      if (leaf.id === targetLeaf.id) return { ...leaf, serverId };
      if (leaf.id === existingLeaf.id) return { ...leaf, serverId: previousTargetServer };
      return leaf;
    });
  }

  return mapLeaves(node, (leaf) => (leaf.id === targetLeaf.id ? { ...leaf, serverId } : leaf));
}

export function dropServerOnLeaf(node, targetLeafId, zone, serverId) {
  if (!serverId) return node;
  if (!node) return createLeaf(serverId);
  if (zone === 'center') return replaceLeafServer(node, targetLeafId, serverId);

  const existingLeaf = findLeafByServer(node, serverId);
  if (existingLeaf && existingLeaf.id === targetLeafId) return node;

  if (!existingLeaf && collectLeaves(node).length >= MAX_LOG_PANES) {
    return replaceLeafServer(node, targetLeafId, serverId);
  }

  const baseTree = existingLeaf ? removeLeaf(node, existingLeaf.id) : node;
  const targetExists = findLeaf(baseTree, targetLeafId);
  if (!baseTree || !targetExists) {
    return existingLeaf ? { ...existingLeaf } : createLeaf(serverId);
  }

  const movingLeaf = existingLeaf ? { ...existingLeaf } : createLeaf(serverId);
  const direction = zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical';
  const placeFirst = zone === 'left' || zone === 'top';

  return mapLeaves(baseTree, (leaf) => {
    if (leaf.id !== targetLeafId) return leaf;
    return createSplit(
      direction,
      placeFirst ? movingLeaf : leaf,
      placeFirst ? leaf : movingLeaf,
      0.5,
    );
  });
}

export function dropPaneOnLeaf(node, sourceLeafId, targetLeafId, zone) {
  if (!node || !sourceLeafId || !targetLeafId || sourceLeafId === targetLeafId) return node;
  const sourceLeaf = findLeaf(node, sourceLeafId);
  if (!sourceLeaf) return node;
  return dropServerOnLeaf(node, targetLeafId, zone, sourceLeaf.serverId);
}

export function updateSplitRatio(node, splitId, ratio) {
  if (!node || node.type === 'leaf') return node;
  if (node.id === splitId) {
    const nextRatio = clampSplitRatio(ratio);
    return nextRatio === node.ratio ? node : { ...node, ratio: nextRatio };
  }
  const first = updateSplitRatio(node.first, splitId, ratio);
  const second = updateSplitRatio(node.second, splitId, ratio);
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

export function layoutSignature(node) {
  if (!node) return '';
  if (node.type === 'leaf') return `L:${node.serverId}`;
  return `S:${node.direction}(${layoutSignature(node.first)},${layoutSignature(node.second)})`;
}

export function computeLeafRects(node, bounds = { x: 0, y: 0, w: 1, h: 1 }, acc = {}) {
  if (!node) return acc;
  if (node.type === 'leaf') {
    acc[node.id] = bounds;
    return acc;
  }
  if (node.type === 'split') {
    if (node.direction === 'horizontal') {
      const firstW = bounds.w * node.ratio;
      computeLeafRects(node.first, { x: bounds.x, y: bounds.y, w: firstW, h: bounds.h }, acc);
      computeLeafRects(
        node.second,
        { x: bounds.x + firstW, y: bounds.y, w: bounds.w - firstW, h: bounds.h },
        acc,
      );
    } else {
      const firstH = bounds.h * node.ratio;
      computeLeafRects(node.first, { x: bounds.x, y: bounds.y, w: bounds.w, h: firstH }, acc);
      computeLeafRects(
        node.second,
        { x: bounds.x, y: bounds.y + firstH, w: bounds.w, h: bounds.h - firstH },
        acc,
      );
    }
  }
  return acc;
}

export function dropOnRoot(node, zone, serverId, sourceLeafId = null) {
  if (!serverId) return node;
  if (!node) return createLeaf(serverId);

  const existingLeaf = sourceLeafId
    ? findLeaf(node, sourceLeafId)
    : findLeafByServer(node, serverId);
  if (!existingLeaf && collectLeaves(node).length >= MAX_LOG_PANES) return node;

  const baseTree = existingLeaf ? removeLeaf(node, existingLeaf.id) : node;
  if (!baseTree) {
    return existingLeaf ? { ...existingLeaf } : createLeaf(serverId);
  }

  const movingLeaf = existingLeaf ? { ...existingLeaf } : createLeaf(serverId);
  const direction = zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical';
  const placeFirst = zone === 'left' || zone === 'top';
  return createSplit(
    direction,
    placeFirst ? movingLeaf : baseTree,
    placeFirst ? baseTree : movingLeaf,
    0.5,
  );
}

export function simulateDrop(layout, payload, target) {
  const serverId = payload?.server?.id;
  if (!serverId || !target) return layout;
  if (target.kind === 'empty') return createLeaf(serverId);
  if (target.kind === 'root') {
    return dropOnRoot(
      layout,
      target.zone,
      serverId,
      payload.kind === 'pane' ? payload.leafId : null,
    );
  }
  if (target.kind === 'leaf') {
    return payload.kind === 'pane'
      ? dropPaneOnLeaf(layout, payload.leafId, target.leafId, target.zone)
      : dropServerOnLeaf(layout, target.leafId, target.zone, serverId);
  }
  return layout;
}

function fitsResultingSize(nextLayout, serverId, targetLeafId, workspaceRect) {
  if (!workspaceRect || workspaceRect.width <= 0 || workspaceRect.height <= 0) return true;
  const rects = computeLeafRects(nextLayout);
  const movingLeaf = findLeafByServer(nextLayout, serverId);
  const targetLeaf = targetLeafId ? findLeaf(nextLayout, targetLeafId) : null;
  for (const leaf of [movingLeaf, targetLeaf]) {
    if (!leaf) continue;
    const rect = rects[leaf.id];
    if (!rect) continue;
    if (rect.w * workspaceRect.width < MIN_RESULT_PANE_WIDTH) return false;
    if (rect.h * workspaceRect.height < MIN_RESULT_PANE_HEIGHT) return false;
  }
  return true;
}

export function canDropOnRoot(layout, payload, zone, workspaceRect = null) {
  if (!layout || !payload?.server?.id || collectLeaves(layout).length < 2) return false;
  const serverId = payload.server.id;
  const movingInsideSameLayout =
    payload.kind === 'pane' || Boolean(findLeafByServer(layout, serverId));
  if (!movingInsideSameLayout && collectLeaves(layout).length >= MAX_LOG_PANES) return false;

  const next = simulateDrop(layout, payload, { kind: 'root', zone });
  if (layoutSignature(next) === layoutSignature(layout)) return false;
  return fitsResultingSize(next, serverId, null, workspaceRect);
}

export function getPossibleDropZones(layout, payload, targetLeafId, workspaceRect = null) {
  if (!payload?.server?.id || !targetLeafId) return [];
  if (payload.kind === 'pane' && payload.leafId === targetLeafId) return [];
  if (!layout) return ['center'];

  const serverId = payload.server.id;
  const movingInsideSameLayout =
    payload.kind === 'pane' || Boolean(findLeafByServer(layout, serverId));
  const paneCount = collectLeaves(layout).length;
  const canSplitCount = movingInsideSameLayout || paneCount < MAX_LOG_PANES;

  const candidates = canSplitCount ? ['left', 'right', 'top', 'bottom', 'center'] : ['center'];
  const currentSig = layoutSignature(layout);

  return candidates.filter((zone) => {
    const next = simulateDrop(layout, payload, { kind: 'leaf', leafId: targetLeafId, zone });
    if (layoutSignature(next) === currentSig) return false;
    if (zone === 'center') return true;
    return fitsResultingSize(next, serverId, targetLeafId, workspaceRect);
  });
}

export function describeDropTarget(target, payload) {
  if (!target) return '';
  if (target.kind === 'root') {
    if (target.zone === 'bottom') return 'En bas (pleine largeur)';
    if (target.zone === 'top') return 'En haut (pleine largeur)';
    if (target.zone === 'left') return 'À gauche (pleine hauteur)';
    if (target.zone === 'right') return 'À droite (pleine hauteur)';
  }
  if (target.zone === 'left') return 'Déposer à gauche';
  if (target.zone === 'right') return 'Déposer à droite';
  if (target.zone === 'top') return 'Déposer en haut';
  if (target.zone === 'bottom') return 'Déposer en bas';
  return payload?.kind === 'pane' ? 'Échanger ici' : 'Remplacer ici';
}

export function openServerInLayout(node, serverId, focusedLeafId) {
  if (!serverId) return { layout: node, focusedLeafId };
  const existing = findLeafByServer(node, serverId);
  if (existing) {
    return { layout: node, focusedLeafId: existing.id };
  }
  if (!node) {
    const leaf = createLeaf(serverId);
    return { layout: leaf, focusedLeafId: leaf.id };
  }
  const target = findLeaf(node, focusedLeafId) || collectLeaves(node)[0];
  if (!target) {
    const leaf = createLeaf(serverId);
    return { layout: leaf, focusedLeafId: leaf.id };
  }
  return {
    layout: replaceLeafServer(node, target.id, serverId),
    focusedLeafId: target.id,
  };
}
