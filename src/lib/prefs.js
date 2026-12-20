/**
 * Préférences d'interface (thème, taille du texte, animations, barre latérale).
 * Stockées dans localStorage, appliquées sur <html> via des attributs data-*
 * pour que tout le CSS puisse réagir sans re-render React.
 */

import { DEFAULT_DASHBOARD, dashboardPrefs } from './dashboardPrefs';
import { applyAccent } from './accent';
const KEY = 'sprint_ui_prefs';

export const TEXT_SIZES = [
  { id: 'sm', label: 'Compact', zoom: 0.92 },
  { id: 'md', label: 'Standard', zoom: 1 },
  { id: 'lg', label: 'Confortable', zoom: 1.12 },
  { id: 'xl', label: 'Très grand', zoom: 1.25 },
];

export const DEFAULT_PREFS = {
  theme: 'dark', // 'system' | 'dark' | 'light'
  textSize: 'md',
  reduceMotion: 'system', // 'system' | 'on' | 'off'
  animatedMascot: true,
  sidebarCollapsed: false,
  favoriteProjectIds: [],
  projectOrder: [],
  dashboardSort: 'auto', // 'auto' | 'manual'
  dashboard: DEFAULT_DASHBOARD,
};

export function sortByProjectOrder(items, projectOrder = [], getProjectId = (item) => item.id) {
  if (!Array.isArray(projectOrder) || projectOrder.length === 0) return items;
  const indexById = new Map(projectOrder.map((id, idx) => [id, idx]));
  return [...items].sort((a, b) => {
    const ai = indexById.has(getProjectId(a)) ? indexById.get(getProjectId(a)) : Number.MAX_SAFE_INTEGER;
    const bi = indexById.has(getProjectId(b)) ? indexById.get(getProjectId(b)) : Number.MAX_SAFE_INTEGER;
    return ai - bi;
  });
}

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(KEY);
    const saved = raw ? JSON.parse(raw) : {};
    const theme = saved?.theme === 'light' || saved?.theme === 'system' ? saved.theme : 'dark';
    return {
      ...DEFAULT_PREFS,
      ...saved,
      theme,
      animatedMascot: saved?.animatedMascot !== false,
      favoriteProjectIds: Array.isArray(saved?.favoriteProjectIds)
        ? [...new Set(saved.favoriteProjectIds.filter((id) => typeof id === 'string'))]
        : [],
      projectOrder: Array.isArray(saved?.projectOrder)
        ? [...new Set(saved.projectOrder.filter((id) => typeof id === 'string'))]
        : [],
      dashboardSort: saved?.dashboardSort === 'manual' ? 'manual' : 'auto',
      dashboard: dashboardPrefs(saved?.dashboard),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // stockage indisponible : les préférences restent valables pour la session
  }
}

export function resolveTheme(theme) {
  if (theme === 'light') return 'light';
  if (theme === 'system') {
    return typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: light)').matches
      ? 'light'
      : 'dark';
  }
  return 'dark';
}

async function applyZoom(zoom) {
  const isTauri = typeof window !== 'undefined' && (window.__TAURI_INTERNALS__ || window.__TAURI__);
  if (isTauri) {
    try {
      const { getCurrentWebview } = await import('@tauri-apps/api/webview');
      await getCurrentWebview().setZoom(zoom);
      document.documentElement.style.zoom = '';
      return;
    } catch {
      // permission absente : repli sur le zoom CSS ci-dessous
    }
  }
  document.documentElement.style.zoom = zoom === 1 ? '' : String(zoom);
}

let themeTransition;
let themeSequence = 0;
let themeFallbackTimer;

function applyTheme(nextTheme, reduced) {
  const root = document.documentElement;
  const sequence = ++themeSequence;
  themeTransition?.skipTransition();
  clearTimeout(themeFallbackTimer);
  root.classList.remove('theme-changing');

  const update = () => {
    if (sequence !== themeSequence) return;
    root.dataset.theme = nextTheme;
    applyAccent();
  };
  if (!root.dataset.theme || root.dataset.theme === nextTheme || reduced) {
    update();
    return;
  }

  if (typeof document.startViewTransition === 'function') {
    const transition = document.startViewTransition(update);
    themeTransition = transition;
    transition.finished.catch(() => {}).finally(() => {
      if (themeTransition === transition) themeTransition = undefined;
    });
  } else {
    root.classList.add('theme-changing');
    update();
    themeFallbackTimer = setTimeout(() => root.classList.remove('theme-changing'), 650);
  }
}

export function applyPrefs(prefs) {
  const root = document.documentElement;
  const reduced =
    prefs.reduceMotion === 'on' ||
    (prefs.reduceMotion !== 'off' &&
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  root.dataset.motion = reduced ? 'reduce' : 'full';
  root.dataset.mascot = prefs.animatedMascot === false ? 'static' : 'animated';
  applyTheme(resolveTheme(prefs.theme), reduced);
  const size = TEXT_SIZES.find((s) => s.id === prefs.textSize) || TEXT_SIZES[1];
  applyZoom(size.zoom);
}
