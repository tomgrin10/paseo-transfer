import type {
  PluginButtonRegistration,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import type { ComponentType } from "react";
import type {
  PluginButtonContentProps,
  PluginButtonIcon,
} from "@getpaseo/plugin/client";

type WorkspaceChange =
  { kind: "upsert"; id: string } | { kind: "remove"; id: string };

/** Reads a workspace_update payload (or its message); null when the shape is unknown. */
export function workspaceChange(value: unknown): WorkspaceChange | null {
  const raw = value as {
    type?: unknown;
    payload?: unknown;
    kind?: unknown;
    id?: unknown;
    workspace?: { id?: unknown };
  } | null;
  if (!raw || typeof raw !== "object") return null;
  if (raw.type === "workspace_update") return workspaceChange(raw.payload);
  if (raw.kind === "upsert" && typeof raw.workspace?.id === "string")
    return { kind: "upsert", id: raw.workspace.id };
  if (raw.kind === "remove" && typeof raw.id === "string")
    return { kind: "remove", id: raw.id };
  return null;
}

/**
 * Follow every open workspace without taking over the app's subscription.
 * One listing on open; after that workspace updates add and remove buttons
 * directly. Only a reconnect snapshot or an unreadable update lists again.
 */
export function contributeWorkspaceButtons(
  client: PluginClientContext,
  Content: ComponentType<PluginButtonContentProps>,
  icon: PluginButtonIcon = "ArrowRightLeft",
) {
  const buttons = new Map<string, PluginButtonRegistration>();
  let disposed = false;
  let pending = false;
  let refreshAgain = false;
  const duringList = new Map<string, WorkspaceChange["kind"]>();
  let triedObservation = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let offObservation: (() => void) | undefined;
  let observation: { release(): Promise<void> } | undefined;
  const stopPoll = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  const startPoll = () => {
    if (!disposed && timer === undefined)
      timer = setInterval(() => void refresh(), 15_000);
  };

  const add = (workspaceId: string) => {
    if (disposed || buttons.has(workspaceId)) return;
    buttons.set(
      workspaceId,
      client.addHeaderButton({
        id: "transfer",
        workspaceId,
        button: {
          title: "Transfer this workspace",
          label: "Transfer",
          icon,
          behavior: { kind: "popover", Content },
        },
      }),
    );
  };
  const remove = (workspaceId: string) => {
    buttons.get(workspaceId)?.remove();
    buttons.delete(workspaceId);
  };
  const apply = (update: unknown) => {
    if (disposed) return;
    const change = workspaceChange(update);
    // Older hosts may send no payload: fall back to a full listing.
    if (!change) return void refresh();
    // A listing in flight may predate this change: its result keeps it.
    if (pending) duringList.set(change.id, change.kind);
    if (change.kind === "upsert") add(change.id);
    else remove(change.id);
  };

  const refresh = async () => {
    if (disposed) return;
    if (pending) {
      refreshAgain = true;
      return;
    }
    pending = true;
    duringList.clear();
    try {
      const ids = new Set<string>();
      let cursor: string | undefined;
      do {
        const options = { page: { limit: 100, ...(cursor ? { cursor } : {}) } };
        const observe = !triedObservation && !cursor;
        triedObservation = true;
        const page = observe
          ? await client.paseo.workspaces.list({ ...options, subscribe: {} })
          : await client.paseo.workspaces.list(options);
        const owned = (
          page as typeof page & {
            subscription?: {
              release(): Promise<void>;
              subscribe(observer: {
                snapshot(): void;
                update(message: unknown): void;
                error(): void;
              }): () => void;
            };
          }
        ).subscription;
        if (disposed) {
          await owned?.release();
          return;
        }
        if (owned && !observation) {
          observation = owned;
          stopPoll();
          // The SDK replays the snapshot this listing just returned; skip it.
          let replay = true;
          offObservation = owned.subscribe({
            snapshot: () => {
              stopPoll();
              if (!replay) void refresh();
            },
            update: (message) => apply(message),
            error: startPoll,
          });
          replay = false;
        } else if (!observation) startPoll();
        for (const workspace of page.entries) ids.add(workspace.id);
        cursor = page.pageInfo.hasMore
          ? (page.pageInfo.nextCursor ?? undefined)
          : undefined;
      } while (cursor);
      for (const [id, kind] of duringList) {
        if (kind === "upsert") ids.add(id);
        else ids.delete(id);
      }
      for (const [id, registration] of buttons) {
        if (!ids.has(id)) {
          registration.remove();
          buttons.delete(id);
        }
      }
      for (const workspaceId of ids) add(workspaceId);
    } catch {
      // Keep existing buttons through disconnects; older hosts retain the RPC poll.
      startPoll();
    } finally {
      pending = false;
      if (refreshAgain && !disposed) {
        refreshAgain = false;
        void refresh();
      }
    }
  };

  const unsubscribe = client.paseo.workspaces.subscribe((update) =>
    apply(update),
  );
  void refresh();

  return () => {
    disposed = true;
    stopPoll();
    offObservation?.();
    void observation?.release().catch(() => undefined);
    unsubscribe();
    for (const registration of buttons.values()) registration.remove();
    buttons.clear();
  };
}
