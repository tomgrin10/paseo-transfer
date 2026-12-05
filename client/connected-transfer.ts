import type { RpcInput } from "@getpaseo/plugin";
import {
  exportSchema,
  taskStart,
  taskStatus,
  uploadStart,
  uploadChunk,
  readChunk,
  releaseData,
  type ExportManifest,
} from "../shared/connected";
import type { Plan, TransferResult } from "../shared/types";
import {
  closeStages,
  enterStage,
  type StageId,
  type StageRecord,
} from "../shared/progress";
import { rpcForHost, type HostRpc } from "./federation";
import {
  carriedWords,
  followUpExport,
  followUpImport,
  followUpMoved,
  followUpPreview,
  PROBE_WORKSPACE,
  type FollowUpCounts,
  type FollowUpPreview,
} from "../shared/follow-up";
import { classifyFailure, type PluginAnswer } from "../shared/plugin-answer";

export interface ConnectedPlan extends Plan {
  connected: {
    sourceId: string;
    targetId: string;
    exportId: string;
    manifest: ExportManifest;
    expires: number;
    /** What happens to Follow-up's state; `nothing` (no Follow-up, or nothing to carry) is exactly today's transfer. */
    followUp: FollowUpPreview;
    sourceLabel: string;
    targetLabel: string;
  };
}
export interface ConnectedRun {
  state: "running" | "done" | "failed";
  message: string;
  result: TransferResult | null;
  targetId: string;
  sourceId: string;
  mode: "copy" | "move";
  /** When each stage started and ended, for the stage rail. */
  stages: StageRecord[];
  /** Copy progress, 0–1, while chunks travel. */
  copied: number;
  startedAt: number;
  endedAt?: number;
  /** The failure's cause, without the recovery sentence in `message`. */
  error?: string;
}
type Task = RpcInput<typeof taskStart>["task"];
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Mirrors Transcript Search's per-host RPC federation; no new address or credentials. */
export function createTransferClient(
  getRpc: (id: string) => HostRpc = rpcForHost,
  pause = delay,
) {
  const runs = new Map<string, ConnectedRun>();
  const listeners = new Set<() => void>();
  let sequence = 0;
  // Each change replaces the run object, so subscribers can compare by identity.
  const update = (id: string, patch: Partial<ConnectedRun>) => {
    const run = runs.get(id);
    if (!run) return;
    runs.set(id, { ...run, ...patch });
    for (const listener of listeners) listener();
  };
  const stage = (id: string, stageId: StageId) =>
    update(id, { stages: enterStage(runs.get(id)!.stages, stageId) });
  async function task(serverId: string, value: Task) {
    const { id } = await getRpc(serverId)(taskStart, { serverId, task: value });
    try {
      const deadline = Date.now() + 15 * 60_000;
      while (Date.now() < deadline) {
        const status = await getRpc(serverId)(taskStatus, { serverId, id });
        if (status.state === "failed") throw new Error(status.message);
        if (status.state === "done") return { id, ...status };
        await pause(500);
      }
      throw new Error(
        "The host is taking too long. Check the target workspace before retrying; the source has been kept open.",
      );
    } catch (error) {
      await release(serverId, id);
      throw error;
    }
  }
  /** Asks Transfer on a host to ask its Follow-up. A Transfer there too old for it reads as absent; never throws. */
  async function askFollowUp<T>(
    call: () => Promise<unknown>,
  ): Promise<PluginAnswer<T>> {
    try {
      return (await call()) as PluginAnswer<T>;
    } catch (error) {
      return classifyFailure("transfer", error);
    }
  }
  const followUpOf = (input: {
    sourceId: string;
    targetId: string;
    workspaceId: string;
    mode: "copy" | "move";
  }) =>
    askFollowUp<{ bundle: unknown; counts: FollowUpCounts }>(() =>
      getRpc(input.sourceId)(followUpExport, {
        serverId: input.sourceId,
        workspaceId: input.workspaceId,
        mode: input.mode,
      }),
    );
  /**
   * Between verify and archive: carry Follow-up's state when the preview said it would (or couldn't ask then). Its
   * outcome is one line on the result; it never fails the transfer, and with no Follow-up nothing is called at all.
   */
  async function carryFollowUp(
    plan: ConnectedPlan,
    manifest: ExportManifest,
    result: TransferResult,
  ): Promise<TransferResult["followUp"]> {
    const preview = plan.connected.followUp;
    const { sourceId, targetId, sourceLabel, targetLabel } = plan.connected;
    if (preview.kind === "nothing") return undefined;
    const stays = (why: string) => ({
      carried: false,
      text: `Follow-up's tasks stayed on ${sourceLabel}: ${why}.`,
    });
    if (preview.kind === "stays" && preview.why !== "unknown")
      return stays(
        preview.why === "target-old"
          ? `update Follow-up and Transfer on ${targetLabel} to bring them`
          : `${targetLabel} has no Follow-up`,
      );
    const exported = await followUpOf({
      sourceId,
      targetId,
      workspaceId: plan.workspace.workspaceId,
      mode: plan.mode,
    });
    if (exported.status === "absent") return undefined;
    if (exported.status === "unknown")
      return stays(
        `couldn't read them (${exported.message ?? exported.reason})`,
      );
    const agentMap: Record<string, string> = {};
    manifest.sessions.forEach((session, index) => {
      const to = result.agents[index];
      if (session.agentId && to) agentMap[session.agentId] = to;
    });
    const imported = await askFollowUp<{ tasks: number }>(() =>
      getRpc(targetId)(followUpImport, {
        serverId: targetId,
        workspaceId: result.workspaceId,
        bundle: exported.value.bundle,
        agentMap,
      }),
    );
    if (imported.status === "absent")
      return stays(
        imported.reason === "no-method"
          ? `update Follow-up and Transfer on ${targetLabel} to bring them`
          : `${targetLabel} has no Follow-up`,
      );
    if (imported.status === "unknown")
      return stays(
        `${targetLabel} didn't take them (${imported.message ?? imported.reason})`,
      );
    const words = carriedWords(exported.value.counts, plan.mode);
    if (plan.mode === "move" && exported.value.counts.tasks) {
      const moved = await askFollowUp<{ tasks: number }>(() =>
        getRpc(sourceId)(followUpMoved, {
          serverId: sourceId,
          workspaceId: plan.workspace.workspaceId,
          host: targetLabel,
        }),
      );
      if (moved.status !== "ok")
        return {
          carried: true,
          text: `Follow-up brought ${words}. ${sourceLabel} couldn't mark its copies moved, so check its tasks there.`,
        };
    }
    return words
      ? { carried: true, text: `Follow-up brought ${words}.` }
      : undefined;
  }
  async function release(serverId: string, id: string) {
    try {
      await getRpc(serverId)(releaseData, { serverId, id });
    } catch {
      /* Disconnected or reloaded installations expire their own temporary data. */
    }
  }
  return {
    async preview(input: {
      sourceId: string;
      targetId: string;
      workspaceId: string;
      destination: string;
      mode: "copy" | "move";
      sourceLabel?: string;
      targetLabel?: string;
    }): Promise<ConnectedPlan> {
      if (input.sourceId === input.targetId)
        throw new Error("Choose different source and target hosts.");
      const exported = await task(input.sourceId, {
        action: "export",
        workspaceId: input.workspaceId,
        mode: input.mode,
      });
      try {
        const manifest = exportSchema.parse(exported.manifest);
        if (manifest.sourceId !== input.sourceId)
          throw new Error("Source host changed. Reopen Transfer.");
        // Follow-up's line: the source's counts and whether the target can take them, asked beside the check.
        const [checked, source, target] = await Promise.all([
          task(input.targetId, {
            action: "check",
            destination: input.destination,
            sessions: manifest.sessions,
          }),
          followUpOf(input),
          askFollowUp(() =>
            getRpc(input.targetId)(followUpMoved, {
              serverId: input.targetId,
              workspaceId: PROBE_WORKSPACE,
              host: "probe",
            }),
          ),
        ]);
        await release(input.targetId, checked.id);
        return {
          id: exported.id,
          workspace: manifest.workspace,
          destination: checked.destination!,
          files: manifest.files,
          sessions: manifest.sessions.length,
          bytes: manifest.bytes,
          branch: manifest.branch,
          skipped: [],
          mode: input.mode,
          connected: {
            sourceId: input.sourceId,
            targetId: input.targetId,
            exportId: exported.id,
            manifest,
            expires: Date.now() + 10 * 60_000,
            followUp: followUpPreview(source, target, input.mode),
            sourceLabel: input.sourceLabel ?? "the source host",
            targetLabel: input.targetLabel ?? "the target host",
          },
        };
      } catch (error) {
        await release(input.sourceId, exported.id);
        throw error;
      }
    },
    discard(plan: ConnectedPlan) {
      return release(plan.connected.sourceId, plan.connected.exportId);
    },
    start(plan: ConnectedPlan) {
      if (plan.connected.expires < Date.now())
        throw new Error("Preview expired. Preview this transfer again.");
      if ([...runs.values()].some((run) => run.state === "running"))
        throw new Error(
          "A transfer is already running in this app. Wait for it to finish.",
        );
      for (const [id, run] of runs)
        if (runs.size >= 8 && run.state !== "running") runs.delete(id);
      const id = `connected-${Date.now()}-${++sequence}`;
      const startedAt = Date.now();
      runs.set(id, {
        state: "running",
        message: "Checking source…",
        result: null,
        targetId: plan.connected.targetId,
        sourceId: plan.connected.sourceId,
        mode: plan.mode,
        stages: [{ id: "check", startedAt }],
        copied: 0,
        startedAt,
      });
      for (const listener of listeners) listener();
      void (async () => {
        const { sourceId, targetId } = plan.connected;
        let freshId = "",
          uploadId = "";
        try {
          const fresh = await task(sourceId, {
            action: "export",
            workspaceId: plan.workspace.workspaceId,
            mode: plan.mode,
          });
          freshId = fresh.id;
          const manifest = exportSchema.parse(fresh.manifest);
          if (manifest.fingerprint !== plan.connected.manifest.fingerprint)
            throw new Error(
              "Source changed since preview. Preview again before transferring.",
            );
          const upload = await getRpc(targetId)(uploadStart, {
            serverId: targetId,
            wireBytes: manifest.wireBytes,
            checksum: manifest.checksum,
          });
          uploadId = upload.id;
          stage(id, "copy");
          for (let index = 0; index < manifest.chunks; index++) {
            update(id, {
              message: `Copying workspace… ${Math.floor((index / manifest.chunks) * 100)}%`,
              copied: index / manifest.chunks,
            });
            const { data } = await getRpc(sourceId)(readChunk, {
              serverId: sourceId,
              id: freshId,
              index,
            });
            await getRpc(targetId)(uploadChunk, {
              serverId: targetId,
              id: uploadId,
              index,
              data,
            });
          }
          stage(id, "verify");
          update(id, {
            copied: 1,
            message: "Verifying destination and importing conversations…",
          });
          const received = await task(targetId, {
            action: "receive",
            uploadId,
            destination: plan.destination,
          });
          await release(targetId, received.id);
          const result = received.result;
          if (!result?.verified)
            throw new Error(
              "Destination did not verify the transfer. Source has been kept open.",
            );
          update(id, { result });
          if (plan.connected.followUp.kind !== "nothing") {
            update(id, {
              message: "Destination verified. Bringing Follow-up's tasks…",
            });
            const followUp = await carryFollowUp(plan, manifest, result).catch(
              (error: unknown) => ({
                carried: false,
                text: `Follow-up's tasks stayed on ${plan.connected.sourceLabel}: ${(error as Error).message}.`,
              }),
            );
            if (followUp) update(id, { result: { ...result, followUp } });
          }
          if (plan.mode === "move") {
            stage(id, "archive");
            update(id, { message: "Destination verified. Archiving source…" });
            const archived = await task(sourceId, {
              action: "archive",
              workspaceId: plan.workspace.workspaceId,
              fingerprint: manifest.fingerprint,
            });
            await release(sourceId, archived.id);
            update(id, {
              result: { ...runs.get(id)!.result!, sourceArchived: true },
            });
          }
          const now = Date.now();
          update(id, {
            state: "done",
            message: `Workspace ${plan.mode === "move" ? "moved" : "copied"} and verified.`,
            stages: closeStages(runs.get(id)!.stages, now),
            endedAt: now,
          });
        } catch (error) {
          const verified = Boolean(runs.get(id)?.result);
          update(id, {
            state: "failed",
            error: (error as Error).message,
            message: `${(error as Error).message}${verified ? " The verified destination is available; check both hosts before retrying." : " Check the target before retrying. The source has not been removed by Transfer."}`,
            endedAt: Date.now(),
          });
        } finally {
          await release(sourceId, plan.connected.exportId);
          if (freshId) await release(sourceId, freshId);
          if (uploadId) await release(targetId, uploadId);
        }
      })();
      return { runId: id };
    },
    /** Called after every change to any run in this app. */
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** The run, or undefined after an app reload; never throws. */
    peek(id: string) {
      return runs.get(id);
    },
    status(id: string) {
      const run = runs.get(id);
      if (!run)
        throw new Error(
          "Transfer status is unavailable after reloading the app. Check the target workspace before retrying.",
        );
      return run;
    },
  };
}
export const connectedTransfer = createTransferClient();
