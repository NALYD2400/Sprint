const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { entry, projects } = require('./fixtures/ui.cjs');

(async () => {
  const { createServer } = await import('vite');
  const server = await createServer({ logLevel: 'silent', server: { host: '127.0.0.1', port: 0, strictPort: true } });
  await server.listen();
  const base = 'http://127.0.0.1:' + server.httpServer.address().port;
  const art = path.resolve('test-results');
  fs.mkdirSync(art, { recursive: true });
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.SPRINT_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined), headless: true });
    const page = await browser.newPage({ viewport: { width: 1320, height: 860 } });
    const errors = [], results = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const check = (condition, label) => { if (!condition) throw new Error(label); results.push(label); };
    await page.route(base + '/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/__flows.js') return route.fulfill({ contentType: 'text/javascript', body: entry });
      if (url.pathname === '/') {
        const response = await route.fetch();
        const html = (await response.text()).replace(/src="\/src\/main\.jsx[^"]*"/, 'src="/__flows.js"');
        return route.fulfill({ response, body: html });
      }
      return route.continue();
    });
    await page.route('https://api.github.com/**', (route) => route.fulfill({ json: { tag_name: 'v0.5.4', assets: [] } }));
    await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route(/^http:\/\/localhost:300[01]\//, (route) => route.fulfill({ contentType: 'text/html', body: '<p>Site de test</p>' }));
    await page.addInitScript(() => {
      localStorage.setItem('portly_cfg_canvas', 'false');
      localStorage.setItem('portly_cfg_notif_windows', 'false');
      localStorage.setItem('sprint_ui_prefs', JSON.stringify({ theme: 'light', textSize: 'md', reduceMotion: 'on', sidebarCollapsed: false }));
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => {
        if (window.__failClipboard) throw new Error('Presse-papier indisponible');
        window.__clipboard = text;
      } }, configurable: true });
    });
    const emit = (payload) => page.evaluate((payload) => window.__emit('server-status-changed', payload), payload);
    const commands = () => page.evaluate(() => window.__commands);
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Tableau de bord', exact: true }).waitFor();
    await page.keyboard.press('Control+2');
    const stopped = page.locator('[data-server-id="server3"]');
    await page.evaluate(() => { window.__holdStart = true; });
    await stopped.getByRole('button', { name: 'Lancer', exact: true }).evaluate((button) => { button.click(); button.click(); });
    await stopped.getByRole('status').waitFor();
    check((await commands()).filter((item) => item.cmd === 'start_server_cmd' && item.args.serverId === 'server3').length === 1,
      'rapid clicks on a project server start it only once');
    check(await stopped.getByRole('button', { name: 'Démarrage…', exact: true }).isDisabled(), 'pending launch is visible and disabled');
    await page.keyboard.press('Control+5');
    await page.locator('.sidebar-log-add').click();
    await page.locator('.logs-picker-menu').getByRole('button', { name: /Serveur arrêté/ }).click();
    await page.locator('.logs-active-server[data-server-id="server3"]').waitFor();
    check(
      (await page.locator('.logs-active-server .logs-server-action').isDisabled()) &&
      (await page.locator('.sprint-loader').isVisible()),
      'operation remains protected when navigating to logs'
    );
    await page.evaluate(() => { window.__holdStart = false; window.__resolveStart(); });
    await page.getByRole('button', { name: 'Lancer le serveur · Console 1', exact: true }).waitFor({ state: 'visible' });
    await page.keyboard.press('Control+2');
    await stopped.getByRole('button', { name: 'Lancer', exact: true }).waitFor();
    check(await stopped.getByRole('button', { name: 'Lancer', exact: true }).isEnabled(), 'finished operation releases its lock');

    const running = page.locator('[data-server-id="server1"]');
    const beforeRestart = (await commands()).length;
    await page.evaluate(() => { window.__holdStop = true; });
    await running.getByRole('button', { name: /^Redémarrer / }).evaluate((button) => { button.click(); button.click(); });
    await running.getByRole('status').waitFor();
    check(!(await commands()).slice(beforeRestart).some((item) => item.cmd === 'start_server_cmd'), 'restart waits for the stop to finish');
    check(await running.getByRole('button', { name: /^Redémarrer / }).isDisabled(), 'restart prevents duplicate operations');
    await page.evaluate(() => { window.__holdStop = false; window.__resolveStop(); });
    await running.getByRole('status').waitFor({ state: 'hidden' });
    const sequence = (await commands()).slice(beforeRestart).filter((item) => /^(start|stop)_server_cmd$/.test(item.cmd));
    check(sequence.length === 2 && sequence[0].cmd === 'stop_server_cmd' && sequence[1].cmd === 'start_server_cmd',
      'restart performs exactly one stop followed by one start');
    const beforeFailure = (await commands()).length;
    await page.evaluate(() => { window.__failStop = true; });
    await running.getByRole('button', { name: /^Redémarrer / }).click();
    await page.getByText('Redémarrage impossible', { exact: true }).waitFor();
    check(!(await commands()).slice(beforeFailure).some((item) => item.cmd === 'start_server_cmd'), 'failed stop never launches a replacement process');
    check(await running.getByRole('button', { name: /^Redémarrer / }).isEnabled(), 'failed restart can be retried');
    await page.evaluate(() => { window.__failStop = false; });

    await emit({ server_id: 'server2', state: 'stopped', intentional: false, exit_code: 1 });
    const crashed = page.locator('[data-server-id="server2"]');
    await crashed.getByRole('button', { name: /Arrêt inattendu/ }).waitFor();
    check(await crashed.getByRole('button', { name: /Arrêt inattendu/ }).getAttribute('title') === 'Code de sortie 1', 'unexpected exit includes its actual exit code');
    const crashToasts = await page.evaluate(() => window.__toasts.filter((toast) => toast.title === 'Arrêt inattendu').length);
    await emit({ server_id: 'server2', state: 'stopped', intentional: false, exit_code: 1 });
    check(await page.evaluate(() => window.__toasts.filter((toast) => toast.title === 'Arrêt inattendu').length) === crashToasts,
      'repeated stopped events do not duplicate the crash notification');
    check(await crashed.getByRole('button', { name: /Arrêt inattendu/ }).isVisible(), 'duplicate status preserves the crash explanation');
    await crashed.getByRole('button', { name: /Arrêt inattendu/ }).click();
    await page.locator('.logs-active-server[data-server-id="server2"]').waitFor();
    check((await page.locator('.logs-active-server').getAttribute('data-server-id')) === 'server2', 'crash action opens the matching console');
    await emit({ server_id: 'server1', state: 'stopped', intentional: true, exit_code: null });
    await page.keyboard.press('Control+2');
    check(await running.getByRole('button', { name: /Arrêt inattendu/ }).count() === 0, 'manual stop does not claim a crash');
    await emit({ server_id: 'server1', state: 'running', pid: 1234, intentional: false });
    await page.screenshot({ path: art + '/sprint-server-controls-crash-light.png' });

    await emit({ server_id: 'server2', state: 'running', pid: 1235, intentional: false });
    const beforeAuto = (await commands()).length;
    await page.evaluate(() => { localStorage.setItem('sprint_cfg_autorestart', 'true'); window.__holdStart = true; });
    await emit({ server_id: 'server2', state: 'stopped', intentional: false, exit_code: 2 });
    await crashed.getByRole('status').waitFor();
    check((await commands()).slice(beforeAuto).filter((item) => item.cmd === 'start_server_cmd').length === 1,
      'auto restart uses the same server operation');
    check(await crashed.getByRole('button', { name: 'Démarrage…', exact: true }).isDisabled(),
      'auto restart protects the manual control while starting');
    await page.evaluate(() => {
      localStorage.setItem('sprint_cfg_autorestart', 'false'); window.__holdStart = false; window.__resolveStart();
    });
    await crashed.getByRole('status').waitFor({ state: 'hidden' });

    await page.getByRole('button', { name: 'Options du projet', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Copier le chemin', exact: true }).click();
    check(await page.evaluate(() => window.__clipboard) === projects[0].root, 'copy project path writes the real project directory');
    check(await page.evaluate(() => window.__toasts.some((toast) => toast.title === 'Chemin copié')), 'successful copy gives feedback');
    await page.evaluate(() => { window.__failClipboard = true; });
    await page.getByRole('button', { name: 'Options du projet', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Copier le chemin', exact: true }).click();
    await page.getByText('Copie impossible', { exact: true }).waitFor();
    check(await page.evaluate(() => window.__toasts.at(-1).title) === 'Copie impossible', 'failed clipboard operation reports an error');
    await page.evaluate(() => { window.__failClipboard = false; });

    const revealPreviewControls = async () => {
      const btn = page.getByRole('button', { name: 'Afficher les commandes', exact: true });
      if (await btn.count()) await btn.click();
    };
    const activePreview = page.locator('.preview-active-server');
    const firstPreviewId = projects[0].servers[0].id;
    const secondPreviewId = projects[0].servers[1].id;
    await page.keyboard.press('Control+3');
    await page.locator('.workspace-launcher-row-select').first().click();
    await page.locator(`.preview-active-server[data-server-id="${firstPreviewId}"]`).waitFor();
    await revealPreviewControls();
    await page.getByRole('button', { name: 'Mobile', exact: true }).click();
    await page.getByRole('combobox', { name: 'Zoom de l’aperçu' }).selectOption('actual');
    await page.getByRole('textbox', { name: 'Adresse de l’aperçu' }).fill('/page-memorisee');
    await page.getByRole('textbox', { name: 'Adresse de l’aperçu' }).press('Enter');
    await page.keyboard.press('Control+2');
    await page.keyboard.press('Control+3');
    await revealPreviewControls();
    check(await page.getByRole('textbox', { name: 'Adresse de l’aperçu' }).inputValue() === 'http://localhost:3000/page-memorisee', 'preview remembers its page after switching views');
    check(await page.getByRole('button', { name: 'Mobile', exact: true }).getAttribute('aria-pressed') === 'true', 'preview remembers its device mode');
    check(await page.getByRole('combobox', { name: 'Zoom de l’aperçu' }).inputValue() === 'actual', 'preview remembers its zoom');
    await page.keyboard.press('Control+2');
    await page.locator('[data-server-id="server2"]').getByRole('button', { name: 'Options du serveur', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Aperçu Web & Devices', exact: true }).click();
    await page.locator(`.preview-active-server[data-server-id="${secondPreviewId}"]`).waitFor();
    check((await activePreview.getAttribute('data-server-id')) === secondPreviewId, 'explicit project action overrides the remembered server');
    await revealPreviewControls();
    check(await page.getByRole('textbox', { name: 'Adresse de l’aperçu' }).inputValue() === 'http://localhost:3001', 'explicit project action opens the requested URL');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Tableau de bord', exact: true }).waitFor();
    await page.keyboard.press('Control+3');
    check((await activePreview.getAttribute('data-server-id')) === secondPreviewId, 'preview remembers its server after reload');
    await revealPreviewControls();
    check(await page.getByRole('button', { name: 'Mobile', exact: true }).getAttribute('aria-pressed') === 'true', 'preview remembers its format after reload');
    check(await page.getByRole('textbox', { name: 'Adresse de l’aperçu' }).inputValue() === 'http://localhost:3001/', 'remembered URL is validated when loading');

    const settings = await page.evaluate(async () => {
      const { readStoredSetting, writeStoredSetting } = await import('/src/lib/settingsStorage.js');
      localStorage.removeItem('sprint_cfg_cleanansi');
      localStorage.setItem('portly_cfg_cleanansi', 'false');
      const old = readStoredSetting('clean_ansi_logs');
      writeStoredSetting('clean_ansi_logs', true);
      return { old, sprint: localStorage.getItem('sprint_cfg_cleanansi'), portly: localStorage.getItem('portly_cfg_cleanansi') };
    });
    check(settings.old === 'false' && settings.sprint === 'true' && settings.portly === 'false', 'legacy preferences are still read and new writes stay on sprint keys');
    await page.evaluate(() => localStorage.setItem('sprint_preview_prefs', JSON.stringify({ serverId: 'removed', url: 'javascript:alert(1)', mode: 'unknown', width: -1 })));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Tableau de bord', exact: true }).waitFor();
    await page.keyboard.press('Control+3');
    const fallbackId = await activePreview.getAttribute('data-server-id');
    check([firstPreviewId, secondPreviewId].includes(fallbackId), 'removed remembered server falls back to an available server');
    await revealPreviewControls();
    check(await page.getByRole('button', { name: 'Ordinateur', exact: true }).getAttribute('aria-pressed') === 'true', 'invalid remembered format uses the default');
    const fallbackPort = fallbackId === firstPreviewId ? 3000 : 3001;
    check(await page.getByRole('textbox', { name: 'Adresse de l’aperçu' }).inputValue() === `http://localhost:${fallbackPort}`, 'invalid remembered URL is never restored');
    // Command palette uses the shared lifecycle and keeps pending operations protected.
    await page.keyboard.press('Control+1');
    const palette = page.getByRole('dialog', { name: 'Rechercher dans Sprint' });
    const paletteSearch = page.getByRole('combobox', { name: 'Recherche de commandes' });
    const openCommands = async (query) => {
      await page.keyboard.press('Control+k');
      await paletteSearch.fill(query);
      await palette.getByRole('option').first().waitFor();
    };
    await page.evaluate(() => { window.__holdStart = true; });
    const beforePaletteStart = (await commands()).length;
    await openCommands('lancer Serveur arrêté');
    check(await palette.getByRole('option', { name: /^Démarrer · Serveur arrêté/ }).count() === 1,
      'palette finds start by its lancer alias and server name');
    await paletteSearch.press('Enter');
    await palette.waitFor({ state: 'hidden' });
    const paletteStarts = (await commands()).slice(beforePaletteStart).filter((item) => item.cmd === 'start_server_cmd');
    check(paletteStarts.length === 1 && paletteStarts[0].args.serverId === 'server3'
      && paletteStarts[0].args.cwd === projects[0].root
      && paletteStarts[0].args.command === projects[0].servers[2].command,
      'palette starts only the selected server with its real directory and command');
    await openCommands('lancer Serveur arrêté');
    const pendingStart = palette.getByRole('option', { name: /^Démarrer · Serveur arrêté/ });
    check(await pendingStart.isDisabled() && (await pendingStart.innerText()).includes('Démarrage en cours'),
      'reopened palette shows and disables a pending start');
    await paletteSearch.press('Enter');
    check(await palette.isVisible() && (await commands()).slice(beforePaletteStart).filter((item) => item.cmd === 'start_server_cmd').length === 1,
      'Enter cannot repeat a pending command or close its explanation');
    await page.screenshot({ path: art + '/sprint-palette-pending-light.png' });
    await page.evaluate(() => { window.__holdStart = false; window.__resolveStart(); });
    await page.waitForFunction(() => !document.querySelector('.palette-option')?.disabled);
    check(await pendingStart.isEnabled(), 'open palette updates immediately when an operation finishes');
    await paletteSearch.press('Escape');
    await emit({ server_id: 'server3', state: 'running', pid: 2003 });
    await openCommands('3002');
    check((await palette.getByRole('option', { selected: true }).innerText()).startsWith('Logs ·'),
      'generic port search preserves navigation as its default action');
    check(await palette.getByRole('option', { name: /^Arrêter · Serveur arrêté/ }).count() === 1
      && await palette.getByRole('option', { name: /^Redémarrer · Serveur arrêté/ }).count() === 1
      && await palette.getByRole('option', { name: /^Démarrer · Serveur arrêté/ }).count() === 0,
      'port search offers stop and restart for a running server');
    await paletteSearch.fill('arreter Serveur arrêté');
    const beforePaletteStop = (await commands()).length;
    await paletteSearch.press('Enter');
    await palette.waitFor({ state: 'hidden' });
    const paletteStops = (await commands()).slice(beforePaletteStop).filter((item) => item.cmd === 'stop_server_cmd');
    check(paletteStops.length === 1 && paletteStops[0].args.serverId === 'server3', 'unaccented keyboard search stops only its selected server');
    await emit({ server_id: 'server3', state: 'stopped', intentional: true });

    await page.evaluate(() => { window.__holdStop = true; });
    const beforePaletteRestart = (await commands()).length;
    await openCommands('relancer Interface');
    await paletteSearch.press('Enter');
    await palette.waitFor({ state: 'hidden' });
    check(!(await commands()).slice(beforePaletteRestart).some((item) => item.cmd === 'start_server_cmd'),
      'palette restart waits for stop completion');
    await openCommands('relancer Interface');
    check(await palette.getByRole('option', { name: /^Redémarrer · Interface/ }).isDisabled(),
      'pending restart is protected across palette openings');
    await paletteSearch.fill('logs Interface');
    check(await palette.getByRole('option', { name: /^Logs · Interface/ }).isEnabled(),
      'logs remain accessible during a lifecycle operation');
    await paletteSearch.press('Escape');
    await page.evaluate(() => { window.__holdStop = false; window.__resolveStop(); });
    await page.waitForFunction((before) => window.__commands.slice(before).some((item) => item.cmd === 'start_server_cmd'), beforePaletteRestart);
    const paletteSequence = (await commands()).slice(beforePaletteRestart).filter((item) => /^(start|stop)_server_cmd$/.test(item.cmd));
    check(paletteSequence.length === 2 && paletteSequence[0].cmd === 'stop_server_cmd'
      && paletteSequence[1].cmd === 'start_server_cmd' && paletteSequence.every((item) => item.args.serverId === 'server1'),
      'palette restart performs exactly one stop and one start for the same server');

    await page.evaluate(() => { window.__failStop = true; });
    const beforePaletteFailure = (await commands()).length;
    await openCommands('relancer Interface');
    await paletteSearch.press('Enter');
    await palette.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => window.__toasts.at(-1)?.title === 'Redémarrage impossible');
    check(!(await commands()).slice(beforePaletteFailure).some((item) => item.cmd === 'start_server_cmd'),
      'failed palette stop reports the error and never starts a replacement');
    await page.evaluate(() => { window.__failStop = false; window.__failStart = true; });
    await openCommands('lancer Serveur arrêté');
    await paletteSearch.press('Enter');
    await palette.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => window.__toasts.at(-1)?.title === 'Lancement impossible');
    await page.evaluate(() => { window.__failStart = false; });
    await openCommands('lancer Serveur arrêté');
    check(await palette.getByRole('option', { name: /^Démarrer · Serveur arrêté/ }).isEnabled(),
      'failed palette start releases its lock for retry');
    await paletteSearch.press('Escape');
    await emit({ server_id: 'server3', state: 'starting' });
    await openCommands('lancer Serveur arrêté');
    check(await palette.getByRole('option', { name: /^Démarrer · Serveur arrêté/ }).isDisabled(),
      'starting backend state blocks commands even without a local operation');
    await paletteSearch.press('Escape');
    await emit({ server_id: 'server3', state: 'stopped', intentional: true });
    await openCommands('3000');
    await page.evaluate(async () => {
      const { applyPrefs, loadPrefs } = await import('/src/lib/prefs.js');
      applyPrefs({ ...loadPrefs(), theme: 'dark' });
    });
    await page.setViewportSize({ width: 960, height: 620 });
    check(await palette.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1), 'palette lifecycle commands fit the minimum window size');
    await page.screenshot({ path: art + '/sprint-palette-actions-dark.png' });

    await paletteSearch.press('Escape');
    await page.keyboard.press('Control+2');
    await page.evaluate(() => {
      window.__projects = [...window.__projects, {
        id: 'desktop-fixture', name: 'Application Bureau', root: 'D:/Bureau', color: '#a855f7',
        servers: [{ id: 'desktop-server', name: 'App locale', command: 'cargo run', port: 0, ramLimit: null, state: 'stopped', env: {} }],
      }];
      window.dispatchEvent(new Event('focus'));
    });
    const desktopServer = page.locator('[data-server-id="desktop-server"]');
    await desktopServer.getByRole('button', { name: 'Options du serveur', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Modifier le serveur', exact: true }).click();
    const editor = page.getByRole('dialog');
    check(await editor.getByRole('spinbutton', {name: 'Port', exact: true}).inputValue() === '', 'a server without a port opens with an empty port');
    await editor.getByRole('button', {name: 'Options avancées', exact: true}).click();
    check(await editor.getByRole('spinbutton', {name: 'Mémoire maximale (Mo)'}).inputValue() === '', 'disabled RAM guard stays disabled in the form');
    await editor.getByRole('textbox', {name: 'Nom', exact: true}).fill('Application renommée');
    await page.evaluate(() => {
      window.__projects = [...window.__projects, {
        id: 'mcp-fixture', name: 'Projet ajouté via MCP', root: 'D:/MCP', color: '#a855f7', servers: [],
      }];
    });
    await editor.getByRole('button', {name: 'Enregistrer', exact: true}).click();
    await page.locator('[data-project-id="mcp-fixture"]').waitFor();
    const change = (await commands()).findLast(item => item.cmd === 'change_projects_cmd').args.change;
    check(change.name === 'Application renommée' && !('port' in change) && !('ramLimit' in change),
      'server rename sends only the edited field and preserves a project added externally');

    await page.keyboard.press('Control+n');
    const addProject = page.getByRole('dialog', { name: 'Ajouter un projet' });
    await addProject.getByRole('button', { name: 'Parcourir' }).click();
    await addProject.getByLabel('Nom du projet').fill('Projet en cours de saisie');
    await page.keyboard.press('Escape');
    await addProject.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+n');
    check(await addProject.getByLabel('Dossier du projet').inputValue() === projects[0].root,
      'reopening the add-project form keeps the selected folder');
    check(await addProject.getByLabel('Nom du projet').inputValue() === 'Projet en cours de saisie',
      'reopening the add-project form keeps the draft name');
    await addProject.getByRole('button', { name: 'Ajouter le projet' }).click();
    await addProject.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+n');
    check(await addProject.getByLabel('Dossier du projet').inputValue() === '',
      'saving the project clears the draft for the next addition');
    await page.keyboard.press('Escape');

    check(errors.length === 0, 'no browser errors');
    fs.writeFileSync(path.join(art, 'server-flows-report.json'), JSON.stringify({ checks: results.length, results, errors }, null, 2));
    console.log(JSON.stringify({ checks: results.length, errors }, null, 2));
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
