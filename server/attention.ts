import type { RpcInput } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { attentionRpc } from "../shared/rpc";
import { AttentionReporter, type AttentionItem } from "./call-plugin/attention";
import type { CallPlugin } from "./call-plugin/index";
import { createPluginCaller } from "./plugin-call";

/** Follow-up keeps a row this long without a resend; the reporter resends at half of it while one is open. */
export const ATTENTION_TTL_MS = 30 * 60_000;
/** The most stopped transfers held at once; the oldest goes first. */
const MAX_OPEN = 8;

export const STOPPED_TITLE = "A transfer stopped";

/**
 * Stopped transfers for Follow-up's Needs you (`follow.attention-set`). The client says when a run stopped and when the
 * person has seen it; this keeps the set and answers whether Follow-up took the run. Only an `ok` answer is `taken`, so
 * without Follow-up (absent, too old) or when it can't be asked (timeout, no connection) the client keeps its toast.
 * Nothing is sent before the first stopped transfer, so a host whose transfers all succeed never opens a connection.
 */
export function createTransferAttention(call: CallPlugin) {
  const open = new Map<string, AttentionItem>();
  const reporter = new AttentionReporter({
    source: "transfer",
    call,
    ttlMs: ATTENTION_TTL_MS,
  });
  let sent = false;
  return {
    async set({
      runId,
      open: isOpen,
      workspaceId,
      detail,
    }: RpcInput<typeof attentionRpc>) {
      const key = `run:${runId}`;
      if (isOpen) {
        open.delete(key);
        open.set(key, {
          key,
          ...(workspaceId ? { workspaceId } : {}),
          title: STOPPED_TITLE,
          ...(detail ? { detail } : {}),
          severity: "warning",
        });
        while (open.size > MAX_OPEN) open.delete(open.keys().next().value!);
      } else if (!open.delete(key) || !sent) return { taken: false };
      sent = true;
      await reporter.update([...open.values()]);
      return { taken: isOpen && reporter.taken().has(key) };
    },
    reporter,
    stop: () => reporter.stop(),
  };
}

export function contributeAttention(
  server: PluginServerContext,
  contract: typeof attentionRpc,
) {
  const caller = createPluginCaller();
  const call = ((pluginId, method, input, options) =>
    caller.call(
      pluginId,
      method,
      input,
      options?.timeoutMs ?? 2_000,
    )) as CallPlugin;
  const attention = createTransferAttention(call);
  server.handle(contract, attention.set);
  return async () => {
    attention.stop();
    await caller.dispose();
  };
}
