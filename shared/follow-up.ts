import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Follow-up's state for a workspace (its tasks, linked items and PRs) travels with a connected transfer when Follow-up
 * is on both hosts. Transfer's server calls Follow-up on its own host (`follow.workspace-export`, `-import`,
 * `-moved`) through these RPCs, and the app relays the bundle between hosts like the snapshot. Each answer's `status` is
 * `ok`, `absent` (no Follow-up there, or one too old) or `unknown` (couldn't ask); only `ok` carries anything.
 * A Move carries tasks, links and PRs and then marks the source's tasks moved; a Copy carries the links only, so no
 * task fires on both hosts.
 */
const serverId = z.string().min(1);
const answer = <T extends z.ZodTypeAny>(value: T) =>
  z.discriminatedUnion("status", [
    z.object({ status: z.literal("ok"), value }),
    z.object({
      status: z.literal("absent"),
      reason: z.enum(["not-installed", "no-method"]),
    }),
    z.object({
      status: z.literal("unknown"),
      reason: z.enum(["timeout", "unreachable", "error"]),
      message: z.string(),
    }),
  ]);
export const countsSchema = z.object({
  tasks: z.number(),
  timed: z.number(),
  prs: z.number(),
  links: z.number(),
});
export type FollowUpCounts = z.infer<typeof countsSchema>;
export const followUpExport = defineRpc({
  name: "transfer.follow-up.export",
  input: z.object({
    serverId,
    workspaceId: z.string(),
    mode: z.enum(["copy", "move"]),
  }),
  output: answer(z.object({ bundle: z.unknown(), counts: countsSchema })),
});
export const followUpImport = defineRpc({
  name: "transfer.follow-up.import",
  input: z.object({
    serverId,
    workspaceId: z.string(),
    bundle: z.unknown(),
    agentMap: z.record(z.string(), z.string()),
  }),
  output: answer(
    z.object({
      tasks: z.number(),
      prs: z.number(),
      links: z.number(),
      tracked: z.boolean(),
    }),
  ),
});
/** Marks a move's tasks on the source; for a workspace Follow-up doesn't know it changes nothing, so it is also the probe. */
export const followUpMoved = defineRpc({
  name: "transfer.follow-up.moved",
  input: z.object({ serverId, workspaceId: z.string(), host: z.string() }),
  output: answer(z.object({ tasks: z.number() })),
});
/** The workspace id the destination probe names: no workspace has it, so Follow-up changes nothing. */
export const PROBE_WORKSPACE = "transfer-probe";

/** What the preview learned about Follow-up on each side. */
export type FollowUpPreview =
  | { kind: "carry"; mode: "copy" | "move"; counts: FollowUpCounts }
  | { kind: "nothing" }
  | {
      kind: "stays";
      counts: FollowUpCounts | null;
      why: "target-absent" | "target-old" | "unknown";
    };

type Answer<T> =
  | { status: "ok"; value: T }
  | { status: "absent"; reason: "not-installed" | "no-method" }
  | { status: "unknown"; reason: string; message?: string };

/**
 * The preview's Follow-up line from the source's export and the target's probe. No Follow-up on the source (or one
 * too old to export) is `nothing`: the transfer is exactly what it is without Follow-up, with no line at all.
 */
export function followUpPreview(
  source: Answer<{ counts: FollowUpCounts }>,
  target: Answer<unknown>,
  mode: "copy" | "move",
): FollowUpPreview {
  if (source.status === "absent") return { kind: "nothing" };
  const counts = source.status === "ok" ? source.value.counts : null;
  const carried = counts
    ? mode === "move"
      ? counts.tasks + counts.prs + counts.links
      : counts.links
    : 1;
  if (counts && carried === 0) return { kind: "nothing" };
  if (source.status === "unknown" || target.status === "unknown")
    return { kind: "stays", counts, why: "unknown" };
  if (target.status === "absent")
    return {
      kind: "stays",
      counts,
      why: target.reason === "no-method" ? "target-old" : "target-absent",
    };
  return { kind: "carry", mode, counts: counts! };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What a Move or Copy carries, in words: "3 tasks (1 timed), 2 linked items and 1 PR". */
export function carriedWords(
  counts: FollowUpCounts,
  mode: "copy" | "move",
): string {
  const parts =
    mode === "move"
      ? [
          counts.tasks
            ? `${plural(counts.tasks, "task")}${counts.timed ? ` (${counts.timed} timed)` : ""}`
            : "",
          counts.links ? plural(counts.links, "linked item") : "",
          counts.prs ? plural(counts.prs, "PR") : "",
        ]
      : [counts.links ? plural(counts.links, "linked item") : ""];
  const kept = parts.filter(Boolean);
  return kept.length > 1
    ? `${kept.slice(0, -1).join(", ")} and ${kept.at(-1)}`
    : (kept[0] ?? "");
}

/** The receipt's Follow-up row: which group it sits in and what it says, or nothing to say. */
export function followUpRow(
  preview: FollowUpPreview | null | undefined,
  targetLabel: string,
): { group: "goes" | "stays"; title: string; detail: string } | null {
  if (!preview || preview.kind === "nothing") return null;
  if (preview.kind === "carry")
    return {
      group: "goes",
      title: `Follow-up: ${carriedWords(preview.counts, preview.mode)}`,
      detail:
        preview.mode === "move"
          ? "Tasks keep their times; this host's copies say where they went"
          : "Tasks and PRs stay with this workspace",
    };
  const what = preview.counts
    ? carriedWords(preview.counts, "move") || "Follow-up's tasks and links"
    : "Follow-up's tasks and links";
  return {
    group: "stays",
    title: preview.counts ? `Follow-up: ${what}` : what,
    detail:
      preview.why === "target-absent"
        ? `${targetLabel} has no Follow-up`
        : preview.why === "target-old"
          ? `Update Follow-up and Transfer on ${targetLabel} to bring them`
          : "Couldn't ask Follow-up; preview again to retry",
  };
}
