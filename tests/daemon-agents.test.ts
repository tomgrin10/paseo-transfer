import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  earlierSessions,
  type AgentClient,
  type ProviderSession,
} from "../server/daemon-agents";
import { claudeProjectDir, dispatch, snapshot } from "../server/worker";

// Runs against the `paseo` on PATH. Paseo 0.23 moves these records into its database on start and renames the
// folder, so Transfer has to ask the daemon; older versions keep the files.
const exec = promisify(execFile);
const CLAUDE = "c1a0de00-0000-4000-8000-000000000001";
const CODEX = "c0dec0de-0000-4000-8000-000000000002";
const ELSEWHERE = "c1a0de00-0000-4000-8000-000000000003";
const STRAY = "c1a0de00-0000-4000-8000-000000000004";
const STRAY_CODEX = "c0dec0de-0000-4000-8000-000000000005";
const SWITCHED = "c1a0de00-0000-4000-8000-000000000006";
const BEFORE_SWITCH = "c0dec0de-0000-4000-8000-000000000007";
const NO_PROJECT = "c1a0de00-0000-4000-8000-000000000008";
const saved: Record<string, string | undefined> = {};
let root: string, home: string, daemon: ChildProcess | undefined;

const dir = (name: string) => path.join(root, "work", name);
async function cli(...args: string[]) {
  const { stdout } = await exec("paseo", ["--home", home, "--json", ...args], {
    timeout: 60_000,
  });
  return JSON.parse(stdout);
}
const now = "2026-12-01T00:00:00.000Z";
const workspace = (id: string, folder = id) => ({
  workspaceId: id,
  projectId: `project-${folder}`,
  cwd: dir(folder),
  kind: "directory",
  displayName: id,
  title: id,
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
});
const agent = (
  id: string,
  workspaceId: string,
  folder: string,
  provider: string,
  sessionId: string | null,
  extra: object = {},
) => ({
  id,
  provider,
  cwd: dir(folder),
  workspaceId,
  createdAt: now,
  updatedAt: now,
  title: id,
  labels: { team: "night" },
  lastStatus: "closed",
  config: null,
  persistence: sessionId ? { provider, sessionId } : null,
  ...extra,
});
async function claudeTranscript(folder: string, id: string) {
  const target = path.join(
    process.env.CLAUDE_CONFIG_DIR!,
    "projects",
    claudeProjectDir(dir(folder)),
  );
  await fs.mkdir(target, { recursive: true });
  await fs.writeFile(
    path.join(target, `${id}.jsonl`),
    JSON.stringify({ type: "user", cwd: dir(folder), sessionId: id }) + "\n",
  );
}
async function codexTranscript(folder: string, id: string) {
  const target = path.join(process.env.CODEX_HOME!, "sessions/2026/12/01");
  await fs.mkdir(target, { recursive: true });
  await fs.writeFile(
    path.join(target, `rollout-2026-12-01T00-00-00-${id}.jsonl`),
    JSON.stringify({
      type: "session_meta",
      payload: { id, cwd: dir(folder), instructions: "x".repeat(20_000) },
    }) + "\n",
  );
}

before(async () => {
  root = await fs.realpath(
    await fs.mkdtemp(path.join(tmpdir(), "transfer-agents-")),
  );
  home = path.join(root, "home");
  for (const [key, value] of Object.entries({
    HOME: path.join(root, "user"),
    CLAUDE_CONFIG_DIR: path.join(root, "claude"),
    CODEX_HOME: path.join(root, "codex"),
    PASEO_HOME: home,
    PASEO_RELAY_ENABLED: "false",
  })) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  const workspaces = [
    workspace("chats"),
    workspace("files-only"),
    workspace("shared-a", "shared"),
    workspace("shared-b", "shared"),
    workspace("stray"),
    workspace("stray-codex"),
    workspace("unsaved"),
    workspace("switched"),
    // Older versions reject the whole file over a workspace without a project.
    ...((await minor()) < 22
      ? []
      : [{ ...workspace("no-project"), projectId: null }]),
  ];
  await fs.mkdir(path.join(root, "user"));
  for (const { cwd } of workspaces) {
    await fs.mkdir(cwd, { recursive: true });
    await fs.writeFile(path.join(cwd, "note"), "hello");
  }
  await fs.mkdir(path.join(home, "projects"), { recursive: true });
  await fs.writeFile(
    path.join(home, "config.json"),
    JSON.stringify({
      daemon: {
        listen: "127.0.0.1:0",
        relay: { enabled: false },
        mcp: { enabled: false },
        browserTools: { enabled: false },
      },
    }),
  );
  await fs.writeFile(
    path.join(home, "projects/projects.json"),
    JSON.stringify(
      [...new Set(workspaces.map((w) => w.cwd))].map((cwd) => ({
        projectId: `project-${path.basename(cwd)}`,
        rootPath: cwd,
        kind: "non_git",
        displayName: path.basename(cwd),
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      })),
    ),
  );
  await fs.writeFile(
    path.join(home, "projects/workspaces.json"),
    JSON.stringify(workspaces),
  );
  await fs.mkdir(path.join(home, "agents/fixture"), { recursive: true });
  for (const record of [
    agent(
      "a0000000-0000-4000-8000-000000000001",
      "chats",
      "chats",
      "claude",
      CLAUDE,
    ),
    agent(
      "a0000000-0000-4000-8000-000000000002",
      "chats",
      "chats",
      "codex",
      CODEX,
      {
        archivedAt: now,
      },
    ),
    agent(
      "a0000000-0000-4000-8000-000000000003",
      "shared-a",
      "shared",
      "claude",
      ELSEWHERE,
    ),
    agent(
      "a0000000-0000-4000-8000-000000000004",
      "unsaved",
      "unsaved",
      "claude",
      null,
    ),
    agent(
      "a0000000-0000-4000-8000-000000000005",
      "switched",
      "switched",
      "claude",
      SWITCHED,
    ),
    agent(
      "a0000000-0000-4000-8000-000000000006",
      "no-project",
      "no-project",
      "claude",
      NO_PROJECT,
    ),
  ])
    await fs.writeFile(
      path.join(home, "agents/fixture", `${record.id}.json`),
      JSON.stringify(record),
    );
  await claudeTranscript("no-project", NO_PROJECT);
  await claudeTranscript("switched", SWITCHED);
  await codexTranscript("switched", BEFORE_SWITCH);
  await claudeTranscript("chats", CLAUDE);
  await codexTranscript("chats", CODEX);
  await claudeTranscript("shared", ELSEWHERE);
  await claudeTranscript("stray", STRAY);
  await codexTranscript("stray-codex", STRAY_CODEX);

  daemon = spawn("paseo", ["daemon", "run", "--home", home], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  let log = "";
  daemon.stderr?.on("data", (data) => (log += data));
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await cli("workspace", "ls");
      break;
    } catch (error) {
      if (daemon.exitCode !== null || Date.now() > deadline)
        throw new Error(`${log}\n${(error as Error).message}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
});
after(async () => {
  if (daemon && daemon.exitCode === null) {
    const child = daemon;
    await new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    });
  }
  for (const [key, value] of Object.entries(saved))
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  if (root) await fs.rm(root, { recursive: true, force: true });
});

test("a snapshot carries every conversation the daemon lists, archived ones too", async () => {
  const snap = await snapshot(home, "chats");
  assert.deepEqual(snap.skipped, []);
  assert.deepEqual(
    snap.sessions.map(({ files, ...session }) => ({
      ...session,
      files: files.length,
    })),
    [
      {
        provider: "claude",
        id: CLAUDE,
        title: "a0000000-0000-4000-8000-000000000001",
        labels: { team: "night" },
        archived: false,
        agentId: "a0000000-0000-4000-8000-000000000001",
        files: 1,
      },
      {
        provider: "codex",
        id: CODEX,
        title: "a0000000-0000-4000-8000-000000000002",
        labels: { team: "night" },
        archived: true,
        agentId: "a0000000-0000-4000-8000-000000000002",
        files: 1,
      },
    ],
  );
  assert.equal((await snapshot(home, "chats")).fingerprint, snap.fingerprint);
});

test("a workspace that never had conversations still transfers its files", async () => {
  assert.deepEqual((await snapshot(home, "files-only")).sessions, []);
  // Its folder's transcript belongs to the other workspace on that folder.
  assert.deepEqual((await snapshot(home, "shared-b")).sessions, []);
});

test("saved conversations the daemon doesn't list refuse the transfer and keep the source open", async () => {
  await assert.rejects(snapshot(home, "stray"), new RegExp(`claude ${STRAY}`));
  await assert.rejects(
    snapshot(home, "stray-codex"),
    new RegExp(`codex ${STRAY_CODEX}`),
  );
  await assert.rejects(
    dispatch({
      action: "archive",
      home,
      workspaceId: "stray",
      fingerprint: "any",
    }),
    /Paseo lists no conversations/,
  );
  const open = await cli("workspace", "ls");
  assert.ok(open.some((w: any) => w.workspaceId === "stray"));
});

test("an agent without a saved session is reported, never dropped", async () => {
  assert.deepEqual((await snapshot(home, "unsaved")).skipped, [
    "a0000000-0000-4000-8000-000000000004: no saved provider session",
  ]);
});

test("a switched chat brings its earlier provider's session from the real daemon", async (t) => {
  if ((await minor()) < 19)
    return t.skip("Paseo before 0.19 has no provider switch");
  await switchRow("a0000000-0000-4000-8000-000000000005");
  const snap = await snapshot(home, "switched");
  assert.deepEqual(
    snap.sessions.map((s) => [s.provider, s.id, s.archived, s.files.length]),
    [
      ["codex", BEFORE_SWITCH, true, 1],
      ["claude", SWITCHED, false, 1],
    ],
  );
});

async function minor() {
  return Number((await exec("paseo", ["--version"])).stdout.split(".")[1]);
}

test("a workspace without a project keeps its conversation", async (t) => {
  if ((await minor()) < 22)
    return t.skip("Paseo before 0.22 has no workspaces without a project");
  const snap = await snapshot(home, "no-project");
  assert.deepEqual(
    snap.sessions.map((s) => s.id),
    [NO_PROJECT],
  );
});

test("an agent Paseo lists but Transfer can't read refuses the transfer", async () => {
  const { stdout } = await exec("which", ["paseo"]);
  const real = await fs.realpath(stdout.trim());
  const modules = path.join(root, "cli/node_modules/@getpaseo");
  await fs.mkdir(modules, { recursive: true });
  const { createRequire } = await import("node:module");
  const client = createRequire(real).resolve("@getpaseo/client/node");
  await fs.symlink(
    client.slice(0, client.lastIndexOf("/client/") + "/client".length),
    path.join(modules, "client"),
  );
  // The real CLI, with one more agent in its list.
  const wrapper = path.join(root, "cli/paseo.mjs");
  await fs.writeFile(
    wrapper,
    `#!/usr/bin/env node
import { execFileSync } from "node:child_process";
const args = process.argv.slice(2);
const out = execFileSync(${JSON.stringify(real)}, args, { encoding: "utf8" });
console.log(args.includes("ls") && args.includes("-a") ? JSON.stringify([...JSON.parse(out), { id: "unreadable" }]) : out);
`,
    { mode: 0o700 },
  );
  process.env.PASEO_SYNC_CLI = wrapper;
  try {
    await assert.rejects(
      snapshot(home, "chats"),
      /lists 1 agents that Transfer can't read \(first: unreadable\)/,
    );
  } finally {
    delete process.env.PASEO_SYNC_CLI;
  }
});

/** Gives a chat the stored history of one provider switch, as the daemon writes it. */
async function switchRow(agentId: string) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path.join(home, "paseo.db"), { timeout: 5000 });
  try {
    const { lastInsertRowid: scope } = db
      .prepare(
        "INSERT INTO timeline_scopes (agent_id, epoch, next_seq, min_seq, active_count, active_max_seq_end, retirement_count, active_segment_start_seq) VALUES (?, 'fixture', 3, 1, 2, 2, 0, 1)",
      )
      .run(agentId);
    const context = {
      includedItems: 1,
      truncated: false,
      charCount: 1,
      budgetChars: 1,
    };
    [
      {
        type: "provider_switch",
        fromProvider: "codex",
        toProvider: "claude",
        fromSessionId: BEFORE_SWITCH,
        toSessionId: SWITCHED,
        context,
      },
      { type: "assistant_message", text: "moth", messageId: "m1" },
    ].forEach((item, index) => {
      const seq = index + 1;
      db.prepare(
        "INSERT INTO timeline_rows (scope_id, seq_start, seq_end, span_start, identity_live, turn_trigger, item_type, row) VALUES (?, ?, ?, ?, 0, 0, ?, ?)",
      ).run(
        scope,
        seq,
        seq,
        seq,
        item.type,
        JSON.stringify({
          item,
          timestamp: now,
          provider: "claude",
          seqStart: seq,
          seqEnd: seq,
          sourceSeqRanges: [{ startSeq: seq, endSeq: seq }],
          collapsed: [],
          seq,
        }),
      );
      db.prepare(
        "INSERT INTO timeline_source_ranges (scope_id, start_seq, end_seq, row_seq_start) VALUES (?, ?, ?, ?)",
      ).run(scope, seq, seq, seq);
    });
  } finally {
    db.close();
  }
}

/** A chat's rows, served in pages the way the daemon does. */
function timeline(rows: object[], switchedAt: number, served = rows) {
  const limits: number[] = [];
  const client = {
    fetchAgentTimeline: async (
      _id: string,
      options: { limit: number; cursor?: { seq: number } },
    ) => {
      limits.push(options.limit);
      const end = (options.cursor?.seq ?? rows.length + 1) - 1;
      const start = Math.max(0, end - options.limit);
      return {
        epoch: "e",
        reset: false,
        staleCursor: false,
        gap: false,
        startCursor: end > start ? { epoch: "e", seq: start + 1 } : null,
        hasOlder: start > 0,
        activeSegmentStartSeq: switchedAt,
        entries: served.slice(start, end).map((item) => ({ item })),
      };
    },
  } as unknown as AgentClient;
  return { client, limits };
}
const text = { type: "assistant_message", text: "moth" };
const change = (from: string, id: string | null) => ({
  type: "provider_switch",
  fromProvider: from,
  fromSessionId: id,
});

test("a chat that switched providers gives its earlier sessions, oldest first, across pages", async () => {
  const rows = [
    text,
    change("claude", CLAUDE),
    ...Array(450).fill(text),
    change("codex", CODEX),
    text,
  ];
  assert.deepEqual(
    await earlierSessions(timeline(rows, rows.length - 1).client, "agent"),
    [
      { provider: "claude", sessionId: CLAUDE },
      { provider: "codex", sessionId: CODEX },
    ] satisfies ProviderSession[],
  );
});

test("a chat that never switched costs one row, and missing switch rows are an error", async () => {
  const plain = timeline(Array(500).fill(text), 0);
  assert.deepEqual(await earlierSessions(plain.client, "agent"), []);
  assert.deepEqual(plain.limits, [1]);
  const hidden = timeline([text, text, text], 2);
  await assert.rejects(
    earlierSessions(hidden.client, "agent"),
    /did not report the earlier parts/,
  );
});
