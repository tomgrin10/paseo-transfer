import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createTransferClient } from "../client/connected-transfer";
import type { HostRpc } from "../client/federation";
import { carriedWords, followUpRow } from "../shared/follow-up";
import { classifyFailure } from "../shared/plugin-answer";
import { callPlugin, createPluginCaller } from "../server/plugin-call";
import { createFollowUpBridge } from "../server/follow-up";
import { recordSessions } from "../server/worker";

// Transfer carries Follow-up's state (tasks, linked items, PRs) between verify and archive, and works exactly as
// before when Follow-up isn't there. Two fake hosts answer Transfer's RPCs; Follow-up's answers are per scenario.

const SOURCE = "server-source";
const TARGET = "server-target";
const COUNTS = { tasks: 2, timed: 1, prs: 1, links: 1 };
const BUNDLE = { version: 1, mode: "move", tasks: ["…"] };

type FollowUpHost = (method: string, input: any) => unknown;
const ok = (value: unknown) => ({ status: "ok", value });
const absent = { status: "absent", reason: "not-installed" } as const;
const noMethod = { status: "absent", reason: "no-method" } as const;

/** A Follow-up that has the workspace's state and takes an import. */
const withFollowUp: FollowUpHost = (method, input) =>
  method === "export"
    ? ok({
        bundle: { ...BUNDLE, mode: input.mode },
        counts:
          input.mode === "move"
            ? COUNTS
            : { tasks: 0, timed: 0, prs: 0, links: 1 },
      })
    : method === "import"
      ? ok({ tasks: 2, prs: 1, links: 1, tracked: true })
      : ok({ tasks: input.workspaceId === "transfer-probe" ? 0 : 2 });

function hosts(follow: { source: FollowUpHost; target: FollowUpHost }) {
  const calls: string[] = [];
  const followInputs: Record<string, any> = {};
  const tasks = new Map<string, any>();
  const manifest = {
    workspace: {
      workspaceId: "ws-1",
      name: "Acme checkout",
      cwd: "/src/acme",
      isolation: "local",
      project: "acme",
    },
    fingerprint: "fp-1",
    sourceId: SOURCE,
    files: 3,
    bytes: 1200,
    branch: "main",
    sessions: [
      {
        id: randomUUID(),
        provider: "claude",
        title: "Earlier part",
        labels: {},
        archived: true,
        files: [],
      },
      {
        id: randomUUID(),
        provider: "claude",
        title: "Checkout",
        labels: {},
        archived: false,
        files: [],
        agentId: "agent-source",
      },
    ],
    hasIgnored: false,
    wireBytes: 4,
    chunks: 1,
    checksum: "a".repeat(64),
  };
  const getRpc =
    (serverId: string): HostRpc =>
    async (contract: any, input: any) => {
      const where = serverId === SOURCE ? "source" : "target";
      const name: string = contract.name;
      if (name.startsWith("transfer.follow-up.")) {
        const method = name.slice("transfer.follow-up.".length);
        calls.push(`${where}:follow-up.${method}`);
        followInputs[`${where}:${method}`] = input;
        const answer = follow[where](method, input);
        if (answer instanceof Error) throw answer;
        return contract.output.parse(answer);
      }
      calls.push(
        `${where}:${name === "transfer.task.start" ? `task.${input.task.action}` : name.replace("transfer.", "")}`,
      );
      if (name === "transfer.task.start") {
        const id = randomUUID();
        tasks.set(id, input.task);
        return { id };
      }
      if (name === "transfer.task.status") {
        const task = tasks.get(input.id);
        return {
          state: "done",
          message: "",
          ...(task.action === "export" ? { manifest } : {}),
          ...(task.action === "check" ? { destination: "/dest/acme" } : {}),
          ...(task.action === "receive"
            ? {
                result: {
                  workspaceId: "ws-2",
                  cwd: "/dest/acme",
                  agents: ["agent-earlier", "agent-target"],
                  verified: true,
                  sourceArchived: false,
                },
              }
            : {}),
        };
      }
      if (name === "transfer.chunk.read") return { data: "AAAA" };
      if (name === "transfer.upload.start") return { id: randomUUID() };
      if (name === "transfer.chunk.write") return { next: 1 };
      if (name === "transfer.release") return { released: true };
      throw new Error(`unexpected ${name}`);
    };
  return { getRpc, calls, followInputs };
}

async function transfer(
  mode: "copy" | "move",
  follow: { source: FollowUpHost; target: FollowUpHost },
) {
  const fake = hosts(follow);
  const client = createTransferClient(fake.getRpc, async () => {});
  const plan = await client.preview({
    sourceId: SOURCE,
    targetId: TARGET,
    workspaceId: "ws-1",
    destination: "/dest/acme",
    mode,
    sourceLabel: "laptop",
    targetLabel: "dev-box",
  });
  const previewCalls = fake.calls.length;
  const { runId } = client.start(plan);
  while (client.status(runId).state === "running")
    await new Promise((r) => setTimeout(r, 2));
  const run = client.status(runId);
  const row = followUpRow(plan.connected.followUp, "dev-box");
  return { plan, run, row, ...fake, runCalls: fake.calls.slice(previewCalls) };
}
const transferOnly = (calls: string[]) =>
  calls.filter((c) => !c.includes("follow-up."));

test("a move carries Follow-up's state between verify and archive, agents remapped, the source's tasks marked moved", async () => {
  const { plan, run, row, runCalls, followInputs } = await transfer("move", {
    source: withFollowUp,
    target: withFollowUp,
  });
  assert.equal(plan.connected.followUp.kind, "carry");
  assert.deepEqual(row, {
    group: "goes",
    title: "Follow-up: 2 tasks (1 timed), 1 linked item and 1 PR",
    detail: "Tasks keep their times; this host's copies say where they went",
  });
  assert.equal(run.state, "done");
  const at = (call: string) => runCalls.indexOf(call);
  assert.ok(
    at("target:task.receive") < at("target:follow-up.import"),
    "after the destination verified",
  );
  assert.ok(
    at("source:follow-up.moved") < at("source:task.archive"),
    "marked moved before the source is archived",
  );
  assert.deepEqual(
    followInputs["target:import"].agentMap,
    { "agent-source": "agent-target" },
    "only the current conversation's agent maps",
  );
  assert.equal(followInputs["target:import"].workspaceId, "ws-2");
  assert.deepEqual(followInputs["source:moved"], {
    serverId: SOURCE,
    workspaceId: "ws-1",
    host: "dev-box",
  });
  assert.deepEqual(run.result?.followUp, {
    carried: true,
    text: "Follow-up brought 2 tasks (1 timed), 1 linked item and 1 PR.",
  });
  assert.equal(run.result?.sourceArchived, true);
});

test("a copy carries the linked items only and never marks the source", async () => {
  const { run, row, runCalls } = await transfer("copy", {
    source: withFollowUp,
    target: withFollowUp,
  });
  assert.equal(row?.title, "Follow-up: 1 linked item");
  assert.equal(row?.detail, "Tasks and PRs stay with this workspace");
  assert.ok(runCalls.includes("target:follow-up.import"));
  assert.ok(!runCalls.includes("source:follow-up.moved"));
  assert.equal(run.result?.followUp?.text, "Follow-up brought 1 linked item.");
});

test("without Follow-up on either host a move and a copy run exactly as before: no row, no line, no Follow-up call in the run", async () => {
  const none: FollowUpHost = () => absent;
  for (const mode of ["move", "copy"] as const) {
    const baseline = await transfer(mode, {
      source: () => noMethod,
      target: () => noMethod,
    });
    const { plan, run, row, runCalls } = await transfer(mode, {
      source: none,
      target: none,
    });
    assert.equal(plan.connected.followUp.kind, "nothing");
    assert.equal(row, null);
    assert.equal(run.state, "done");
    assert.equal(run.result?.followUp, undefined);
    assert.equal(
      run.message,
      `Workspace ${mode === "move" ? "moved" : "copied"} and verified.`,
    );
    assert.deepEqual(
      runCalls,
      transferOnly(runCalls),
      "the run makes no Follow-up call",
    );
    assert.deepEqual(
      runCalls,
      baseline.runCalls,
      "the same steps as with a Follow-up too old to export",
    );
    assert.equal(run.result?.sourceArchived, mode === "move");
  }
});

test("a Transfer on the source too old for Follow-up (no export RPC) is the same as no Follow-up", async () => {
  const old = new Error(
    "Plugin transfer does not contribute RPC transfer.follow-up.export",
  );
  const { plan, run, runCalls } = await transfer("move", {
    source: () => old,
    target: () => old,
  });
  assert.equal(plan.connected.followUp.kind, "nothing");
  assert.equal(run.state, "done");
  assert.deepEqual(runCalls, transferOnly(runCalls));
});

test("a destination without Follow-up skips with one line; the move still archives the source", async () => {
  const { plan, run, row, runCalls } = await transfer("move", {
    source: withFollowUp,
    target: () => absent,
  });
  assert.deepEqual(plan.connected.followUp, {
    kind: "stays",
    counts: COUNTS,
    why: "target-absent",
  });
  assert.deepEqual(row, {
    group: "stays",
    title: "Follow-up: 2 tasks (1 timed), 1 linked item and 1 PR",
    detail: "dev-box has no Follow-up",
  });
  assert.deepEqual(
    runCalls,
    transferOnly(runCalls),
    "nothing is asked during the run",
  );
  assert.equal(run.state, "done");
  assert.deepEqual(run.result?.followUp, {
    carried: false,
    text: "Follow-up's tasks stayed on laptop: dev-box has no Follow-up.",
  });
  assert.equal(run.result?.sourceArchived, true);
});

test("a destination whose Follow-up (or Transfer) is too old says to update it", async () => {
  for (const target of [
    () => noMethod,
    () =>
      new Error(
        "Plugin transfer does not contribute RPC transfer.follow-up.moved",
      ),
  ]) {
    const { plan, row, run } = await transfer("move", {
      source: withFollowUp,
      target,
    });
    assert.equal(
      plan.connected.followUp.kind === "stays" && plan.connected.followUp.why,
      "target-old",
    );
    assert.equal(
      row?.detail,
      "Update Follow-up and Transfer on dev-box to bring them",
    );
    assert.equal(run.state, "done");
    assert.match(
      run.result!.followUp!.text,
      /update Follow-up and Transfer on dev-box/,
    );
  }
});

test("a Follow-up that times out is 'couldn't ask', never 'has nothing', and never fails the transfer", async () => {
  const slow = {
    status: "unknown",
    reason: "timeout",
    message: "follow-up didn't answer in time",
  };
  const { plan, row, run, runCalls } = await transfer("move", {
    source: () => slow,
    target: withFollowUp,
  });
  assert.deepEqual(plan.connected.followUp, {
    kind: "stays",
    counts: null,
    why: "unknown",
  });
  assert.equal(row?.title, "Follow-up's tasks and links");
  assert.equal(row?.detail, "Couldn't ask Follow-up; preview again to retry");
  assert.ok(runCalls.includes("source:follow-up.export"), "the run asks again");
  assert.ok(!runCalls.includes("target:follow-up.import"));
  assert.equal(run.state, "done");
  assert.equal(run.result?.sourceArchived, true);
  assert.match(
    run.result!.followUp!.text,
    /stayed on laptop: couldn't read them \(follow-up didn't answer in time\)/,
  );
});

test("an import that fails leaves the source's tasks unmarked and the transfer done", async () => {
  const refuses: FollowUpHost = (method, input) =>
    method === "import"
      ? {
          status: "unknown",
          reason: "error",
          message: "This workspace already has Follow-up tasks or PRs here",
        }
      : withFollowUp(method, input);
  const { run, runCalls } = await transfer("move", {
    source: withFollowUp,
    target: refuses,
  });
  assert.equal(run.state, "done");
  assert.ok(!runCalls.includes("source:follow-up.moved"));
  assert.match(run.result!.followUp!.text, /dev-box didn't take them/);
});

test("callPlugin: Paseo's words decide absent; a timeout or a lost connection is unknown", async () => {
  assert.deepEqual(
    classifyFailure(
      "follow-up",
      new Error("Plugin is not available: follow-up"),
    ),
    absent,
  );
  assert.deepEqual(
    classifyFailure(
      "follow-up",
      new Error(
        "Plugin follow-up does not contribute RPC follow.workspace-export",
      ),
    ),
    noMethod,
  );
  assert.equal(
    classifyFailure("follow-up", new Error("socket closed")).status,
    "unknown",
  );
  const never = () => new Promise<never>(() => {});
  assert.deepEqual(
    await callPlugin(
      never,
      "follow-up",
      "follow.workspace-export",
      {},
      { timeoutMs: 10 },
    ),
    {
      status: "unknown",
      reason: "timeout",
      message: "follow-up didn't answer in time",
    },
  );
  let opened = 0;
  const caller = createPluginCaller({
    home: tmpdir(),
    open: async () => {
      opened++;
      if (opened === 1) throw new Error("connect ECONNREFUSED");
      return {
        connect: async () => {},
        close: async () => {},
        invokePluginRpc: async () => ({ tasks: 0 }),
      };
    },
  });
  assert.equal(
    (await caller.call("follow-up", "follow.workspace-moved", {})).status ===
      "unknown" && "unreachable",
    "unreachable",
  );
  assert.deepEqual(
    await caller.call("follow-up", "follow.workspace-moved", {}),
    ok({ tasks: 0 }),
    "the next call reopens",
  );
  await caller.dispose();
});

test("the server bridge asks only its own host's Follow-up", async () => {
  const home = await fs.mkdtemp(path.join(tmpdir(), "transfer-follow-up-"));
  await fs.writeFile(path.join(home, "server-id"), `${SOURCE}\n`);
  const asked: unknown[] = [];
  const bridge = createFollowUpBridge({
    home,
    call: (async (...args: unknown[]) => (asked.push(args), absent)) as never,
  });
  assert.deepEqual(
    await bridge.export({
      serverId: SOURCE,
      workspaceId: "ws-1",
      mode: "move",
    }),
    absent,
  );
  assert.deepEqual(asked[0], [
    "follow-up",
    "follow.workspace-export",
    { workspaceId: "ws-1", mode: "move" },
    15_000,
  ]);
  await assert.rejects(
    bridge.moved({ serverId: TARGET, workspaceId: "ws-1", host: "dev-box" }),
    /host changed/,
  );
  await fs.rm(home, { recursive: true, force: true });
});

test("the current conversation carries its agent id; earlier provider parts don't", () => {
  const sessions = recordSessions({
    id: "agent-source",
    title: "Checkout",
    provider: "codex",
    persistence: { provider: "codex", sessionId: "s-2" },
    previousSessions: [{ provider: "claude", sessionId: "s-1" }],
  });
  assert.deepEqual(
    sessions.map((s) => s.agentId),
    [undefined, "agent-source"],
  );
});

test("the carried words", () => {
  assert.equal(
    carriedWords({ tasks: 1, timed: 0, prs: 0, links: 0 }, "move"),
    "1 task",
  );
  assert.equal(
    carriedWords({ tasks: 3, timed: 2, prs: 2, links: 0 }, "move"),
    "3 tasks (2 timed) and 2 PRs",
  );
  assert.equal(
    carriedWords({ tasks: 3, timed: 2, prs: 2, links: 0 }, "copy"),
    "",
  );
});
