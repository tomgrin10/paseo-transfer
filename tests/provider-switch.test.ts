import { test } from "node:test";
import assert from "node:assert/strict";
import { recordSessions } from "../server/worker";

// Paseo 0.19 keeps one chat across a provider switch: the record names the current provider
// session in `persistence` and every earlier one in `previousSessions`.
test("a chat that switched providers transfers every provider session, earlier ones archived", () => {
  const record = {
    id: "agent-1",
    title: "Moth census",
    provider: "codex",
    labels: { team: "night" },
    persistence: {
      provider: "codex",
      sessionId: "c0dec0de-0000-4000-8000-000000000002",
    },
    previousSessions: [
      { provider: "claude", sessionId: "c1a0de00-0000-4000-8000-000000000001" },
      { provider: "codex", sessionId: "c0dec0de-0000-4000-8000-000000000002" },
    ],
  };
  assert.deepEqual(recordSessions(record), [
    {
      provider: "claude",
      id: "c1a0de00-0000-4000-8000-000000000001",
      title: "Moth census (earlier Claude part)",
      labels: { team: "night" },
      archived: true,
    },
    {
      provider: "codex",
      id: "c0dec0de-0000-4000-8000-000000000002",
      title: "Moth census",
      labels: { team: "night" },
      archived: false,
      agentId: "agent-1",
    },
  ]);
});

test("a chat that never switched transfers its one session as before", () => {
  assert.deepEqual(
    recordSessions({
      id: "agent-2",
      provider: "claude",
      archivedAt: "2026-11-01T00:00:00Z",
      persistence: {
        provider: "claude",
        sessionId: "c1a0de00-0000-4000-8000-000000000003",
      },
    }),
    [
      {
        provider: "claude",
        id: "c1a0de00-0000-4000-8000-000000000003",
        title: "",
        labels: {},
        archived: true,
        agentId: "agent-2",
      },
    ],
  );
  assert.deepEqual(recordSessions({ id: "agent-3", provider: "claude" }), []);
});
