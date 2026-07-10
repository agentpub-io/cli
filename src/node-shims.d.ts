// Minimal ambient declarations for the Node built-ins this CLI uses.
// Kept deliberately small so the package depends on ZERO runtime packages and
// only typescript + vitest as dev deps (no @types/node).

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  platform: string;
  cwd(): string;
  exit(code?: number): never;
  stdout: { write(chunk: string): boolean; isTTY?: boolean };
  stderr: { write(chunk: string): boolean; isTTY?: boolean };
};

declare const console: {
  log(...args: unknown[]): void;
  error(...args: unknown[]): void;
};

declare class Buffer extends Uint8Array {
  static from(data: string, encoding?: string): Buffer;
  static concat(list: Uint8Array[]): Buffer;
  toString(encoding?: string): string;
}

interface FetchResponse {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}
interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
}
declare const fetch: (url: string, init?: FetchInit) => Promise<FetchResponse>;

declare function setTimeout(handler: () => void, ms: number): unknown;

declare class URL {
  constructor(input: string, base?: string);
  pathname: string;
}

declare module "node:fs" {
  export function existsSync(path: string): boolean;
  export function mkdirSync(
    path: string,
    opts?: { recursive?: boolean; mode?: number },
  ): void;
  export function writeFileSync(
    path: string,
    data: string,
    opts?: { mode?: number },
  ): void;
  export function readFileSync(path: string): Buffer;
  export function chmodSync(path: string, mode: number): void;
  export function rmSync(path: string, opts?: { force?: boolean }): void;
  export function readdirSync(
    path: string,
    opts: { withFileTypes: true },
  ): Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
}

declare module "node:path" {
  export function basename(path: string): string;
  export function join(...parts: string[]): string;
  export function relative(from: string, to: string): string;
  export const sep: string;
}

declare module "node:os" {
  export function homedir(): string;
}

declare module "node:crypto" {
  export function createHash(algorithm: string): {
    update(data: Uint8Array): { digest(encoding: string): string };
  };
}

declare module "node:child_process" {
  export function spawn(
    command: string,
    args: string[],
    opts?: { stdio?: string; detached?: boolean },
  ): { unref(): void; on(event: string, cb: (err: unknown) => void): void };
}
