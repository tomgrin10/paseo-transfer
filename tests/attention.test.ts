import { test } from "node:test";
import assert from "node:assert/strict";
import { callPlugin } from "../server/plugin-call";
import type { CallPlugin } from "../server/call-plugin/index";
import {
  ATTENTION_TTL_MS,
  STOPPED_TITLE,
  createTransferAttention,
} from "../server/attention";
import { createAttentionClient, type StoppedRun } from "../client/attention";
import type { Invoke } from "../shared/plugin-answer";

/** The Follow-up a test stands in for: present (accepts), missing, too old, slow, or failing. */
type FollowUp = "present" | "absent" | "too-old" | "slow" | "broken";
function followUp(kind: FollowUp, sent: unknown[] = []): Invoke {
  return async (plugin, method, input) => {
    sent.push(input);
    if (kind === "absent")
      throw new Error(`Plugin is not available: ${plugin}`);
    if (kind === "too-old")
      throw new Error(`Plugin ${plugin} does not contribute RPC ${method}`);
    if (kind === "slow")
      return new Promise((resolve) =>
        setTimeout(() => resolve({ accepted: 0 }), 300),
      );
    if (kind === "broken") throw new Error("Follow-up failed");
    return {
      accepted: (input as { items: unknown[] }).items.length,
      expiresAt: "2026-03-04T12:30:00Z",
    };
  };
}
/** Transfer's own callPlugin, with a short budget so `slow` is a timeout. */
const caller = (kind: FollowUp, sent?: unknown[]): CallPlugin =>
  ((pluginId: string, method: string, input: unknown) =>
    callPlugin(followUp(kind, sent), pluginId, method, input, {
      timeoutMs: 100,
    })) as CallPlugin;

const stopped = (over: Record<string, unknown> = {}) => ({
  runId: "r1",
  open: true,
  workspaceId: "w1",
  detail: "Move of acme-web to dev-box: Target did not verify the transfer.",
  ...over,
});

test("present: a stopped transfer is one Needs-you item, taken; seen, the set clears", async (t) => {
  const sent: unknown[] = [];
  const a = createTransferAttention(caller("present", sent));
  t.after(() => a.stop());
  assert.deepEqual(await a.set(stopped()), { taken: true });
  const first = sent.at(-1) as {
    source: string;
    ttlMs: number;
    items: Record<string, unknown>[];
  };
  assert.equal(first.source, "transfer");
  assert.equal(first.ttlMs, ATTENTION_TTL_MS);
  assert.deepEqual(first.items, [
    {
      key: "run:r1",
      workspaceId: "w1",
      title: STOPPED_TITLE,
      detail:
        "Move of acme-web to dev-box: Target did not verify the transfer.",
      severity: "warning",
    },
  ]);
  assert.deepEqual(await a.set({ runId: "r1", open: false }), {
    taken: false,
  });
  assert.deepEqual((sent.at(-1) as { items: unknown[] }).items, []);
});

for (const kind of ["absent", "too-old", "slow", "broken"] as const) {
  test(`Follow-up ${kind}: nothing is taken, so the toast stays`, async (t) => {
    const a = createTransferAttention(caller(kind));
    t.after(() => a.stop());
    assert.deepEqual(await a.set(stopped()), { taken: false });
    assert.notEqual(a.reporter.lastStatus, "ok");
  });
}

test("nothing is sent before a transfer stops, and taking back an unknown run sends nothing", async (t) => {
  const sent: unknown[] = [];
  const a = createTransferAttention(caller("present", sent));
  t.after(() => a.stop());
  assert.deepEqual(await a.set({ runId: "nope", open: false }), {
    taken: false,
  });
  assert.equal(sent.length, 0);
});

test("at most eight stopped transfers are held; the oldest leaves first", async (t) => {
  const sent: unknown[] = [];
  const a = createTransferAttention(caller("present", sent));
  t.after(() => a.stop());
  for (let i = 0; i < 10; i++)
    await a.set(stopped({ runId: `r${i}`, workspaceId: undefined }));
  const keys = (sent.at(-1) as { items: { key: string }[] }).items.map(
    (i) => i.key,
  );
  assert.equal(keys.length, 8);
  assert.ok(!keys.includes("run:r0") && !keys.includes("run:r1"));
});

const run = (over: Partial<StoppedRun & { lost: boolean }> = {}) => ({
  runId: "r1",
  hostId: "host-a",
  key: "host-a:w1",
  mode: "move" as const,
  workspaceName: "acme-web",
  targetLabel: "dev-box",
  message: "Target did not verify the transfer.",
  lost: false,
  ...over,
});

test("client: the toast goes only when Follow-up took the run", async () => {
  const calls: { host: string; input: Record<string, unknown> }[] = [];
  const answer = (taken: unknown, fail = false) =>
    createAttentionClient((host) => async (_contract, input) => {
      calls.push({ host, input: input as Record<string, unknown> });
      if (fail) throw new Error("Unknown RPC transfer.attention");
      return { taken };
    });
  assert.equal(await answer(true).needsToast(run()), false);
  assert.equal(calls[0]!.host, "host-a");
  assert.equal(calls[0]!.input.workspaceId, "w1");
  assert.equal(
    calls[0]!.input.detail,
    "Move of acme-web to dev-box: Target did not verify the transfer.",
  );
  assert.equal(
    await answer(false).needsToast(run()),
    true,
    "absent, too old or timeout",
  );
  assert.equal(
    await answer(true, true).needsToast(run()),
    true,
    "an older Transfer server without the RPC",
  );
  calls.length = 0;
  assert.equal(await answer(true).needsToast(run({ lost: true })), true);
  assert.equal(calls.length, 0, "a lost run is never handed over");
  await answer(true).needsToast(run({ key: "" }));
  assert.equal(
    calls[0]!.input.workspaceId,
    undefined,
    "from the screen: Home-level",
  );
});

test("client: seeing a handed-over run takes it back; an unhanded one sends nothing", async () => {
  const calls: Record<string, unknown>[] = [];
  const client = createAttentionClient(() => async (_contract, input) => {
    calls.push(input as Record<string, unknown>);
    return { taken: true };
  });
  client.takeBack("r1");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls.length, 0);
  await client.handOver(run());
  client.takeBack("r1");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls.at(-1), { runId: "r1", open: false });
});
