const WINDOWS_PROCESSES = new Set([
  'system', 'registry', 'svchost', 'services', 'lsass', 'wininit', 'winlogon',
  'csrss', 'smss', 'spoolsv', 'audiodg', 'searchindexer', 'sihost', 'fontdrvhost',
]);

const RUNTIME_PROCESSES = new Set([
  'node', 'bun', 'deno', 'python', 'python3', 'py', 'ruby', 'php', 'java', 'javaw',
  'dotnet', 'cargo', 'rustc', 'go', 'vite', 'esbuild', 'uvicorn', 'gunicorn',
]);

export function portCategory(entry, project) {
  if (project) return 'projects';
  const name = (entry.process_name || '').toLowerCase().replace(/\.exe$/, '');
  return WINDOWS_PROCESSES.has(name) || entry.pid === 4 ? 'windows' : 'applications';
}

export function isRuntimeProcess(processName) {
  const name = (processName || '').toLowerCase().replace(/\.exe$/, '');
  return RUNTIME_PROCESSES.has(name);
}

export function prettifyProcessName(processName) {
  const raw = String(processName || '').trim();
  if (!raw) return 'Processus inconnu';
  const clean = raw.replace(/\.exe$/i, '');
  const lower = clean.toLowerCase();
  if (lower === 'node') return 'Node.js';
  if (lower === 'code') return 'VS Code';
  if (lower === 'msedge') return 'Microsoft Edge';
  if (lower === 'githubdesktop') return 'GitHub Desktop';
  if (lower === 'spotifylauncher') return 'Spotify Launcher';
  if (lower === 'armourycrate.service') return 'Armoury Crate Service';
  if (lower === 'armourycrate.usersessionhelper') return 'Armoury Crate';
  if (lower === 'language_server') return 'Language Server';
  if (lower === 'svchost') return 'Hôte de service Windows';
  if (lower === 'teamviewer_service') return 'TeamViewer Service';
  if (lower === 'aacambientlighting') return 'ASUS Ambient Lighting';
  if (lower === 'asus_framework') return 'ASUS Framework';
  return clean;
}

function cleanFolderHint(value) {
  if (!value) return '';
  // Trim UWP / Store package version suffix (`Vendor.App_1.2.3.4_x64__hash` -> `Vendor.App`)
  return value.replace(/_\d+(?:\.\d+)+_(?:x64|x86|arm64|neutral)__[a-z0-9]+$/i, '');
}

function cleanCommandHint(commandLine) {
  if (!commandLine) return '';
  const cleaned = commandLine
    .split(/\s+/)
    .filter((token) => !token.startsWith('--') && !/^InvokerPRAID:?$/i.test(token))
    .slice(0, 4)
    .join(' ')
    .trim();
  return cleaned;
}

export function formatProcessSubtitle(entry, match, category) {
  const cmdHint = cleanCommandHint(entry.command_line);
  if (match) {
    return [match.serverName, entry.process_name, cmdHint].filter(Boolean).join(' · ');
  }
  const cwdName = entry.cwd ? entry.cwd.split(/[/\\]/).filter(Boolean).pop() : '';
  const exeDir = !cwdName && entry.exe_path
    ? entry.exe_path.split(/[/\\]/).slice(-2, -1)[0] || ''
    : '';
  const folderHint = cleanFolderHint(
    cwdName || (exeDir && !/^system32$/i.test(exeDir) ? exeDir : ''),
  );
  const prettyLower = prettifyProcessName(entry.process_name).toLowerCase();
  const procLower = String(entry.process_name || '').replace(/\.exe$/i, '').toLowerCase();
  const parts = [];
  if (entry.process_name && procLower !== prettyLower && !prettyLower.includes(procLower)) {
    parts.push(entry.process_name);
  }
  if (folderHint && folderHint.toLowerCase() !== procLower && !prettyLower.includes(folderHint.toLowerCase())) {
    parts.push(folderHint);
  }
  if (cmdHint && cmdHint.toLowerCase() !== folderHint.toLowerCase() && cmdHint.toLowerCase() !== procLower) {
    parts.push(cmdHint);
  }
  if (parts.length > 0) return parts.join(' · ');
  if (category === 'windows') return 'Service système Windows';
  return 'Application Windows';
}

export function portAccess(entry) {
  const value = entry.local_address || '';
  const host = value.startsWith('[') ? value.slice(1, value.indexOf(']'))
    : value.replace(new RegExp(':' + entry.port + '$'), '');
  const local = host === '::1' || host.startsWith('127.') || host === 'localhost';
  const any = host === '0.0.0.0' || host === '::';
  return {
    label: local ? 'Local uniquement' : any ? 'Toutes les interfaces' : 'Interface réseau',
    address: value,
    url: `http://${local || any || !host ? 'localhost' : host.includes(':') ? '[' + host + ']' : host}:${entry.port}`,
  };
}

export function projectWebUrl(project, entry) {
  if (!project || /(?:tauri|cargo)/i.test(project.command || '')) return null;
  if (project.url && /^https?:\/\//i.test(project.url)) return project.url;
  if (/(?:vite|next|nuxt|astro|webpack|serve|http|npm|pnpm|yarn|bun)/i.test(project.command || ''))
    return portAccess(entry).url;
  return null;
}
