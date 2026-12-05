import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import {
  classifyFailure,
  TimeoutError,
  UnreachableError,
  type Invoke,
  type PluginAnswer,
} from "../shared/plugin-answer";

/**
 * Calling another plugin on this host. Plugin RPC goes through the daemon, so Transfer's server opens one local
 * daemon connection, shared and closed on unload. Answers are `PluginAnswer`s (shared/plugin-answer.ts).
 */
export async function callPlugin<T>(
  invoke: Invoke,
  pluginId: string,
  method: string,
  input: unknown,
  { timeoutMs = 10_000 }: { timeoutMs?: number } = {},
): Promise<PluginAnswer<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      invoke(pluginId, method, input),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new TimeoutError(`${pluginId} didn't answer in time`)),
          timeoutMs,
        );
      }),
    ]);
    return { status: "ok", value: value as T };
  } catch (error) {
    return classifyFailure(pluginId, error);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface Client {
  connect(): Promise<void>;
  close(): Promise<void>;
  invokePluginRpc: Invoke;
}

/** The daemon's address for a plugin on it: PASEO_DAEMON_URL, else config.json's TCP listen on loopback. */
export async function localDaemonUrl(home: string): Promise<string> {
  if (process.env.PASEO_DAEMON_URL) return process.env.PASEO_DAEMON_URL;
  const config = JSON.parse(
    await fs.readFile(path.join(home, "config.json"), "utf8"),
  );
  const listen: unknown = config?.daemon?.listen;
  const tcp =
    typeof listen === "string"
      ? /^(?:tcp:\/\/)?(?:\[?[\w.:]*\]?):(\d+)$/.exec(listen)
      : null;
  if (!tcp)
    throw new Error(
      "This host's daemon listens on a socket; set PASEO_DAEMON_URL for Transfer.",
    );
  return `ws://127.0.0.1:${tcp[1]}/ws`;
}

async function openClient(home: string): Promise<Client> {
  // The client Paseo ships with the daemon that runs this plugin, as other plugins load it.
  const require = createRequire(
    process.argv[1] ?? path.join(process.cwd(), "index.js"),
  );
  const { DaemonClient } = require(
    ["@getpaseo", "client", "internal", "daemon-client"].join("/"),
  ) as { DaemonClient: new (options: Record<string, unknown>) => Client };
  const credential = path.join(home, "local-credential");
  const client = new DaemonClient({
    url: await localDaemonUrl(home),
    clientId: "transfer-plugin-calls",
    clientType: "cli",
    reconnect: { enabled: false },
    connectTimeoutMs: 5_000,
    suppressSendErrors: true,
    localCredential: async () =>
      (await fs.readFile(credential, "utf8").catch(() => "")).trim() ||
      undefined,
    ...(process.env.PASEO_PASSWORD
      ? { password: process.env.PASEO_PASSWORD }
      : {}),
  });
  await client.connect();
  return client;
}

/** One lazily opened local connection; a call that couldn't ask drops it so the next one reopens. */
export function createPluginCaller(
  options: {
    home?: string;
    open?: (home: string) => Promise<Client>;
  } = {},
) {
  const home =
    options.home ?? process.env.PASEO_HOME ?? path.join(homedir(), ".paseo");
  const open = options.open ?? openClient;
  let client: Promise<Client> | null = null;
  const drop = async () => {
    const current = client;
    client = null;
    await current?.then((c) => c.close()).catch(() => undefined);
  };
  return {
    async call<T>(
      pluginId: string,
      method: string,
      input: unknown,
      timeoutMs = 10_000,
    ): Promise<PluginAnswer<T>> {
      const invoke: Invoke = async (...args) => {
        client ??= open(home);
        const connected = await client.catch((error: unknown) => {
          throw new UnreachableError(
            error instanceof Error ? error.message : String(error),
          );
        });
        return connected.invokePluginRpc(...args);
      };
      const answer = await callPlugin<T>(invoke, pluginId, method, input, {
        timeoutMs,
      });
      if (answer.status === "unknown") await drop();
      return answer;
    },
    dispose: drop,
  };
}
