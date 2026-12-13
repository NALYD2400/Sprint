const WINDOWS_PROCESSES = new Set([
  'system', 'registry', 'svchost', 'services', 'lsass', 'wininit', 'winlogon',
  'csrss', 'smss', 'spoolsv', 'audiodg', 'searchindexer', 'sihost', 'fontdrvhost',
  'dwm', 'explorer', 'memory compression',
]);

const RUNTIME_PROCESSES = new Set([
  'node', 'bun', 'deno', 'python', 'python3', 'py', 'ruby', 'php', 'java', 'javaw',
  'dotnet', 'cargo', 'rustc', 'go', 'vite', 'esbuild', 'uvicorn', 'gunicorn', 'docker',
  'docker-proxy', 'nginx', 'caddy', 'httpd',
]);

export function isProtectedEntry(entry) {
  if (!entry) return true;
  if (typeof entry.protected === 'boolean') return entry.protected;
  if (!entry.pid || entry.pid <= 4) return true;
  const name = (entry.process_name || '').trim().toLowerCase().replace(/\.exe$/, '');
  return !name || name === 'unknown' || WINDOWS_PROCESSES.has(name);
}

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
  return value.replace(/_\d+(?:\.\d+)+_(?:x64|x86|arm64|neutral)__[a-z0-9]+$/i, '');
}

function cleanCommandHint(commandLine) {
  if (!commandLine) return '';
  return commandLine
    .split(/\s+/)
    .filter((token) => !token.startsWith('--') && !/^InvokerPRAID:?$/i.test(token))
    .slice(0, 4)
    .join(' ')
    .trim();
}

export function formatProcessSubtitle(entry, match, category) {
  const cmdHint = cleanCommandHint(entry.command_line);
  const pidPart = entry.pid ? `PID ${entry.pid}` : null;
  if (match) {
    return [match.serverName, entry.process_name, pidPart].filter(Boolean).join(' · ');
  }
  const cwdName = entry.cwd ? entry.cwd.split(/[/\\]/).filter(Boolean).pop() : '';
  const exeDir =
    !cwdName && entry.exe_path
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
  if (parts.length === 0) {
    parts.push(category === 'windows' ? 'Service système Windows' : 'Application Windows');
  }
  if (pidPart) parts.push(pidPart);
  return parts.join(' · ');
}

export function cleanAddress(localAddress, port) {
  const value = String(localAddress || '');
  const ipv4Bracket = value.match(/^\[(\d{1,3}(?:\.\d{1,3}){3})\]:(\d+)$/);
  if (ipv4Bracket) return `${ipv4Bracket[1]}:${ipv4Bracket[2]}`;
  return value || `127.0.0.1:${port}`;
}

export function portAccess(entry) {
  const displayAddress = cleanAddress(entry.local_address, entry.port);
  const host = displayAddress.startsWith('[')
    ? displayAddress.slice(1, displayAddress.indexOf(']'))
    : displayAddress.replace(new RegExp(':' + entry.port + '$'), '');
  const local = host === '::1' || host.startsWith('127.') || host === 'localhost';
  const any = host === '0.0.0.0' || host === '::';
  return {
    scope: local ? 'local' : 'network',
    shortLabel: local ? 'Local' : 'Réseau',
    label: local ? 'Local uniquement' : any ? 'Toutes les interfaces' : 'Interface réseau',
    address: displayAddress,
    url: `http://${local || any || !host ? 'localhost' : host.includes(':') ? '[' + host + ']' : host}:${entry.port}`,
  };
}

export function projectWebUrl(project, entry) {
  if (!project || !entry?.port) return null;
  if (project.url && /^https?:\/\//i.test(project.url)) return project.url;
  const cmd = project.command || '';
  if (/(?:vite|next|nuxt|astro|webpack|serve|http|npm|pnpm|yarn|bun|uvicorn|gunicorn|flask|django|fastapi|php|dotnet|python|go\s+run|cargo\s+run|ruby|rails)/i.test(cmd)) {
    return portAccess(entry).url;
  }
  return portAccess(entry).url;
}
