const { mcpServerPath } = require('./fixtures/ui.cjs');

const EXPECTED_UNIVERSAL = JSON.stringify(
  {
    mcpServers: {
      sprint: {
        command: 'node',
        args: [String(mcpServerPath)],
      },
    },
  },
  null,
  2,
);

async function verifyMcpConnect(page, check) {
  const nav = page.getByRole('navigation', { name: 'Sections des paramètres' });
  await page.getByRole('button', { name: 'Paramètres', exact: true }).click();
  await page.getByRole('heading', { name: 'Paramètres', exact: true }).waitFor();
  check((await nav.getByRole('button').count()) === 4, 'settings are consolidated into 4 sections');
  await nav.getByRole('button', { name: 'Intégrations & données', exact: true }).click();
  const mcpButton = page.getByRole('button', { name: 'MCP', exact: true });
  await mcpButton.waitFor();
  check(
    await page.getByRole('heading', { name: 'Connecter une IA (MCP)', exact: true }).isVisible(),
    'mcp connect sits in the integrations section',
  );
  check(
    await page.locator('.mcp-status-pill.is-live').isVisible(),
    'mcp live bridge status indicator is visible',
  );
  const mark = mcpButton.locator('.mcp-mark canvas');
  await mark.waitFor();
  check(
    await mark.evaluate((node) => {
      const { width, height } = node.getBoundingClientRect();
      if (!width || !height) return false;
      const { data } = node.getContext('2d').getImageData(0, 0, node.width, node.height);
      return data.some((value, i) => i % 4 === 3 && value > 200);
    }),
    'mcp button uses the sprint mascot',
  );

  await mcpButton.click();
  await page.getByRole('button', { name: 'Copié', exact: true }).waitFor();
  check((await page.getByRole('dialog').count()) === 0, 'mcp click copies directly without modal');
  check(
    (await page.evaluate(() => window.__clipboard)) === EXPECTED_UNIVERSAL,
    'mcp button copies the universal mcpServers JSON config',
  );
  await page.getByRole('button', { name: 'Tester', exact: true }).click();
  await page.waitForFunction(() => window.__toasts.some((t) => t.title === 'Serveur MCP opérationnel'));
  await nav.getByRole('button', { name: 'À propos & aide', exact: true }).click();
  check(await page.getByRole('button', { name: 'Mises à jour', exact: true }).isVisible(), 'about actions stay available');
}

module.exports = { verifyMcpConnect, EXPECTED: EXPECTED_UNIVERSAL, mcpServerPath };

if (require.main === module) {
  const { chromium } = require('playwright');
  const { entry } = require('./fixtures/ui.cjs');

  (async () => {
    const { createServer } = await import('vite');
    const server = await createServer({
      logLevel: 'silent',
      server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false },
    });
    await server.listen();
    const base = 'http://127.0.0.1:' + server.httpServer.address().port;
    let browser;
    const results = [];
    const errors = [];
    const check = (condition, label) => {
      if (!condition) throw new Error(label);
      results.push(label);
    };
    try {
      const channel = process.env.SPRINT_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined);
      browser = await chromium.launch({
        channel,
        headless: true,
        args: ['--disable-features=LocalNetworkAccessChecks'],
      });
      const page = await browser.newPage({ viewport: { width: 1320, height: 860 } });
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route(base + '/**', async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/__layout-test-entry.js') {
          return route.fulfill({ contentType: 'text/javascript', body: entry });
        }
        if (url.pathname === '/') {
          const response = await route.fetch();
          const html = await response.text();
          const body = html.replace(/src="\/src\/main\.jsx[^"]*"/, 'src="/__layout-test-entry.js"');
          return route.fulfill({ response, body });
        }
        return route.continue();
      });
      await page.route('https://api.github.com/**', (route) => route.fulfill({ json: { tag_name: 'v0.5.2', assets: [] } }));
      await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ contentType: 'text/css', body: '' }));
      await page.addInitScript(() => {
        if (window !== window.top) return;
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: async (value) => { window.__clipboard = value; } },
        });
        localStorage.setItem('portly_cfg_canvas', 'false');
        localStorage.setItem(
          'sprint_ui_prefs',
          JSON.stringify({ theme: 'dark', textSize: 'md', reduceMotion: 'on', sidebarCollapsed: true }),
        );
      });
      await page.goto(base, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { name: 'Tableau de bord', exact: true }).waitFor();
      await verifyMcpConnect(page, check);
      check(!errors.length, 'no browser errors: ' + errors.join(' | '));
      console.log(JSON.stringify({ checks: results.length, results, errors }, null, 2));
    } finally {
      await browser?.close();
      await server.close();
    }
  })().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
