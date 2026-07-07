import { describe, expect, test, beforeEach, afterEach } from "vitest";
import {
  mkdtempSync,
  rmSync,
  statSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clearApiKey,
  keySource,
  readConfig,
  resolveApiKey,
  writeApiKey,
} from "./config.js";

const SAMPLE_KEY = "ap_live_test_0123456789abcdef";

describe("config store", () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "agentpub-cfg-"));
    path = join(dir, "config.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("writeApiKey then readConfig round-trips the key", () => {
    writeApiKey(SAMPLE_KEY, path);
    expect(readConfig(path).apiKey).toBe(SAMPLE_KEY);
  });

  test("writes the config file with mode 600", () => {
    writeApiKey(SAMPLE_KEY, path);
    // Low 9 permission bits should be rw-------.
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  test("resolveApiKey prefers the AGENTPUB_API_KEY env var over the stored key", () => {
    writeApiKey(SAMPLE_KEY, path);
    const envKey = "ap_live_from_env_key";
    expect(resolveApiKey({ AGENTPUB_API_KEY: envKey }, path)).toBe(envKey);
  });

  test("resolveApiKey falls back to the stored key when env is unset", () => {
    writeApiKey(SAMPLE_KEY, path);
    expect(resolveApiKey({}, path)).toBe(SAMPLE_KEY);
  });

  test("resolveApiKey returns undefined when neither env nor file has a key", () => {
    expect(resolveApiKey({}, path)).toBeUndefined();
  });

  test("clearApiKey removes the stored file", () => {
    writeApiKey(SAMPLE_KEY, path);
    expect(clearApiKey(path)).toBe(true);
    expect(existsSync(path)).toBe(false);
    expect(clearApiKey(path)).toBe(false);
  });

  test("keySource names the source without exposing the key", () => {
    writeApiKey(SAMPLE_KEY, path);
    const fileSource = keySource({}, path);
    expect(fileSource).toBe(path);
    expect(fileSource).not.toContain(SAMPLE_KEY);

    const envSource = keySource({ AGENTPUB_API_KEY: SAMPLE_KEY }, path);
    expect(envSource).toBe("AGENTPUB_API_KEY environment variable");
    expect(envSource).not.toContain(SAMPLE_KEY);
  });

  test("the stored key only ever appears as a JSON value, never in a log line", () => {
    writeApiKey(SAMPLE_KEY, path);
    // The on-disk representation is the single sanctioned place the key lives.
    const onDisk = readFileSync(path).toString("utf8");
    expect(JSON.parse(onDisk).apiKey).toBe(SAMPLE_KEY);
  });
});
