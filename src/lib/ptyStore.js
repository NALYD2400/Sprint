import { isTauriEnv } from './tauri';

const MAX_BUFFER_CHARS = 160000;

export const DEFAULT_WINDOWS_SHELLS = [
  { id: 'powershell', label: 'Windows PowerShell', executable: 'powershell.exe' },
  { id: 'cmd', label: 'Invite de commandes (CMD)', executable: 'cmd.exe' },
];

const buffers = new Map();
const outputListeners = new Map();
const exitListeners = new Map();
const spawnedSessions = new Set();

export function isPtySpawned(sessionId) {
  return Boolean(sessionId && spawnedSessions.has(sessionId));
}

export function markPtySpawned(sessionId) {
  if (sessionId) spawnedSessions.add(sessionId);
}

export function clearPtySpawned(sessionId) {
  if (sessionId) spawnedSessions.delete(sessionId);
}

function appendToBuffer(sessionId, data) {
  if (!sessionId || !data) return;
  let chunks = buffers.get(sessionId);
  if (!chunks) {
    chunks = [];
    buffers.set(sessionId, chunks);
  }
  chunks.push(data);
  let total = 0;
  for (let i = 0; i < chunks.length; i += 1) total += chunks[i].length;
  while (total > MAX_BUFFER_CHARS && chunks.length > 1) {
    total -= chunks.shift().length;
  }
}

export function readPtyBuffer(sessionId) {
  const chunks = buffers.get(sessionId);
  return chunks?.length ? chunks.join('') : '';
}

export function clearPtyBuffer(sessionId) {
  buffers.delete(sessionId);
}

export function subscribePtyOutput(sessionId, handler) {
  let set = outputListeners.get(sessionId);
  if (!set) {
    set = new Set();
    outputListeners.set(sessionId, set);
  }
  set.add(handler);
  return () => {
    set.delete(handler);
    if (!set.size) outputListeners.delete(sessionId);
  };
}

export function subscribePtyExit(sessionId, handler) {
  let set = exitListeners.get(sessionId);
  if (!set) {
    set = new Set();
    exitListeners.set(sessionId, set);
  }
  set.add(handler);
  return () => {
    set.delete(handler);
    if (!set.size) exitListeners.delete(sessionId);
  };
}

export async function listAvailableShells() {
  if (!isTauriEnv()) return DEFAULT_WINDOWS_SHELLS;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const shells = await invoke('list_available_shells_cmd');
    return Array.isArray(shells) && shells.length ? shells : DEFAULT_WINDOWS_SHELLS;
  } catch {
    return DEFAULT_WINDOWS_SHELLS;
  }
}

export async function spawnPtySession({ sessionId, shellId, cwd, cols, rows }) {
  if (!isTauriEnv()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke('pty_spawn_cmd', {
    sessionId,
    shellId,
    cwd: cwd || null,
    cols: Math.max(10, Math.floor(cols || 80)),
    rows: Math.max(4, Math.floor(rows || 24)),
  });
}

export async function writePty(sessionId, data) {
  if (!isTauriEnv() || !sessionId || !data) return;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke('pty_write_cmd', { sessionId, data });
}

export async function resizePty(sessionId, cols, rows) {
  if (!isTauriEnv() || !sessionId) return;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke('pty_resize_cmd', {
    sessionId,
    cols: Math.max(10, Math.floor(cols || 80)),
    rows: Math.max(4, Math.floor(rows || 24)),
  });
}

export async function killPty(sessionId) {
  if (!sessionId) return;
  clearPtySpawned(sessionId);
  clearPtyBuffer(sessionId);
  if (!isTauriEnv()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('pty_kill_cmd', { sessionId });
  } catch {
    /* Already exited. */
  }
}

if (isTauriEnv()) {
  import('@tauri-apps/api/event')
    .then(({ listen }) => {
      listen('pty-output', (event) => {
        const { session_id: sessionId, data } = event.payload || {};
        if (!sessionId || !data) return;
        appendToBuffer(sessionId, data);
        outputListeners.get(sessionId)?.forEach((fn) => fn(data));
      });
      listen('pty-exit', (event) => {
        const { session_id: sessionId, exit_code: exitCode } = event.payload || {};
        if (!sessionId) return;
        exitListeners.get(sessionId)?.forEach((fn) => fn(exitCode ?? null));
      });
    })
    .catch(() => {});
}
