import { describe, expect, test } from "vitest";
import { mcpConfig, mcpEndpoint } from "./mcp.js";
import { resolveHost } from "./api.js";

describe("mcpEndpoint", () => {
  test("points at ${host}/mcp for the default host", () => {
    expect(mcpEndpoint(resolveHost({}))).toBe("https://agentpub.io/mcp");
  });

  test("honors the AGENTPUB_HOST override", () => {
    expect(
      mcpEndpoint(
        resolveHost({ AGENTPUB_HOST: "https://staging.agentpub.io/" }),
      ),
    ).toBe("https://staging.agentpub.io/mcp");
  });
});

describe("mcpConfig", () => {
  test("emits a paste-ready remote MCP server entry with no embedded key", () => {
    const config = mcpConfig("https://agentpub.io");
    expect(config).toEqual({
      mcpServers: { agentpub: { url: "https://agentpub.io/mcp" } },
    });
    expect(JSON.stringify(config)).not.toContain("Bearer");
  });
});
