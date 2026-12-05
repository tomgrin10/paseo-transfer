import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  followUpExport,
  followUpImport,
  followUpMoved,
  type FollowUpCounts,
} from "../shared/follow-up";
import { createPluginCaller } from "./plugin-call";

/** Follow-up's plugin id; Transfer only ever asks it, and works the same when it isn't there. */
export const FOLLOW_UP = "follow-up";

/**
 * Transfer's side of carrying Follow-up's state: each host asks its own Follow-up (export on the source, import on
 * the target, moved on the source) and answers ok / absent / unknown. Nothing here throws for a missing Follow-up.
 */
export function createFollowUpBridge(
  options: {
    home?: string;
    call?: ReturnType<typeof createPluginCaller>["call"];
  } = {},
) {
  const home =
    options.home ?? process.env.PASEO_HOME ?? path.join(homedir(), ".paseo");
  const caller = options.call ? null : createPluginCaller({ home });
  const call = options.call ?? caller!.call;
  async function guard(serverId: string) {
    const here = (
      await fs.readFile(path.join(home, "server-id"), "utf8")
    ).trim();
    if (serverId !== here)
      throw new Error(
        "The Paseo host changed. Reopen Transfer on the intended host.",
      );
  }
  return {
    async export({
      serverId,
      workspaceId,
      mode,
    }: RpcInput<typeof followUpExport>) {
      await guard(serverId);
      return call<{ bundle: unknown; counts: FollowUpCounts }>(
        FOLLOW_UP,
        "follow.workspace-export",
        { workspaceId, mode },
        15_000,
      );
    },
    async import({
      serverId,
      workspaceId,
      bundle,
      agentMap,
    }: RpcInput<typeof followUpImport>) {
      await guard(serverId);
      return call<{
        tasks: number;
        prs: number;
        links: number;
        tracked: boolean;
      }>(
        FOLLOW_UP,
        "follow.workspace-import",
        { workspaceId, bundle, agentMap },
        30_000,
      );
    },
    async moved({
      serverId,
      workspaceId,
      host,
    }: RpcInput<typeof followUpMoved>) {
      await guard(serverId);
      return call<{ tasks: number }>(
        FOLLOW_UP,
        "follow.workspace-moved",
        { workspaceId, host },
        10_000,
      );
    },
    dispose: () => caller?.dispose(),
  };
}

export function contributeFollowUp(server: PluginServerContext) {
  const bridge = createFollowUpBridge();
  // The contracts' outputs parse what Follow-up answered, so a reply of the wrong shape fails the call (the client
  // then reads it as "couldn't ask"), never a half-read bundle.
  server.handle(followUpExport, bridge.export);
  server.handle(followUpImport, bridge.import);
  server.handle(followUpMoved, bridge.moved);
  return () => bridge.dispose();
}
