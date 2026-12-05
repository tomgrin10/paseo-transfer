export interface Host {
  target: string;
  label: string;
  source: "ssh" | "tailscale";
}
export interface Endpoint {
  target: string;
  home?: string;
  identityFile?: string;
  port?: number;
  knownHostsFile?: string;
}
export interface Workspace {
  archivingAt?: string | null;
  workspaceId: string;
  name: string;
  cwd: string;
  isolation: string;
  project: string;
}
export interface FileEntry {
  path: string;
  data: string;
  mode: number;
  link?: string;
}
export interface Session {
  id: string;
  provider: "claude" | "codex";
  title: string;
  labels: Record<string, string>;
  archived: boolean;
  files: FileEntry[];
  /** The source agent this session is the current conversation of, so plugins that know agents (Follow-up) can remap them. */
  agentId?: string;
}
export interface Snapshot {
  version: 1;
  sourceId: string;
  workspace: Workspace;
  head: string | null;
  branch: string | null;
  bundle: string | null;
  indexPatch: string;
  files: FileEntry[];
  deleted: string[];
  sessions: Session[];
  skipped: string[];
  hasIgnored: boolean;
  fingerprint: string;
  bytes: number;
}
export interface Plan {
  id: string;
  workspace: Workspace;
  destination: string;
  files: number;
  sessions: number;
  bytes: number;
  branch: string | null;
  skipped: string[];
  mode: "copy" | "move";
}
export interface TransferResult {
  workspaceId: string;
  cwd: string;
  agents: string[];
  verified: boolean;
  sourceArchived: boolean;
  /** Follow-up's outcome in one line, when Follow-up had something to carry (connected transfers only). */
  followUp?: { carried: boolean; text: string };
}
export type WorkerRequest =
  | { action: "info"; home?: string }
  | { action: "list"; home?: string }
  | { action: "snapshot"; home?: string; workspaceId: string }
  | { action: "check"; home?: string; destination: string; sessions: Session[] }
  | {
      action: "receive";
      home?: string;
      destination: string;
      snapshot: Snapshot;
    }
  | {
      action: "archive";
      home?: string;
      workspaceId: string;
      fingerprint: string;
    };
