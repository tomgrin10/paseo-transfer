import { registerSettingsFeed } from "./server/settings-feed/index";
import { contributeAgentTools } from "./server/native-tools";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  attentionRpc,
  hostsRpc,
  listRpc,
  previewRpc,
  runRpc,
  statusRpc,
} from "./shared/rpc";
import { contributeAttention } from "./server/attention";
import { displayFeed, displayPreferences } from "./shared/display";
import { contributeConnected } from "./server/connected";
import { contributeFollowUp } from "./server/follow-up";
import {
  hosts,
  list,
  preview,
  start,
  status,
  dispose,
} from "./server/handlers";
export default function contribute(server: PluginServerContext) {
  const removeTools = contributeAgentTools(server);
  const releaseConnected = contributeConnected(server);
  const releaseFollowUp = contributeFollowUp(server);
  const releaseAttention = contributeAttention(server, attentionRpc);
  const stopDisplayFeed = registerSettingsFeed(
    server,
    displayFeed,
    server.registerSettings(displayPreferences),
  );
  server.handle(hostsRpc, hosts);
  server.handle(listRpc, list);
  server.handle(previewRpc, preview);
  server.handle(runRpc, start);
  server.handle(statusRpc, status);
  return async () => {
    stopDisplayFeed();
    removeTools();
    dispose();
    await releaseConnected();
    await releaseFollowUp();
    await releaseAttention();
  };
}
