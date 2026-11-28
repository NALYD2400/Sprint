/** Configuration MCP universelle (JSON mcpServers) pour le serveur local de Sprint. */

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
