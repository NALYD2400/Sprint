import { randomUUID } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  statSync,
} from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PACKAGE_VERSION = (() => {
  try {
    const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    if (typeof pkg?.version === 'string' && pkg.version) return pkg.version;
  } catch {}
  return '0.6.5';
})();

// Ce texte et les définitions d'outils sont chargés dans le contexte de l'IA : rester bref.
const INSTRUCTIONS = [
  'Sprint supervise les serveurs de dev locaux.',
  'Pour obtenir un serverId : sprint_list avec query (nom ou dossier).',
  'Logs, ports, tunnels et démarrage/arrêt exigent Sprint ouvert ; le catalogue marche aussi hors ligne.',
  'N’édite jamais projects.json et ne demande jamais de valeurs .env.',
].join(' ');

export function configDir() {
  if (process.env.SPRINT_CONFIG_DIR) return process.env.SPRINT_CONFIG_DIR;
  const base = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(base, 'sprint');
}

export function projectsFile() {
  return path.join(configDir(), 'projects.json');
}

export function settingsFile() {
  return path.join(configDir(), 'settings.json');
}

/**
 * Hors ligne, le pont ne peut pas vérifier l'autorisation : on lit le même réglage que lui.
 * Sans fichier, le contrôle est permis comme dans l'application ; un fichier illisible le refuse.
 */
function offlineControlError() {
  const file = settingsFile();
  if (!existsSync(file)) return null;
  const settings = readJson(file);
  if (settings && typeof settings === 'object' && settings.mcp_allow_control !== false) return null;
  return {
    ok: false,
    code: 'CONTROL_DISABLED',
    error: settings
      ? 'Le contrôle par l’IA est désactivé dans les paramètres Sprint (mode lecture seule).'
      : 'Les paramètres Sprint sont illisibles : modification refusée par sécurité.',
  };
}

export function bridgeFile() {
  return path.join(configDir(), 'bridge.json');
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

export function readBridgeDescriptor() {
  const desc = readJson(bridgeFile());
  if (
    !desc ||
    typeof desc !== 'object' ||
    !Number.isInteger(desc.port) ||
    desc.port < 1 ||
    desc.port > 65535 ||
    typeof desc.token !== 'string' ||
    !desc.token
  ) {
    return null;
  }
  if (Number.isInteger(desc.pid) && !isPidAlive(desc.pid)) {
    return null;
  }
  return desc;
}

async function bridgeRequest(method, route, { body, timeoutMs = 4000 } = {}) {
  const desc = readBridgeDescriptor();
  if (!desc) {
    return {
      bridgeUnavailable: true,
      ok: false,
      code: 'SPRINT_NOT_RUNNING',
      error: 'Sprint n’est pas ouvert ou le pont MCP local est désactivé dans Paramètres → Intégrations & données.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = {
      Authorization: `Bearer ${desc.token}`,
      Accept: 'application/json',
    };
    let payload;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const response = await fetch(`http://127.0.0.1:${desc.port}${route}`, {
      method,
      headers,
      body: payload,
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { ok: false, error: `Réponse HTTP invalide (${response.status})` };
    }
    if (!response.ok && parsed.ok !== false) {
      parsed = { ok: false, status: response.status, error: parsed.error || `Erreur HTTP ${response.status}` };
    }
    return parsed;
  } catch (error) {
    const aborted = error?.name === 'AbortError';
    return {
      bridgeUnavailable: !aborted,
      ok: false,
      code: aborted ? 'BRIDGE_TIMEOUT' : 'SPRINT_NOT_RUNNING',
      error: aborted
        ? `Le pont local Sprint n’a pas répondu dans les ${timeoutMs} ms.`
        : 'Impossible de joindre le pont local Sprint (Sprint est probablement fermé).',
    };
  } finally {
    clearTimeout(timer);
  }
}

function hasDep(pkg, name) {
  return Boolean(pkg?.dependencies?.[name] || pkg?.devDependencies?.[name]);
}

function packageManager(root) {
  if (existsSync(path.join(root, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(path.join(root, 'yarn.lock'))) return 'yarn';
  if (existsSync(path.join(root, 'bun.lockb')) || existsSync(path.join(root, 'bun.lock'))) return 'bun';
  return 'npm';
}

function devCommand(manager, script) {
  if (manager === 'pnpm') return `pnpm ${script}`;
  if (manager === 'yarn') return `yarn ${script}`;
  if (manager === 'bun') return `bun ${script}`;
  return script === 'dev' ? 'npm run dev' : `npm run ${script}`;
}

function portInText(text) {
  const match = String(text).match(/(?:--port|-p)(?:=|\s+)(\d{2,5})\b/) || String(text).match(/\bport\s*[:=]\s*(\d{2,5})\b/);
  if (!match) return null;
  const port = Number(match[1]);
  return port >= 1 && port <= 65535 ? port : null;
}

function portFromUrl(value) {
  try {
    const port = Number(new URL(value).port);
    return port >= 1 && port <= 65535 ? port : null;
  } catch {
    return null;
  }
}

function frameworkOf(root, pkg) {
  if (!pkg) {
    if (existsSync(path.join(root, 'Cargo.toml'))) return { framework: 'Rust', command: 'cargo run', port: 8080, portSource: 'défaut Rust' };
    if (existsSync(path.join(root, 'pyproject.toml')) || existsSync(path.join(root, 'requirements.txt'))) {
      return { framework: 'Python', command: 'python main.py', port: 8000, portSource: 'défaut Python' };
    }
    if (existsSync(path.join(root, 'go.mod'))) return { framework: 'Go', command: 'go run .', port: 8080, portSource: 'défaut Go' };
    return { framework: 'Node.js', command: 'npm run dev', port: 3000, portSource: 'défaut Node.js' };
  }

  const manager = packageManager(root);
  let framework = 'Node.js';
  let command = devCommand(manager, 'dev');
  if (hasDep(pkg, 'next')) framework = 'Next.js';
  else if (hasDep(pkg, 'vite')) framework = 'Vite';
  else if (hasDep(pkg, '@nestjs/core')) framework = 'NestJS';
  else if (hasDep(pkg, 'express')) framework = 'Express';
  else if (hasDep(pkg, 'nuxt')) framework = 'Nuxt';
  else if (hasDep(pkg, 'vue')) framework = 'Vue';
  else if (hasDep(pkg, 'svelte') || hasDep(pkg, '@sveltejs/kit')) framework = 'Svelte';
  else if (hasDep(pkg, 'react')) framework = 'React';
  else if (hasDep(pkg, 'tauri') || hasDep(pkg, '@tauri-apps/api')) {
    framework = 'Tauri';
    command = 'cargo tauri dev';
  }

  const tauriFile = ['src-tauri/tauri.conf.json', 'tauri.conf.json']
    .map((file) => path.join(root, file))
    .find((file) => existsSync(file));
  let port = null;
  let portSource = null;
  if (tauriFile) {
    framework = 'Tauri';
    const tauri = readJson(tauriFile);
    port = portFromUrl(tauri?.build?.devUrl);
    portSource = port ? 'tauri.conf.json build.devUrl' : null;
    if (pkg.scripts?.tauri) command = devCommand(manager, 'tauri dev');
    else command = 'cargo tauri dev';
  }

  const fromCommand = portInText(command) || portInText(pkg.scripts?.dev || '');
  if (!port && fromCommand) {
    port = fromCommand;
    portSource = 'script du projet';
  }
  if (!port && (framework === 'Vite' || framework === 'Vue' || framework === 'Svelte' || framework === 'Tauri')) {
    for (const file of ['vite.config.js', 'vite.config.ts', 'vite.config.mjs']) {
      const config = path.join(root, file);
      if (!existsSync(config)) continue;
      const found = portInText(readFileSync(config, 'utf8'));
      if (found) {
        port = found;
        portSource = file;
        break;
      }
    }
  }
  if (!port) {
    port = framework === 'Vite' || framework === 'Vue' || framework === 'Svelte' || framework === 'Tauri' ? 5173 : 3000;
    portSource = `port habituel ${framework}`;
  }
  return { framework, command, port, portSource };
}

export function sameRoot(left, right) {
  const normalize = (value) => path.resolve(value).replace(/[\\/]+$/, '').toLowerCase();
  return normalize(left) === normalize(right);
}

export function inspectProject(root) {
  if (!root || typeof root !== 'string') {
    return { ok: false, error: 'Le chemin absolu du dossier (root) est obligatoire.' };
  }
  const resolved = path.resolve(root);
  if (!existsSync(resolved)) {
    return { ok: false, error: `Dossier introuvable : ${resolved}` };
  }
  const pkg = readJson(path.join(resolved, 'package.json'));
  const detected = frameworkOf(resolved, pkg);
  const head = path.join(resolved, '.git', 'HEAD');
  let branch = null;
  if (existsSync(head)) {
    const content = readFileSync(head, 'utf8').trim();
    branch = content.startsWith('ref: refs/heads/') ? content.slice('ref: refs/heads/'.length) : content.slice(0, 7);
  }
  return {
    ok: true,
    root: resolved,
    name: path.basename(resolved),
    framework: detected.framework,
    command: detected.command,
    port: detected.port,
    portSource: detected.portSource,
    branch,
  };
}

function loadProjects() {
  const file = projectsFile();
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(parsed)) return { ok: false, error: 'projects.json n’est pas une liste. Il n’a pas été modifié.' };
    return { ok: true, projects: parsed };
  } catch (error) {
    if (error.code === 'ENOENT') return { ok: true, projects: [] };
    return { ok: false, error: `projects.json est illisible (${error.message}). Il n’a pas été modifié.` };
  }
}

function removeLock(directory, owner) {
  if (owner) {
    try { unlinkSync(path.join(directory, owner)); } catch {}
  }
  try { rmdirSync(directory); } catch {}
}

function clearAbandonedLock(directory) {
  let owners;
  try { owners = readdirSync(directory); } catch { return; }
  if (owners.length === 0) {
    removeLock(directory);
    return;
  }
  const pid = owners.length === 1 ? /^owner-(\d+)-/.exec(owners[0])?.[1] : null;
  if (!pid || Number(pid) <= 0) return;
  try {
    process.kill(Number(pid), 0);
  } catch (error) {
    if (error.code === 'ESRCH') removeLock(directory, owners[0]);
  }
}

// Le répertoire candidat contient déjà son propriétaire au moment où le renommage
// l'installe comme verrou. Sprint utilise le même protocole depuis Rust.
function withProjectLock(work) {
  mkdirSync(configDir(), { recursive: true });
  const lock = `${projectsFile()}.lock`;
  const owner = `owner-${process.pid}-${randomUUID()}`;
  let directory = `${lock}.${owner}`;
  mkdirSync(directory);
  try {
    writeFileSync(path.join(directory, owner), '', { flag: 'wx' });
    const wait = new Int32Array(new SharedArrayBuffer(4));
    const deadline = performance.now() + 3000;
    while (true) {
      try {
        renameSync(directory, lock);
        directory = lock;
        break;
      } catch (error) {
        if (!['EACCES', 'EPERM', 'EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
        clearAbandonedLock(lock);
        if (performance.now() >= deadline) throw new Error('Le catalogue Sprint est occupé. Réessayez dans un instant.');
        Atomics.wait(wait, 0, 0, 40);
      }
    }
    return work();
  } finally {
    removeLock(directory, owner);
  }
}

function persist(projects) {
  const file = projectsFile();
  const tmp = `${file}.${randomUUID()}.tmp`;
  const body = `${JSON.stringify(projects, null, 2)}\n`;
  try {
    writeFileSync(tmp, body, { flag: 'wx', flush: true });
    if (existsSync(file)) copyFileSync(file, `${file}.bak`);
    renameSync(tmp, file);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
  return file;
}

function publicProject(project) {
  return {
    id: project.id,
    name: project.name,
    root: project.root,
    framework: project.framework ?? null,
    servers: (project.servers || []).map((server) => ({
      id: server.id,
      name: server.name,
      command: server.command,
      port: server.port,
      ramLimit: server.ramLimit ?? null,
      envKeys: Object.keys(server.env || {}).sort(),
    })),
  };
}

function validate(projects) {
  const projectIds = new Set();
  const serverIds = new Set();
  for (const project of projects) {
    if (!project.id || projectIds.has(project.id)) return 'Chaque projet doit avoir un identifiant unique.';
    projectIds.add(project.id);
    if (!String(project.name || '').trim() || !String(project.root || '').trim()) return 'Le nom et le dossier du projet sont obligatoires.';
    for (const server of project.servers || []) {
      if (!server.id || serverIds.has(server.id)) return 'Chaque serveur doit avoir un identifiant unique.';
      serverIds.add(server.id);
      if (!String(server.name || '').trim() || !String(server.command || '').trim()) return 'Le nom et la commande du serveur sont obligatoires.';
      if (!(Number.isInteger(server.port) && server.port >= 0 && server.port <= 65535)) return 'Le port TCP doit être un nombre entre 0 et 65535 (0 signifie sans port).';
      if (server.ramLimit != null && (!Number.isInteger(server.ramLimit) || server.ramLimit <= 0)) {
        return 'La limite RAM doit être un entier positif (ou null).';
      }
    }
  }
  return null;
}

export function listProjects() {
  const loaded = loadProjects();
  if (!loaded.ok) return loaded;
  return { ok: true, mode: 'offline', file: projectsFile(), projects: loaded.projects.map(publicProject) };
}

export function connectProject({ root, name, command, port, serverName } = {}) {
  const denied = offlineControlError();
  if (denied) return denied;
  if (!root) return { ok: false, error: 'Le chemin du dossier est obligatoire.' };
  const inspected = inspectProject(root);
  if (!inspected.ok) return inspected;
  try {
    return withProjectLock(() => connectInspected(inspected, { name, command, port, serverName }));
  } catch (error) {
    return { ok: false, error: `Impossible d’enregistrer le projet : ${error.message}` };
  }
}

function connectInspected(inspected, { name, command, port, serverName }) {
  const loaded = loadProjects();
  if (!loaded.ok) return loaded;

  const existing = loaded.projects.find((project) => sameRoot(project.root, inspected.root));
  if (existing && command == null && port == null && name == null && serverName == null) {
    return {
      ok: true,
      mode: 'offline',
      created: false,
      file: projectsFile(),
      project: publicProject(existing),
      note: 'Déjà branché. Aucun doublon créé.',
    };
  }

  const nextCommand = command?.trim() || inspected.command;
  const nextPort = port == null ? inspected.port : Number(port);
  const nextName = (name ?? existing?.name ?? inspected.name).trim();

  let project;
  let created = false;
  if (existing) {
    const servers = existing.servers?.length ? existing.servers : [];
    const [first, ...rest] = servers;
    const kept = first
      ? [{
          ...first,
          name: serverName?.trim() || first.name,
          command: command != null ? command.trim() : first.command,
          port: port != null ? Number(port) : first.port,
          state: 'stopped',
        }, ...rest]
      : [{
          id: `srv_${randomUUID()}`,
          name: (serverName || 'dev').trim(),
          command: nextCommand,
          port: nextPort,
          state: 'stopped',
          env: {},
          ramLimit: null,
        }];
    project = { ...existing, name: nextName, framework: existing.framework || inspected.framework, servers: kept };
    loaded.projects = loaded.projects.map((item) => (item.id === existing.id ? project : item));
  } else {
    created = true;
    project = {
      id: `prj_${randomUUID()}`,
      name: nextName,
      root: inspected.root,
      color: '#a855f7',
      framework: inspected.framework,
      branch: inspected.branch,
      servers: [{
        id: `srv_${randomUUID()}`,
        name: (serverName || 'dev').trim(),
        command: nextCommand,
        port: nextPort,
        state: 'stopped',
        env: {},
        ramLimit: null,
      }],
    };
    loaded.projects.push(project);
  }

  const invalid = validate(loaded.projects);
  if (invalid) return { ok: false, error: invalid };
  const file = persist(loaded.projects);
  return {
    ok: true,
    mode: 'offline',
    created,
    file,
    detected: { command: inspected.command, port: inspected.port, portSource: inspected.portSource, framework: inspected.framework },
    project: publicProject(project),
    note: created
      ? 'Enregistré. Revenez dans la fenêtre Sprint pour actualiser la liste.'
      : 'Déjà branché. Le réglage demandé a été appliqué au projet existant, sans créer de doublon.',
  };
}

export function addServerOffline({ projectId, name, command, port = 0, ramLimit = null } = {}) {
  const denied = offlineControlError();
  if (denied) return denied;
  if (!projectId) return { ok: false, error: 'projectId est obligatoire.' };
  if (!String(name || '').trim() || !String(command || '').trim()) {
    return { ok: false, error: 'Le nom et la commande du serveur sont obligatoires.' };
  }
  try {
    return withProjectLock(() => {
      const loaded = loadProjects();
      if (!loaded.ok) return loaded;
      const project = loaded.projects.find((item) => item.id === projectId);
      if (!project) return { ok: false, error: `Projet introuvable : ${projectId}` };
      const server = {
        id: `srv_${randomUUID()}`,
        name: String(name).trim(),
        command: String(command).trim(),
        port: Number(port) || 0,
        state: 'stopped',
        env: {},
        ramLimit: ramLimit == null ? null : Number(ramLimit),
      };
      project.servers = [...(project.servers || []), server];
      const invalid = validate(loaded.projects);
      if (invalid) return { ok: false, error: invalid };
      persist(loaded.projects);
      return {
        ok: true,
        mode: 'offline',
        projectId,
        server: {
          id: server.id,
          name: server.name,
          command: server.command,
          port: server.port,
          ramLimit: server.ramLimit,
        },
      };
    });
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

export function updateServerOffline({ serverId, name, command, port, ramLimit } = {}) {
  const denied = offlineControlError();
  if (denied) return denied;
  if (!serverId) return { ok: false, error: 'serverId est obligatoire.' };
  try {
    return withProjectLock(() => {
      const loaded = loadProjects();
      if (!loaded.ok) return loaded;
      let targetServer = null;
      for (const project of loaded.projects) {
        for (const server of project.servers || []) {
          if (server.id === serverId) {
            if (name != null) server.name = String(name).trim();
            if (command != null) server.command = String(command).trim();
            if (port != null) server.port = Number(port);
            if (ramLimit !== undefined) server.ramLimit = ramLimit === null ? null : Number(ramLimit);
            targetServer = server;
          }
        }
      }
      if (!targetServer) return { ok: false, error: `Serveur introuvable : ${serverId}` };
      const invalid = validate(loaded.projects);
      if (invalid) return { ok: false, error: invalid };
      persist(loaded.projects);
      return {
        ok: true,
        mode: 'offline',
        server: {
          id: targetServer.id,
          name: targetServer.name,
          command: targetServer.command,
          port: targetServer.port,
          ramLimit: targetServer.ramLimit ?? null,
        },
      };
    });
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

export function disconnectOffline({ projectId, serverId } = {}) {
  const denied = offlineControlError();
  if (denied) return denied;
  if (!projectId && !serverId) {
    return { ok: false, error: 'Indiquez projectId ou serverId.' };
  }
  try {
    return withProjectLock(() => {
      const loaded = loadProjects();
      if (!loaded.ok) return loaded;
      if (projectId) {
        const before = loaded.projects.length;
        loaded.projects = loaded.projects.filter((project) => project.id !== projectId);
        if (loaded.projects.length === before) return { ok: false, error: `Projet introuvable : ${projectId}` };
        persist(loaded.projects);
        return { ok: true, mode: 'offline', removedProjectId: projectId };
      }
      let found = false;
      for (const project of loaded.projects) {
        const before = (project.servers || []).length;
        project.servers = (project.servers || []).filter((server) => server.id !== serverId);
        if (project.servers.length !== before) found = true;
      }
      if (!found) return { ok: false, error: `Serveur introuvable : ${serverId}` };
      persist(loaded.projects);
      return { ok: true, mode: 'offline', removedServerId: serverId };
    });
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/** Audite les clés .env d'un dossier sans JAMAIS extraire ni retourner aucune valeur. */
export function auditEnvOffline({ projectId, root } = {}) {
  let targetRoot = root;
  let resolvedProject = null;
  if (!targetRoot && projectId) {
    const loaded = loadProjects();
    if (!loaded.ok) return loaded;
    resolvedProject = loaded.projects.find((p) => p.id === projectId);
    if (!resolvedProject) return { ok: false, error: `Projet introuvable : ${projectId}` };
    targetRoot = resolvedProject.root;
  }
  if (!targetRoot) return { ok: false, error: 'Indiquez projectId ou root.' };
  const resolved = path.resolve(targetRoot);
  if (!existsSync(resolved)) return { ok: false, error: `Dossier introuvable : ${resolved}` };

  const names = readdirSync(resolved)
    .filter((name) => (name === '.env' || name.startsWith('.env.')) && !name.includes('..'))
    .filter((name) => {
      try {
        return statSync(path.join(resolved, name)).isFile();
      } catch {
        return false;
      }
    })
    .sort();

  const files = names.map((file) => {
    const content = readFileSync(path.join(resolved, file), 'utf8');
    const seen = new Set();
    const keys = [];
    const emptyKeys = [];
    const duplicateSet = new Set();
    for (const rawLine of content.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const line = trimmed.startsWith('export ') ? trimmed.slice(7).trimStart() : trimmed;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      if (!/^[A-Za-z0-9_.-]+$/.test(key)) continue;
      if (seen.has(key)) duplicateSet.add(key);
      else {
        seen.add(key);
        keys.push(key);
      }
      const rawVal = line.slice(eq + 1).trim();
      const unquoted =
        (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) ||
        (rawVal.startsWith("'") && rawVal.endsWith("'") && rawVal.length >= 2)
          ? rawVal.slice(1, -1)
          : rawVal;
      if (!unquoted.trim()) emptyKeys.push(key);
    }
    return {
      file,
      keys,
      emptyKeys,
      duplicateKeys: [...duplicateSet].sort(),
      keyCount: keys.length,
    };
  });

  const templateNames = new Set(['.env.example', '.env.sample', '.env.template']);
  const example = files.find((item) => templateNames.has(item.file));
  const envKeySet = new Set(
    files.filter((item) => !templateNames.has(item.file)).flatMap((item) => item.keys),
  );
  const missingFromEnv = example ? example.keys.filter((key) => !envKeySet.has(key)) : [];

  return {
    ok: true,
    mode: 'offline',
    projectId: resolvedProject?.id ?? null,
    projectName: resolvedProject?.name ?? path.basename(resolved),
    audit: {
      files,
      exampleFile: example?.file ?? null,
      missingFromEnv,
    },
  };
}

const str = (description) => ({ type: 'string', ...(description && { description }) });
const int = (description) => ({ type: 'integer', ...(description && { description }) });
const tool = (name, description, properties = {}, required = []) => ({
  name,
  description,
  inputSchema: { type: 'object', properties, ...(required.length && { required }) },
});
const RAM_LIMIT = { type: ['integer', 'null'], minimum: 1, description: 'Mo, null = aucune' };
const WAIT_FOR_PORT = int('Attendre le port jusqu’à N ms (max 15000)');

const tools = [
  tool('sprint_status', 'État de Sprint : serveurs actifs, CPU/RAM, tunnels, contrôle autorisé.'),
  tool('sprint_list', 'Projets et serveurs (id, port, état). Avec query : détail complet (commande, dossier, CPU/RAM, dernier crash, clés env).', {
    query: str('Nom, id ou dossier'),
  }),
  tool('sprint_inspect', 'Détecte framework, commande et port d’un dossier, sans rien modifier.', { root: str('Chemin absolu') }, ['root']),
  tool('sprint_connect', 'Ajoute un dossier à Sprint, ou met à jour son premier serveur. Valeurs omises : détectées.', {
    root: str('Chemin absolu'),
    name: str(),
    command: str(),
    port: int('0 = sans port'),
    serverName: str(),
  }, ['root']),
  tool('sprint_add_server', 'Ajoute un serveur à un projet existant.', {
    projectId: str(),
    name: str(),
    command: str(),
    port: int('0 = sans port'),
    ramLimit: RAM_LIMIT,
  }, ['projectId', 'name', 'command']),
  tool('sprint_update_server', 'Modifie un serveur.', {
    serverId: str(),
    name: str(),
    command: str(),
    port: int(),
    ramLimit: RAM_LIMIT,
  }, ['serverId']),
  tool('sprint_disconnect', 'Arrête puis retire de Sprint un projet ou un serveur.', { projectId: str(), serverId: str() }),
  tool('sprint_start', 'Démarre un serveur.', { serverId: str(), waitForPortMs: WAIT_FOR_PORT }, ['serverId']),
  tool('sprint_stop', 'Arrête un serveur.', { serverId: str() }, ['serverId']),
  tool('sprint_restart', 'Redémarre un serveur.', { serverId: str(), waitForPortMs: WAIT_FOR_PORT }, ['serverId']),
  tool('sprint_logs', 'Derniers logs d’un serveur, même après un crash. « ! » marque une erreur.', {
    serverId: str(),
    lines: int('Défaut 50, max 500 ; ≤ 5 = lignes entières'),
    stream: { type: 'string', enum: ['all', 'stdout', 'stderr'] },
    onlyErrors: { type: 'boolean' },
    search: str(),
    sinceSeq: int('nextSeq du dernier appel : seulement les nouvelles lignes'),
    stripAnsi: { type: 'boolean' },
  }, ['serverId']),
  tool('sprint_ports', 'Ports TCP en écoute, avec pid et serveur Sprint lié. Avec port : détail du processus.', {
    port: int(),
    includeSystem: { type: 'boolean' },
  }),
  tool('sprint_kill_port', 'Tue le processus qui écoute sur un port.', { port: int(), pid: int() }, ['port', 'pid']),
  tool('sprint_env_audit', 'Clés .env d’un projet : présentes, vides, en double, manquantes. Jamais les valeurs.', {
    projectId: str(),
    root: str('Ou chemin absolu'),
  }),
  tool('sprint_tunnel', 'Tunnel HTTPS public vers un port local.', {
    action: { type: 'string', enum: ['list', 'start', 'stop'] },
    port: int(),
  }),
];

const resources = [
  {
    uri: 'sprint://status',
    name: 'État de Sprint',
    description: 'Santé du pont local, nombre de projets/serveurs actifs et métriques CPU/RAM.',
    mimeType: 'application/json',
  },
  {
    uri: 'sprint://projects',
    name: 'Catalogue des projets Sprint',
    description: 'Projets et serveurs enregistrés (avec état live si Sprint est ouvert, sans valeurs .env).',
    mimeType: 'application/json',
  },
  {
    uri: 'sprint://ports',
    name: 'Ports TCP en écoute',
    description: 'Ports TCP ouverts sur la machine et correspondance avec les serveurs Sprint.',
    mimeType: 'application/json',
  },
];

const resourceTemplates = [
  {
    uriTemplate: 'sprint://servers/{serverId}/logs',
    name: 'Logs récents d’un serveur',
    description: '100 dernières lignes nettoyées d’un serveur supervisé par Sprint.',
    mimeType: 'application/json',
  },
  {
    uriTemplate: 'sprint://projects/{projectId}/env-keys',
    name: 'Audit des clés .env d’un projet',
    description: 'Liste des clés présentes, vides et manquantes sans jamais exposer aucune valeur.',
    mimeType: 'application/json',
  },
];

const prompts = [
  {
    name: 'diagnose-server',
    description: 'Diagnostique un serveur qui plante ou ne répond plus (statut, logs d’erreur, ports et audit .env).',
    arguments: [{ name: 'serverId', description: 'Identifiant du serveur (ex. srv_...).', required: true }],
  },
  {
    name: 'onboard-project',
    description: 'Inspecte un dossier local, vérifie ses variables .env, le branche dans Sprint et le démarre.',
    arguments: [{ name: 'root', description: 'Chemin absolu du dossier projet.', required: true }],
  },
  {
    name: 'resolve-port-conflict',
    description: 'Identifie le processus qui bloque un port TCP et propose de le libérer ou de déplacer le serveur.',
    arguments: [{ name: 'port', description: 'Numéro de port TCP en conflit.', required: true }],
  },
];

async function callTool(name, args = {}) {
  switch (name) {
    case 'sprint_status': {
      const live = await bridgeRequest('GET', '/v1/status');
      if (!live.bridgeUnavailable) return live;
      const offline = listProjects();
      const count = offline.ok ? offline.projects.length : 0;
      const serversCount = offline.ok
        ? offline.projects.reduce((sum, p) => sum + (p.servers || []).length, 0)
        : 0;
      return {
        ok: true,
        mode: 'offline',
        version: PACKAGE_VERSION,
        projectsCount: count,
        serversCount,
        activeServersCount: 0,
        note: 'Sprint desktop est fermé ou le pont MCP est désactivé. Seuls les outils catalogue et env_audit sont disponibles hors ligne.',
      };
    }

    case 'sprint_list': {
      const live = await bridgeRequest('GET', '/v1/projects');
      if (!live.bridgeUnavailable) return live;
      return listProjects();
    }

    case 'sprint_inspect':
      return inspectProject(args.root);

    case 'sprint_connect': {
      const inspected = args.root ? inspectProject(args.root) : null;
      const body = inspected?.ok
        ? {
            ...args,
            command: args.command ?? inspected.command,
            port: args.port ?? inspected.port,
          }
        : args;
      const live = await bridgeRequest('POST', '/v1/projects/connect', { body });
      if (!live.bridgeUnavailable) return live;
      return connectProject(args);
    }

    case 'sprint_add_server': {
      if (!args.projectId) return { ok: false, error: 'projectId est obligatoire.' };
      const { projectId, ...payload } = args;
      const live = await bridgeRequest('POST', `/v1/projects/${encodeURIComponent(projectId)}/servers`, {
        body: payload,
      });
      if (!live.bridgeUnavailable) return live;
      return addServerOffline(args);
    }

    case 'sprint_update_server': {
      if (!args.serverId) return { ok: false, error: 'serverId est obligatoire.' };
      const { serverId, ...patch } = args;
      const live = await bridgeRequest('PATCH', `/v1/servers/${encodeURIComponent(serverId)}`, { body: patch });
      if (!live.bridgeUnavailable) return live;
      return updateServerOffline(args);
    }

    case 'sprint_disconnect': {
      if (!args.projectId && !args.serverId) {
        return { ok: false, error: 'Indiquez projectId ou serverId.' };
      }
      const route = args.projectId
        ? `/v1/projects/${encodeURIComponent(args.projectId)}`
        : `/v1/servers/${encodeURIComponent(args.serverId)}`;
      const live = await bridgeRequest('DELETE', route);
      if (!live.bridgeUnavailable) return live;
      return disconnectOffline(args);
    }

    case 'sprint_start': {
      if (!args.serverId) return { ok: false, error: 'serverId est obligatoire.' };
      const waitMs = Math.min(15000, Math.max(0, Number(args.waitForPortMs) || 0));
      return bridgeRequest('POST', `/v1/servers/${encodeURIComponent(args.serverId)}/start`, {
        body: { waitForPortMs: waitMs },
        timeoutMs: waitMs + 4000,
      });
    }

    case 'sprint_stop': {
      if (!args.serverId) return { ok: false, error: 'serverId est obligatoire.' };
      return bridgeRequest('POST', `/v1/servers/${encodeURIComponent(args.serverId)}/stop`, {
        body: {},
        timeoutMs: 6000,
      });
    }

    case 'sprint_restart': {
      if (!args.serverId) return { ok: false, error: 'serverId est obligatoire.' };
      const waitMs = Math.min(15000, Math.max(0, Number(args.waitForPortMs) || 0));
      return bridgeRequest('POST', `/v1/servers/${encodeURIComponent(args.serverId)}/restart`, {
        body: { waitForPortMs: waitMs },
        timeoutMs: waitMs + 6000,
      });
    }

    case 'sprint_logs': {
      if (!args.serverId) return { ok: false, error: 'serverId est obligatoire.' };
      const qs = new URLSearchParams();
      qs.set('lines', String(args.lines ?? DEFAULT_LOG_LINES));
      if (args.stream) qs.set('stream', String(args.stream));
      if (args.onlyErrors) qs.set('onlyErrors', 'true');
      if (args.search) qs.set('search', String(args.search));
      if (args.sinceSeq != null) qs.set('sinceSeq', String(args.sinceSeq));
      if (args.stripAnsi === false) qs.set('stripAnsi', 'false');
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return bridgeRequest('GET', `/v1/servers/${encodeURIComponent(args.serverId)}/logs${suffix}`);
    }

    case 'sprint_ports': {
      const live = await bridgeRequest('GET', '/v1/ports');
      if (!live.ok) return live;
      let list = Array.isArray(live.ports) ? live.ports : [];
      if (args.port != null) list = list.filter((entry) => entry.port === Number(args.port));
      const found = list.length;
      if (!args.includeSystem) list = list.filter((entry) => !entry.protected);
      return { ok: true, mode: 'live', count: list.length, hiddenSystem: found - list.length, ports: list };
    }

    case 'sprint_kill_port': {
      if (!args.port || !args.pid) return { ok: false, error: 'port et pid sont obligatoires.' };
      return bridgeRequest('POST', '/v1/ports/kill', {
        body: { port: Number(args.port), pid: Number(args.pid) },
        timeoutMs: 6000,
      });
    }

    case 'sprint_env_audit': {
      if (args.projectId && !args.root) {
        const live = await bridgeRequest('GET', `/v1/projects/${encodeURIComponent(args.projectId)}/env-audit`);
        if (!live.bridgeUnavailable) return live;
      }
      return auditEnvOffline(args);
    }

    case 'sprint_tunnel': {
      const action = args.action || 'list';
      if (action === 'list') return bridgeRequest('GET', '/v1/tunnels');
      if (!args.port) return { ok: false, error: 'Le numéro de port est obligatoire pour démarrer ou arrêter un tunnel.' };
      if (action === 'start') {
        return bridgeRequest('POST', '/v1/tunnels/start', {
          body: { port: Number(args.port) },
          timeoutMs: 24000,
        });
      }
      if (action === 'stop') {
        return bridgeRequest('POST', '/v1/tunnels/stop', {
          body: { port: Number(args.port) },
          timeoutMs: 6000,
        });
      }
      return { ok: false, error: `Action de tunnel inconnue : ${action}` };
    }

    default:
      return { ok: false, error: `Outil inconnu : ${name}` };
  }
}

const DEFAULT_LOG_LINES = 50;
const MAX_LOG_LINE_CHARS = 600;
const MAX_LOG_CHARS = 16000;

/** Retire ce qui n'apprend rien : valeurs nulles, listes et objets vides. `false` et 0 restent. */
function prune(value) {
  if (Array.isArray(value)) return value.map(prune);
  if (!value || typeof value !== 'object') {
    return typeof value === 'number' ? Math.round(value * 10) / 10 : value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .map(([key, item]) => [key, prune(item)])
      .filter(([, item]) => item != null && !(typeof item === 'object' && Object.keys(item).length === 0)),
  );
}

function compactServer({ uptimeMs, ...server }) {
  return { ...server, startedAt: null, uptimeS: uptimeMs == null ? null : Math.round(uptimeMs / 1000) };
}

function compactProject(project) {
  return { ...project, color: null, servers: (project.servers || []).map(compactServer) };
}

const cleanPath = (value) => String(value || '').replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();

function matchesQuery(project, query) {
  const needle = cleanPath(query.trim());
  const root = cleanPath(project.root);
  return (
    (root && `${needle}/`.startsWith(`${root}/`)) ||
    [project.id, project.name, project.root, ...(project.servers || []).flatMap((server) => [server.id, server.name])]
      .some((value) => cleanPath(value).includes(needle))
  );
}

function formatList({ mode, projects = [] }, { query }) {
  if (String(query || '').trim()) {
    const found = projects.filter((project) => matchesQuery(project, String(query)));
    if (!found.length) return `Aucun projet pour « ${query} » (${projects.length} dans Sprint).`;
    return JSON.stringify(prune({ mode, projects: found.map(compactProject) }));
  }
  const lines = [`${mode}, ${projects.length} projets. Détail : query.`];
  for (const project of projects) {
    lines.push(`${project.name} [${project.id}]`);
    for (const server of project.servers || []) {
      const crashed = server.state !== 'running' && (server.lastExitError || server.lastExitCode);
      lines.push([
        `- ${server.name} [${server.id}]`,
        server.port ? `:${server.port}` : '',
        server.state === 'running' ? 'actif' : '',
        crashed ? `crash (${server.lastExitCode ?? 'erreur'})` : '',
        server.tunnelUrl || '',
      ].filter(Boolean).join(' '));
    }
  }
  return lines.join('\n');
}

function formatLogs({ running, nextSeq, truncated, lines = [] }, args) {
  const full = args.lines != null && Number(args.lines) <= 5;
  const groups = [];
  for (const { text = '', isError } of lines) {
    if (!text.trim()) continue;
    const line = `${isError ? '! ' : ''}${text.trimEnd()}`;
    const last = groups.at(-1);
    if (last?.line === line) last.count += 1;
    else groups.push({ line, count: 1 });
  }
  const kept = [];
  let size = 0;
  for (const { line, count } of groups.reverse()) {
    const cut = !full && line.length > MAX_LOG_LINE_CHARS
      ? `${line.slice(0, MAX_LOG_LINE_CHARS)}…[+${line.length - MAX_LOG_LINE_CHARS} car.]`
      : line;
    const shown = count > 1 ? `${cut} (×${count})` : cut;
    if (!full && kept.length && size + shown.length > MAX_LOG_CHARS) break;
    size += shown.length + 1;
    kept.push(shown);
  }
  const older = truncated || kept.length < groups.length;
  const header = `${running ? 'actif' : 'arrêté'}, nextSeq=${nextSeq}${older ? ', lignes plus anciennes omises' : ''}`;
  return [header, ...(kept.length ? kept.reverse() : ['(aucune ligne)'])].join('\n');
}

function formatPorts({ ports = [], hiddenSystem = 0 }, args) {
  const byProcess = new Map();
  for (const entry of ports) {
    const key = `${entry.port}/${entry.pid}`;
    const known = byProcess.get(key);
    if (known) known.addresses.add(entry.localAddress);
    else byProcess.set(key, { ...entry, addresses: new Set([entry.localAddress]) });
  }
  const lines = [...byProcess.values()].map((entry) => {
    const match = entry.sprintMatch;
    return [
      `${entry.port} ${entry.processName} pid=${entry.pid}`,
      entry.protected ? 'protégé' : '',
      match ? `→ ${match.projectName} / ${match.serverName} [${match.serverId}]` : '',
      ...(args.port != null
        ? [[...entry.addresses].filter(Boolean).join(', '), entry.cwd, entry.commandLine?.slice(0, 500)]
        : []),
    ].filter(Boolean).join(' ');
  });
  if (!lines.length) lines.push('Aucun port.');
  if (hiddenSystem) lines.push(`${hiddenSystem} système masqué(s) (includeSystem).`);
  return lines.join('\n');
}

function compactAudit({ projectName, audit }) {
  return JSON.stringify({
    projectName,
    missingFromEnv: audit.missingFromEnv,
    files: Object.fromEntries(audit.files.map((item) => [item.file, prune({
      keys: item.keys.join(' '),
      empty: item.emptyKeys,
      duplicates: item.duplicateKeys,
    })])),
  });
}

/** Réponse d'un outil telle que l'IA la lit. Les ressources gardent les données complètes en JSON. */
export function formatResult(name, result, args = {}) {
  if (result.ok !== false) {
    if (name === 'sprint_list') return formatList(result, args);
    if (name === 'sprint_logs') return formatLogs(result, args);
    if (name === 'sprint_ports') return formatPorts(result, args);
    if (name === 'sprint_env_audit') return compactAudit(result);
  }
  const data = { ...result };
  for (const key of ['ok', 'bridgeUnavailable', 'file', 'detected']) delete data[key];
  if (name !== 'sprint_status' && data.mode === 'live') delete data.mode;
  if (data.project) data.project = compactProject(data.project);
  if (data.server) data.server = compactServer(data.server);
  if (data.metrics) {
    const { cpu_usage: cpuPct, ram_used_mb: ramUsedMb, ram_total_mb: ramTotalMb, managed_cpu_pct: sprintCpuPct, managed_ram_mb: sprintRamMb } = data.metrics;
    data.metrics = { cpuPct, ramUsedMb, ramTotalMb, sprintCpuPct, sprintRamMb };
  }
  if (name === 'sprint_status') {
    delete data.pid;
    delete data.uptimeMs;
  }
  return JSON.stringify({ ok: result.ok !== false, ...prune(data) });
}

async function readResource(uri) {
  if (uri === 'sprint://status') {
    const data = await callTool('sprint_status', {});
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data) }] };
  }
  if (uri === 'sprint://projects') {
    const data = await callTool('sprint_list', {});
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data) }] };
  }
  if (uri === 'sprint://ports') {
    const data = await callTool('sprint_ports', { includeSystem: false });
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data) }] };
  }
  const logsMatch = /^sprint:\/\/servers\/([^/]+)\/logs$/.exec(uri);
  if (logsMatch) {
    const serverId = decodeURIComponent(logsMatch[1]);
    const data = await callTool('sprint_logs', { serverId, lines: 100 });
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data) }] };
  }
  const envMatch = /^sprint:\/\/projects\/([^/]+)\/env-keys$/.exec(uri);
  if (envMatch) {
    const projectId = decodeURIComponent(envMatch[1]);
    const data = await callTool('sprint_env_audit', { projectId });
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data) }] };
  }
  throw new Error(`Ressource inconnue : ${uri}`);
}

function getPrompt(name, args = {}) {
  if (name === 'diagnose-server') {
    const serverId = args.serverId || '<serverId>';
    return {
      description: `Diagnostic complet du serveur ${serverId}`,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Diagnostique le serveur Sprint \`${serverId}\` en suivant ces étapes :`,
              `1. Appelle \`sprint_list\` avec \`query: "${serverId}"\` pour récupérer sa configuration (commande, port, dossier, dernier code de sortie).`,
              `2. Appelle \`sprint_logs\` sur \`${serverId}\` avec \`onlyErrors: true\`, puis sans filtre si cela ne suffit pas.`,
              '3. Vérifie avec `sprint_ports` (`port` précisé) si un autre processus occupe son port.',
              '4. Appelle `sprint_env_audit` sur son projet pour repérer d’éventuelles clés manquantes ou vides.',
              '5. Résume la cause probable et propose l’action corrective (ex. `sprint_kill_port`, `sprint_restart` ou correction dans le code).',
            ].join('\n'),
          },
        },
      ],
    };
  }
  if (name === 'onboard-project') {
    const root = args.root || '<chemin_absolu>';
    return {
      description: `Intégration du dossier ${root} dans Sprint`,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Branche le projet situé dans \`${root}\` dans Sprint :`,
              `1. Appelle \`sprint_inspect\` sur \`${root}\` pour détecter framework, commande et port.`,
              `2. Appelle \`sprint_env_audit\` sur \`${root}\` pour signaler d’éventuelles clés manquantes par rapport à .env.example.`,
              `3. Appelle \`sprint_connect\` avec \`root: "${root}"\`.`,
              '4. Si l’utilisateur le demande, démarre le serveur avec `sprint_start` (`waitForPortMs: 8000`) et vérifie ses logs.',
            ].join('\n'),
          },
        },
      ],
    };
  }
  if (name === 'resolve-port-conflict') {
    const port = args.port || '<port>';
    return {
      description: `Résolution du conflit sur le port ${port}`,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Le port TCP \`${port}\` est occupé :`,
              `1. Appelle \`sprint_ports\` avec \`port: ${port}\` et \`includeSystem: true\`.`,
              '2. Si le processus n’est pas protégé, demande confirmation ou appelle `sprint_kill_port` avec le `port` et le `pid` exacts.',
              '3. Si le processus est protégé ou doit rester ouvert, propose de changer le port du serveur Sprint avec `sprint_update_server`.',
            ].join('\n'),
          },
        },
      ],
    };
  }
  throw new Error(`Prompt inconnu : ${name}`);
}

function reply(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}

function fail(id, message, code = -32603) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
}

async function handle(message) {
  if (!message || typeof message !== 'object') return;
  if (message.method === 'notifications/initialized' || message.method === 'notifications/cancelled') return;
  if (message.method === 'initialize') {
    reply(message.id, {
      protocolVersion: '2024-11-05',
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
      serverInfo: { name: 'sprint', version: PACKAGE_VERSION },
      instructions: INSTRUCTIONS,
    });
    return;
  }
  if (message.method === 'tools/list') {
    reply(message.id, { tools });
    return;
  }
  if (message.method === 'tools/call') {
    const { name, arguments: args } = message.params || {};
    const result = await callTool(name, args || {});
    reply(message.id, {
      content: [{ type: 'text', text: formatResult(name, result, args || {}) }],
      isError: result.ok === false,
    });
    return;
  }
  if (message.method === 'resources/list') {
    reply(message.id, { resources });
    return;
  }
  if (message.method === 'resources/templates/list') {
    reply(message.id, { resourceTemplates });
    return;
  }
  if (message.method === 'resources/read') {
    try {
      const result = await readResource(message.params?.uri);
      reply(message.id, result);
    } catch (error) {
      fail(message.id, error.message, -32602);
    }
    return;
  }
  if (message.method === 'prompts/list') {
    reply(message.id, { prompts });
    return;
  }
  if (message.method === 'prompts/get') {
    try {
      const result = getPrompt(message.params?.name, message.params?.arguments || {});
      reply(message.id, result);
    } catch (error) {
      fail(message.id, error.message, -32602);
    }
    return;
  }
  if (message.method === 'ping') {
    reply(message.id, {});
    return;
  }
  if (message.id != null) fail(message.id, `Méthode non gérée : ${message.method}`, -32601);
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const input = createInterface({ input: process.stdin });
  let queue = Promise.resolve();
  input.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    queue = queue
      .then(async () => {
        const parsed = JSON.parse(trimmed);
        await handle(parsed);
      })
      .catch((error) => {
        process.stderr.write(`${error.message}\n`);
      });
  });
}
