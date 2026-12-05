/**
 * The answer to "ask another plugin": one of three, never a guess.
 * - `ok`: the plugin answered;
 * - `absent`: the plugin isn't installed or running there, or is too old to have the method (`no-method`);
 * - `unknown`: couldn't ask (no connection, a timeout, the call failed). "Couldn't ask" is never "has nothing".
 * The outcomes match the plugin kit's `call-plugin` module, so this file is swapped for it once that is released.
 */
export type PluginAnswer<T> =
  | { status: "ok"; value: T }
  | { status: "absent"; reason: "not-installed" | "no-method" }
  | {
      status: "unknown";
      reason: "timeout" | "unreachable" | "error";
      message: string;
    };

export type Invoke = (
  pluginId: string,
  method: string,
  input: unknown,
) => Promise<unknown>;

export class TimeoutError extends Error {}
/** Thrown by an invoke that has no connection to ask through. */
export class UnreachableError extends Error {}
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Paseo's own wording (plugins/runtime.js): not installed or stopped, or no such RPC. */
export function classifyFailure(
  pluginId: string,
  error: unknown,
): PluginAnswer<never> {
  const text = message(error);
  if (text.includes(`Plugin is not available: ${pluginId}`))
    return { status: "absent", reason: "not-installed" };
  if (/does not contribute RPC/.test(text))
    return { status: "absent", reason: "no-method" };
  return {
    status: "unknown",
    reason:
      error instanceof TimeoutError
        ? "timeout"
        : error instanceof UnreachableError
          ? "unreachable"
          : "error",
    message: text.slice(0, 200),
  };
}
