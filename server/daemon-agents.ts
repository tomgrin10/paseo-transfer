import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/**
 * Agents as the running daemon reports them. Paseo 0.23 keeps its records in a database, so Transfer never reads
 * Paseo's own files for them. `paseo ls` doesn't print provider session IDs (nor, in older versions, workspaces),
 * so the list comes over the daemon connection, with the client that ships inside the host's own Paseo CLI.
 */
export interface ProviderSession {
  provider: string;
  sessionId: string;
}
export interface DaemonAgent {
  id: string;
  cwd: string;
  workspaceId?: string;
  status: string;
  title: string | null;
  provider: string;
  labels: Record<string, string>;
  archivedAt?: string | null;
  persistence: ProviderSession | null;
}
type Cursor = { epoch: string; seq: number };
interface TimelinePage {
  epoch: string;
  reset: boolean;
  staleCursor: boolean;
  gap: boolean;
  startCursor: Cursor | null;
  hasOlder: boolean;
  /** Position of the latest provider switch; 0 or absent when the chat never switched. */
  activeSegmentStartSeq?: number;
  entries: { item: { type: string; [key: string]: unknown } }[];
}
export interface AgentClient {
  connect(): Promise<void>;
  close(): Promise<void>;
  fetchAgents(options: object): Promise<{
    entries: { agent: DaemonAgent }[];
    pageInfo: { nextCursor: string | null };
  }>;
  fetchAgentTimeline(
    agentId: string,
    options: { direction: "tail" | "before"; limit: number; cursor?: Cursor },
  ): Promise<TimelinePage>;
}

/** Paseo's client, from the CLI this host runs (else from the daemon this plugin runs in). */
async function loadClient(cliPath: string | null) {
  const from: string[] = [];
  if (cliPath) from.push(await fs.realpath(cliPath));
  if (process.argv[1]) from.push(path.resolve(process.argv[1]));
  for (const file of from) {
    const require = createRequire(file);
    // Joined so that no bundler replaces it with a copy that doesn't match the daemon.
    const name = ["@getpaseo", "client", "node"].join("/");
    try {
      require.resolve(name);
    } catch {
      continue;
    }
    return require(name) as {
      createHostClient(
        host: string,
        config: Record<string, unknown>,
      ): AgentClient;
    };
  }
  throw new Error(
    "Transfer can't read this host's conversations: its Paseo command doesn't include Paseo's client. Nothing was transferred. Connect the host in Paseo and transfer from there, or install the Paseo CLI on it with npm.",
  );
}

export async function connectAgents(
  home: string,
  cliPath: string | null,
  status: { ownerEndpoint?: string | null; listen?: string | null },
  appVersion: string,
): Promise<AgentClient> {
  const host = status.ownerEndpoint ?? status.listen;
  if (!host) throw new Error("Paseo did not report the address of its daemon.");
  const { createHostClient } = await loadClient(cliPath);
  // Daemons before 0.21.4 have no owner endpoint and take the home's local credential instead. The client's
  // option for it was renamed along the way; each version ignores the other's name.
  const credential = status.ownerEndpoint
    ? undefined
    : (
        await fs
          .readFile(path.join(home, "local-credential"), "utf8")
          .catch(() => "")
      ).trim() || undefined;
  const client = createHostClient(host, {
    clientId: "transfer-worker",
    clientType: "cli",
    // The daemon leaves agents out for clients that don't say they know their kind, as the CLI does.
    appVersion,
    capabilities: { projectless_workspaces: true },
    reconnect: { enabled: false },
    connectTimeoutMs: 15_000,
    suppressSendErrors: true,
    ...(credential
      ? {
          localCredential: () => credential,
          legacyLocalCredential: credential,
        }
      : {}),
  });
  try {
    await client.connect();
  } catch (error) {
    await client.close().catch(() => undefined);
    throw error;
  }
  return client;
}

/** Every agent on the host, archived and background ones too. */
export async function listAgents(client: AgentClient): Promise<DaemonAgent[]> {
  const agents: DaemonAgent[] = [];
  let cursor: string | null = null;
  do {
    const page = await client.fetchAgents({
      filter: { includeArchived: true, includeBackground: true },
      // Creation times don't change, so no agent moves between pages while they are read.
      sort: [{ key: "created_at", direction: "asc" }],
      page: { limit: 200, ...(cursor ? { cursor } : {}) },
    });
    agents.push(...page.entries.map((entry) => entry.agent));
    cursor = page.pageInfo.nextCursor;
  } while (cursor);
  return agents;
}

/** The provider sessions a chat used before its current one, oldest first, from its provider-switch rows. */
export async function earlierSessions(
  client: AgentClient,
  agentId: string,
): Promise<ProviderSession[]> {
  const earlier: ProviderSession[] = [];
  let cursor: Cursor | undefined;
  // One row says whether the chat ever switched; only a chat that did is read to its start.
  let limit = 1;
  let switched = false;
  let markers = 0;
  for (;;) {
    let page: TimelinePage;
    try {
      page = await client.fetchAgentTimeline(agentId, {
        direction: cursor ? "before" : "tail",
        limit,
        ...(cursor ? { cursor } : {}),
      });
    } catch (error) {
      if ((error as Error).message !== "Logical message too large") throw error;
      if (limit > 1) {
        limit = Math.floor(limit / 2);
        continue;
      }
      throw error;
    }
    if (
      page.reset ||
      page.staleCursor ||
      page.gap ||
      (cursor && page.epoch !== cursor.epoch)
    )
      throw new Error(
        "A conversation changed while it was being read. Preview again.",
      );
    if (!cursor) {
      switched = !!page.activeSegmentStartSeq;
      if (!switched) return [];
      limit = 200;
    }
    const found: ProviderSession[] = [];
    for (const { item } of page.entries) {
      if (item.type !== "provider_switch") continue;
      markers++;
      // No session ID: that provider was switched away from before it saved anything.
      if (item.fromSessionId)
        found.push({
          provider: String(item.fromProvider),
          sessionId: String(item.fromSessionId),
        });
    }
    earlier.unshift(...found);
    if (!page.hasOlder) break;
    const next = page.startCursor;
    if (!next || (cursor && next.seq >= cursor.seq))
      throw new Error("Paseo returned an invalid conversation page.");
    cursor = next;
  }
  if (!markers)
    throw new Error(
      "Paseo did not report the earlier parts of a conversation that switched providers. Nothing was transferred.",
    );
  return earlier;
}
