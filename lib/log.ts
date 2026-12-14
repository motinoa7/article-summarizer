type LogLevel = "info" | "warn" | "error";

/** One JSON line per event, so the runtime logs can be searched by field. */
export function log(level: LogLevel, event: string, fields: Record<string, unknown> = {}) {
  console[level === "info" ? "log" : level](JSON.stringify({ level, event, ...fields }));
}

/**
 * A short description of anything that can be thrown. A database client hands
 * back plain error objects, not Error instances, and those would otherwise be
 * logged as "[object Object]".
 */
export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (typeof message === "string") {
      return typeof code === "string" && code ? `${code}: ${message}` : message;
    }
  }
  return String(error);
}
