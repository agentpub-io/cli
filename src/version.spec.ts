import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

// Guards the version constant in cli.ts against drifting from package.json —
// v0.1.0 shipped with the constant stale, so `--version` lied. Text-based (not
// an import) because importing cli.ts would execute the CLI entrypoint.
describe("version drift guard", () => {
  test("cli.ts VERSION matches package.json version", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(
      readFileSync(join(here, "..", "package.json"), "utf8"),
    ) as { version: string };
    const source = readFileSync(join(here, "cli.ts"), "utf8");
    const match = source.match(/const VERSION = "([^"]+)"/);
    expect(match?.[1]).toBe(pkg.version);
  });
});
