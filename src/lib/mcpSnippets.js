/** Générateurs de configuration MCP prêts à coller selon le format du client IA. */

export function universalMcpSnippet(serverPath) {
  return JSON.stringify(
    {
      mcpServers: {
        sprint: {
          command: 'node',
          args: [String(serverPath)],
        },
      },
    },
    null,
    2,
  );
}

export function vscodeMcpSnippet(serverPath) {
  return JSON.stringify(
    {
      servers: {
        sprint: {
          type: 'stdio',
          command: 'node',
          args: [String(serverPath)],
        },
      },
    },
    null,
    2,
  );
}

export function claudeCodeCliCommand(serverPath) {
  return `claude mcp add sprint -- node "${String(serverPath)}"`;
}

export const MCP_CLIENT_PRESETS = [
  {
    id: 'universal',
    label: 'MCP',
    hint: 'Format JSON universel (Claude Desktop, Cursor, Antigravity, Windsurf).',
    build: universalMcpSnippet,
  },
  {
    id: 'vscode',
    label: 'VS Code',
    hint: 'Collez dans .vscode/mcp.json (format servers + stdio).',
    build: vscodeMcpSnippet,
  },
  {
    id: 'cli',
    label: 'Commande CLI',
    hint: 'Exécutez dans votre terminal (Claude Code).',
    build: claudeCodeCliCommand,
  },
];
