import { attentionRpc } from "../shared/rpc";
import { rpcForHost } from "./federation";

/** The fields of a stopped run this needs (a `RunView`). */
export interface StoppedRun {
  runId: string;
  hostId: string;
  key: string;
  mode: "copy" | "move";
  workspaceName: string;
  targetLabel: string;
  message: string;
}

type Rpc = (
  hostId: string,
) => (
  contract: typeof attentionRpc,
  input: Parameters<ReturnType<typeof rpcForHost>>[1],
) => Promise<unknown>;

/**
 * Handing a stopped transfer to Follow-up's Needs you, through the Transfer server on the host the run was started
 * from (its Follow-up tracks that workspace). Resolves true only when Follow-up took it; any failure (Follow-up
 * absent or too old, a timeout, a Transfer server without this RPC) is false, and the caller keeps its toast.
 */
export function createAttentionClient(rpc: Rpc = rpcForHost as Rpc) {
  const handed = new Map<string, string>();
  return {
    async handOver(run: StoppedRun): Promise<boolean> {
      const prefix = `${run.hostId}:`;
      const workspaceId = run.key.startsWith(prefix)
        ? run.key.slice(prefix.length)
        : "";
      const verb = run.mode === "move" ? "Move" : "Copy";
      handed.set(run.runId, run.hostId);
      try {
        const answer = (await rpc(run.hostId)(attentionRpc, {
          runId: run.runId,
          open: true,
          ...(workspaceId ? { workspaceId } : {}),
          detail:
            `${verb} of ${run.workspaceName} to ${run.targetLabel}: ${run.message}`.slice(
              0,
              400,
            ),
        })) as { taken?: unknown };
        return answer?.taken === true;
      } catch {
        return false;
      }
    },
    /**
     * Whether a stopped run still raises Transfer's own toast: yes unless Follow-up took it. A lost run (status
     * unreadable) isn't known to have stopped, so it isn't handed over and keeps the toast.
     */
    async needsToast(run: StoppedRun & { lost: boolean }): Promise<boolean> {
      if (run.lost) return true;
      return !(await this.handOver(run));
    },
    /** The person saw how it ended: the row leaves Needs you. */
    takeBack(runId: string): void {
      const hostId = handed.get(runId);
      if (hostId === undefined) return;
      handed.delete(runId);
      void Promise.resolve()
        .then(() => rpc(hostId)(attentionRpc, { runId, open: false }))
        .catch(() => undefined);
    },
  };
}

export const attention = createAttentionClient();
