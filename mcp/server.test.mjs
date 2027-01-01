import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { copyFileSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  inspectProject,
  connectProject,
  listProjects,
  addServerOffline,
  updateServerOffline,
  disconnectOffline,
  auditEnvOffline,
  formatResult,
} from './server.mjs';

const root = mkdtempSync(path.join(os.tmpdir(), 'sprint-mcp-'));
const project = path.join(root, 'demo');
const config = path.join(root, 'config');
mkdirSync(project, { recursive: true });
writeFileSync(path.join(project, 'package.json'), JSON.stringify({
  name: 'demo',
  scripts: { dev: 'vite', tauri: 'tauri' },
  dependencies: { react: '19.0.0', '@tauri-apps/api': '2.0.0' },
  devDependencies: { vite: '8.0.0' },
}));
mkdirSync(path.join(project, 'src-tauri'), { recursive: true });
writeFileSync(path.join(project, 'src-tauri', 'tauri.conf.json'), JSON.stringify({
  build: { devUrl: 'http://localhost:5173' },
}));
writeFileSync(path.join(project, 'vite.config.js'), 'export default { server: { port: 5173 } }\n');
writeFileSync(path.join(project, '.env'), 'API_KEY=ultra-secret-token-value\nEMPTY_VAR=\nAPI_KEY=dup-secret\n');
writeFileSync(path.join(project, '.env.example'), 'API_KEY=\nMISSING_SECRET=\n');
process.env.SPRINT_CONFIG_DIR = config;

// 1. Offline inspection & connection
const inspected = inspectProject(project);
assert.equal(inspected.ok, true);
assert.equal(inspected.framework, 'Tauri');
assert.equal(inspected.command, 'npm run tauri dev');
assert.equal(inspected.port, 5173);
assert.equal(inspected.portSource, 'tauri.conf.json build.devUrl');

const first = connectProject({ root: project });
assert.equal(first.ok, true);
assert.equal(first.created, true);
assert.equal(first.project.servers.length, 1);
assert.equal(first.project.servers[0].command, 'npm run tauri dev');
assert.equal(first.project.servers[0].port, 5173);
assert.equal(first.project.servers[0].ramLimit, null, 'no memory limit unless requested');

const again = connectProject({ root: project });
assert.equal(again.created, false);
assert.equal(again.project.servers.length, 1);
assert.match(again.note, /Aucun doublon/);

const renamed = connectProject({ root: project, name: 'Démo' });
assert.equal(renamed.project.name, 'Démo');

// 2. Offline addServer, updateServer & env audit (never leaks values!)
const addedServer = addServerOffline({ projectId: first.project.id, name: 'API', command: 'npm run api', port: 4000 });
assert.equal(addedServer.ok, true);
assert.equal(addedServer.server.port, 4000);
assert.equal(addedServer.server.ramLimit, null);
assert.equal(listProjects().projects[0].servers.length, 2);

const firstServerId = first.project.servers[0].id;
const updated = updateServerOffline({ serverId: firstServerId, port: 5174, ramLimit: null });
assert.equal(updated.ok, true);
assert.equal(updated.server.port, 5174);
assert.equal(updated.server.ramLimit, null);

const envAudit = auditEnvOffline({ projectId: first.project.id });
assert.equal(envAudit.ok, true);
const serializedAudit = JSON.stringify(envAudit);
assert.equal(serializedAudit.includes('ultra-secret-token-value'), false, 'env audit must NEVER leak secret values');
assert.equal(serializedAudit.includes('dup-secret'), false, 'env audit must NEVER leak duplicate values');
assert.deepEqual(envAudit.audit.missingFromEnv, ['MISSING_SECRET']);
assert.deepEqual(envAudit.audit.files[0].emptyKeys, ['EMPTY_VAR']);
assert.deepEqual(envAudit.audit.files[0].duplicateKeys, ['API_KEY']);

// 3. Read-only mode also applies offline
const file = path.join(config, 'projects.json');
const settings = path.join(config, 'settings.json');
const catalog = readFileSync(file, 'utf8');
for (const contents of ['{"mcp_allow_control":false}', '{ pas du json']) {
  writeFileSync(settings, contents);
  for (const result of [
    connectProject({ root: project, command: 'npm run autre' }),
    addServerOffline({ projectId: first.project.id, name: 'Worker', command: 'npm run worker' }),
    updateServerOffline({ serverId: firstServerId, command: 'npm run autre' }),
    disconnectOffline({ projectId: first.project.id }),
  ]) assert.equal(result.code, 'CONTROL_DISABLED');
  assert.equal(readFileSync(file, 'utf8'), catalog, 'read-only mode leaves the catalogue untouched');
  assert.equal(listProjects().ok, true, 'reading stays available');
}
writeFileSync(settings, '{"mcp_allow_control":true}');
assert.equal(updateServerOffline({ serverId: firstServerId, port: 5174 }).ok, true);
rmSync(settings);

// 4. Parallel lock safety
const inParallel = Array.from({ length: 4 }, (_, index) => {
  const folder = path.join(root, 'desktop-' + index);
  mkdirSync(folder);
  return promisify(execFile)(process.execPath, [
    '--input-type=module',
    '-e',
    `import { connectProject } from ${JSON.stringify(new URL('./server.mjs', import.meta.url).href)};
    const result = connectProject({ root: process.argv[1], port: 0 });
    console.log(JSON.stringify(result));`,
    folder,
  ]);
});
for (const { stdout } of await Promise.all(inParallel)) {
  const result = JSON.parse(stdout);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.project.servers[0].port, 0);
}
assert.equal(listProjects().projects.length, 5);
assert.equal(existsSync(`${file}.lock`), false);

// 5. Offline disconnect
const removed = disconnectOffline({ projectId: listProjects().projects[4].id });
assert.equal(removed.ok, true);
assert.equal(listProjects().projects.length, 4);

// 6. Refuse corrupted JSON without overwriting
writeFileSync(file, '{ pas du json');
const before = readFileSync(file, 'utf8');
const refused = connectProject({ root: project });
assert.equal(refused.ok, false);
assert.equal(readFileSync(file, 'utf8'), before);
assert.equal(existsSync(`${file}.bak`), true);

// Helper to run MCP stdio requests
async function runMcpSession(envOverrides, requests) {
  const server = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...envOverrides },
  });
  let buffer = '';
  const messages = [];
  const expectedReplies = requests.filter((r) => r.id != null).length;

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      server.kill();
      reject(new Error(`stdio timeout (${messages.length}/${expectedReplies} replies)`));
    }, 6000);
    server.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (line.trim()) messages.push(JSON.parse(line));
      }
      if (messages.length >= expectedReplies) {
        clearTimeout(timer);
        resolve();
      }
    });
    for (const req of requests) {
      server.stdin.write(`${JSON.stringify(req)}\n`);
    }
  });
  server.kill();
  return messages;
}

// 7. Stdio MCP v2 — Offline mode (tools, resources, prompts, SPRINT_NOT_RUNNING)
const offlineConfig = path.join(root, 'config-offline');
mkdirSync(offlineConfig, { recursive: true });
const offlineReplies = await runMcpSession({ SPRINT_CONFIG_DIR: offlineConfig }, [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {} } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  { jsonrpc: '2.0', id: 3, method: 'resources/list' },
  { jsonrpc: '2.0', id: 4, method: 'resources/templates/list' },
  { jsonrpc: '2.0', id: 5, method: 'prompts/list' },
  { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'sprint_inspect', arguments: { root: project } } },
  { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'sprint_start', arguments: { serverId: 'srv_1' } } },
  { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'sprint_status', arguments: {} } },
  { jsonrpc: '2.0', id: 9, method: 'prompts/get', params: { name: 'diagnose-server', arguments: { serverId: 'srv_1' } } },
]);

assert.equal(offlineReplies[0].result.serverInfo.name, 'sprint');

// The installed app ships server.mjs without package.json: it must still announce the right version.
const installedServer = path.join(root, 'installed', 'mcp', 'server.mjs');
mkdirSync(path.dirname(installedServer), { recursive: true });
copyFileSync(fileURLToPath(new URL('./server.mjs', import.meta.url)), installedServer);
const installedRun = spawnSync(process.execPath, [installedServer], {
  input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`,
  env: { ...process.env, SPRINT_CONFIG_DIR: offlineConfig },
  encoding: 'utf8',
  timeout: 10000,
});
const appVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
assert.equal(JSON.parse(installedRun.stdout.split('\n')[0]).result.serverInfo.version, appVersion);
assert.ok(offlineReplies[0].result.capabilities.resources);
assert.ok(offlineReplies[0].result.capabilities.prompts);
assert.equal(offlineReplies[1].result.tools.length, 15);
assert.equal(offlineReplies[2].result.resources.length, 3);
assert.equal(offlineReplies[3].result.resourceTemplates.length, 2);
assert.equal(offlineReplies[4].result.prompts.length, 3);
assert.equal(JSON.parse(offlineReplies[5].result.content[0].text).port, 5173);
assert.equal(offlineReplies[6].result.isError, true);
assert.equal(JSON.parse(offlineReplies[6].result.content[0].text).code, 'SPRINT_NOT_RUNNING');
assert.equal(JSON.parse(offlineReplies[7].result.content[0].text).mode, 'offline');
assert.match(offlineReplies[8].result.messages[0].content.text, /sprint_logs/);

// 8. Stdio MCP v2 — Live bridge mode with Bearer auth verification
const liveConfig = path.join(root, 'config-live');
mkdirSync(liveConfig, { recursive: true });
const bridgeToken = 'test-bearer-token-abcdef123456';
const receivedAuth = [];

const mockBridge = http.createServer((req, res) => {
  receivedAuth.push(req.headers.authorization);
  if (req.headers.authorization !== `Bearer ${bridgeToken}`) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, code: 'UNAUTHORIZED', error: 'bad token' }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  if (req.url === '/v1/status') {
    res.end(JSON.stringify({ ok: true, mode: 'live', activeServersCount: 1, allowControl: true }));
    return;
  }
  if (req.url?.startsWith('/v1/servers/srv_1/logs')) {
    res.end(JSON.stringify({
      ok: true,
      mode: 'live',
      serverId: 'srv_1',
      running: true,
      lines: [{ seq: 1, stream: 'stderr', text: 'Error: EADDRINUSE', isError: true }],
      totalBuffered: 1,
      nextSeq: 1,
      truncated: false,
    }));
    return;
  }
  if (req.url === '/v1/ports') {
    res.end(JSON.stringify({
      ok: true,
      mode: 'live',
      ports: [
        { port: 3000, pid: 1234, processName: 'node', protected: false },
        { port: 445, pid: 4, processName: 'System', protected: true },
      ],
    }));
    return;
  }
  if (req.url === '/v1/servers/srv_1/start' && req.method === 'POST') {
    res.end(JSON.stringify({ ok: true, mode: 'live', serverId: 'srv_1', pid: 4321, port: 3000, portReady: true }));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: 'not found' }));
});

await new Promise((resolve) => mockBridge.listen(0, '127.0.0.1', resolve));
const { port: bridgePort } = mockBridge.address();
writeFileSync(path.join(liveConfig, 'bridge.json'), JSON.stringify({
  version: 2,
  pid: process.pid,
  port: bridgePort,
  token: bridgeToken,
  startedAt: Date.now(),
}));

const liveReplies = await runMcpSession({ SPRINT_CONFIG_DIR: liveConfig }, [
  { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'sprint_status', arguments: {} } },
  { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'sprint_logs', arguments: { serverId: 'srv_1', onlyErrors: true } } },
  { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'sprint_ports', arguments: {} } },
  { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'sprint_start', arguments: { serverId: 'srv_1', waitForPortMs: 2000 } } },
  { jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'sprint://servers/srv_1/logs' } },
]);

mockBridge.close();

assert.equal(receivedAuth.every((header) => header === `Bearer ${bridgeToken}`), true);
assert.equal(JSON.parse(liveReplies[0].result.content[0].text).mode, 'live');
assert.equal(liveReplies[1].result.content[0].text, 'actif, nextSeq=1\n! Error: EADDRINUSE');
assert.equal(
  liveReplies[2].result.content[0].text,
  '3000 node pid=1234\n1 système masqué(s) (includeSystem).',
  'protected system ports should be filtered by default, and the reply says so',
);
assert.equal(JSON.parse(liveReplies[3].result.content[0].text).pid, 4321);
assert.equal(JSON.parse(liveReplies[4].result.contents[0].text).lines[0].isError, true);

// 9. Compact replies: small, without hiding anything silently
const toolsSize = JSON.stringify(offlineReplies[1].result.tools).length;
assert.ok(toolsSize < 4200, `tool definitions are loaded in every AI session, keep them short (${toolsSize} chars)`);

const catalogue = {
  ok: true,
  mode: 'live',
  projects: [
    { id: 'prj_a', name: 'Boutique', root: 'D:\\Dev\\shop', color: '#fff', servers: [
      { id: 'srv_a', name: 'Web', command: 'npm run dev', port: 3000, state: 'running', pid: 12, ramLimit: null, cpuUsage: 1.23456, uptimeMs: 61000, envKeys: ['KEY'] },
      { id: 'srv_b', name: 'API', command: 'npm run api', port: 0, state: 'stopped', lastExitCode: 1, envKeys: [] },
    ] },
    { id: 'prj_b', name: 'Blog', root: 'D:\\Dev\\shop-blog', servers: [] },
  ],
};
assert.equal(
  formatResult('sprint_list', catalogue),
  'live, 2 projets. Détail : query.\nBoutique [prj_a]\n- Web [srv_a] :3000 actif\n- API [srv_b] crash (1)\nBlog [prj_b]',
);
const found = (query) => JSON.parse(formatResult('sprint_list', catalogue, { query })).projects.map((p) => p.id);
assert.deepEqual(found('srv_b'), ['prj_a']);
assert.deepEqual(found('blog'), ['prj_b']);
assert.deepEqual(found('d:/dev/shop-blog/src'), ['prj_b'], 'a subfolder finds its own project only');
const detail = JSON.parse(formatResult('sprint_list', catalogue, { query: 'boutique' })).projects[0].servers[0];
assert.deepEqual(detail, { id: 'srv_a', name: 'Web', command: 'npm run dev', port: 3000, state: 'running', pid: 12, cpuUsage: 1.2, envKeys: ['KEY'], uptimeS: 61 });
assert.match(formatResult('sprint_list', catalogue, { query: 'absent' }), /Aucun projet/);

const logs = (texts, args) => formatResult('sprint_logs', {
  ok: true, running: false, nextSeq: 9, truncated: false, lines: texts.map((text) => ({ text, isError: false })),
}, args);
assert.equal(logs(['a', 'a', '', 'b']), 'arrêté, nextSeq=9\na (×2)\nb');
assert.match(logs(['x'.repeat(1000)]), /…\[\+400 car\.\]$/);
assert.ok(logs(['x'.repeat(1000)], { lines: 1 }).endsWith('x'.repeat(1000)), 'a few lines are never cut');
const many = logs(Array.from({ length: 500 }, (_, i) => `${i} ${'y'.repeat(200)}`));
assert.ok(many.length < 17000);
assert.match(many, /plus anciennes omises/);
assert.match(many, /\n499 y+$/, 'the newest lines are kept');

const started = JSON.parse(formatResult('sprint_start', { ok: true, mode: 'live', serverId: 's', pid: 1, port: 80, portReady: false }));
assert.equal(started.portReady, false, 'a port that never answered must stay visible');
const auditText = formatResult('sprint_env_audit', envAudit);
assert.deepEqual(JSON.parse(auditText).missingFromEnv, ['MISSING_SECRET']);
assert.equal(auditText.includes('secret-token'), false);

// Cleanup temp directory
rmSync(root, { recursive: true, force: true });

console.log('mcp ok');
