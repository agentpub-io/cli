import { ApiError } from "./api.js";

// Typed process exit codes. Agents branch on these WITHOUT parsing prose:
//   0 success · 2 usage/validation · 3 auth required/failed ·
//   4 not found · 5 rate-limited · 7 server/network.
export const EXIT = {
  OK: 0,
  USAGE: 2,
  AUTH: 3,
  NOT_FOUND: 4,
  RATE_LIMITED: 5,
  SERVER: 7,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

// A validation/usage failure detected client-side (bad args, missing dir, no
// interactive input allowed). Carries its own exit code so main() can map it
// straight through without inspecting the message.
export class CliError extends Error {
  readonly code: string;
  readonly exitCode: number;
  readonly hint?: string;
  constructor(message: string, code: string, exitCode: number, hint?: string) {
    super(message);
    this.name = "CliError";
    this.code = code;
    this.exitCode = exitCode;
    this.hint = hint;
  }
}

// Resolve any thrown value to a typed exit code. CliError declares its own;
// ApiError maps by HTTP status; anything else (network, unexpected) is 7.
export function exitCodeForError(e: unknown): number {
  if (e instanceof CliError) return e.exitCode;
  if (e instanceof ApiError) return exitCodeForApi(e.status, e.code);
  return EXIT.SERVER;
}

function exitCodeForApi(status: number, code: string): number {
  if (status === 429) return EXIT.RATE_LIMITED;
  if (status === 401) return EXIT.AUTH;
  if (status === 403) return code === "quota_exceeded" ? EXIT.USAGE : EXIT.AUTH;
  if (status === 404) return EXIT.NOT_FOUND;
  // Pairing lifecycle failures (timeout/consumed/expired) are auth problems.
  if (status === 408 || status === 409 || status === 410) return EXIT.AUTH;
  if (status >= 400 && status < 500) return EXIT.USAGE;
  return EXIT.SERVER;
}
