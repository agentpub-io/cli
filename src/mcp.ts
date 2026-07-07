// The hosted MCP server endpoint is `${host}/mcp` (Streamable HTTP transport),
// per src/discovery.ts / llms.txt. Clients discover OAuth automatically, so no
// key is embedded here.
export function mcpEndpoint(base: string): string {
  return `${base}/mcp`;
}

export function mcpConfig(base: string): Record<string, unknown> {
  return {
    mcpServers: {
      agentpub: {
        url: mcpEndpoint(base),
      },
    },
  };
}

export function mcpConfigJson(base: string): string {
  return JSON.stringify(mcpConfig(base), null, 2);
}
