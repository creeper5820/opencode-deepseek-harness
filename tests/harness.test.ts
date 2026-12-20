import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { recordToolExecution } from "../accounting.ts";
import {
  buildSystemInstruction,
  filterDiscardedMessages,
  formatStatusBar,
  injectStatusBarIntoMessages,
} from "../context.ts";
import { buildAndClampContract, contractViolatesMode } from "../contract.ts";
import { filterToolMapInPlace, validateToolExecution } from "../gating.ts";
import { createMetaTools } from "../meta-tools.ts";
import { HarnessStateStore } from "../state.ts";

function makeTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deepseek-harness-test-"));
  return {
    dir,
    store: new HarnessStateStore(dir),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test("plan mode ceiling removes write tools and code-mode execute", () => {
  const { contract, adjustments } = buildAndClampContract(
    {
      goal: "Inspect module entry points",
      allowed_tools: ["glob", "grep", "edit", "write", "execute"],
      allow_execute: true,
      estimated_steps: 20,
      exit_criteria: "Entry file identified",
    },
    "plan",
    "iter-1",
  );

  assert.deepEqual(contract.allowedScope.tools, ["glob", "grep"]);
  assert.equal(contract.allowedScope.allowExecute, false);
  assert.equal(contract.budget.maxSteps, 8);
  assert.ok(adjustments.length >= 3);
});

test("tool table stays fixed per baseMode and validation enforces contract scope", async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const tools = createMetaTools(store);
    const commit = tools.find((t) => t.name === "commit_contract");
    const complete = tools.find((t) => t.name === "complete_iteration");
    assert.ok(commit && complete);

    const sid = "sess-gating";
    const s0 = store.get(sid, "build");
    const thinkMap: Record<string, number> = {
      commit_contract: 1,
      complete_iteration: 1,
      read: 1,
      grep: 1,
      shell: 1,
      execute: 1,
    };
    filterToolMapInPlace(thinkMap, s0);
    assert.deepEqual(
      Object.keys(thinkMap).sort(),
      ["commit_contract", "complete_iteration", "grep", "read", "shell"],
    );

    await commit.execute(
      {
        goal: "Locate entry",
        allowed_tools: ["grep", "glob"],
        allowed_paths: ["src/core"],
        estimated_steps: 2,
        exit_criteria: "Found entry symbol",
      },
      { sessionID: sid },
    );

    const s1 = store.get(sid, "build");
    assert.equal(s1.phase, "ACT");
    const actMap: Record<string, number> = {
      commit_contract: 1,
      complete_iteration: 1,
      discard_iteration: 1,
      report_risk: 1,
      grep: 1,
      glob: 1,
      read: 1,
      shell: 1,
      execute: 1,
    };
    filterToolMapInPlace(actMap, s1);
    // Same baseMode keeps the same tool list across THINK -> ACT transitions.
    assert.deepEqual(
      Object.keys(actMap).sort(),
      [
        "commit_contract",
        "complete_iteration",
        "discard_iteration",
        "glob",
        "grep",
        "read",
        "report_risk",
        "shell",
      ],
    );

    assert.equal(validateToolExecution("grep", { path: "src/core/a.ts" }, s1).allowed, true);
    assert.equal(validateToolExecution("grep", { path: "other/dir/b.ts" }, s1).allowed, false);
    assert.equal(validateToolExecution("read", { path: "src/core/a.ts" }, s1).allowed, false);
  } finally {
    cleanup();
  }
});

test("objective accounting escalates on consecutive failures with a fixed tool table", async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const commit = createMetaTools(store).find((t) => t.name === "commit_contract");
    const sid = "sess-esc";
    store.get(sid, "build");
    await commit!.execute(
      {
        goal: "Run build",
        allowed_tools: ["shell"],
        allow_bash: true,
        estimated_steps: 6,
        exit_criteria: "Tests pass",
      },
      { sessionID: sid },
    );

    const state = store.get(sid, "build");
    recordToolExecution(state, { toolName: "shell", callId: "c1", args: {}, succeeded: false });
    recordToolExecution(state, { toolName: "shell", callId: "c2", args: {}, succeeded: false });
    const res = recordToolExecution(state, {
      toolName: "shell",
      callId: "c3",
      args: {},
      succeeded: false,
    });
    assert.equal(res.escalated, true);
    assert.equal(state.phase, "ESCALATE");

    const map: Record<string, number> = {
      report_risk: 1,
      commit_contract: 1,
      shell: 1,
      read: 1,
    };
    filterToolMapInPlace(map, state);
    assert.deepEqual(Object.keys(map).sort(), ["commit_contract", "read", "report_risk", "shell"]);
    assert.equal(validateToolExecution("report_risk", {}, state).allowed, true);
    assert.equal(validateToolExecution("read", {}, state).allowed, false);
  } finally {
    cleanup();
  }
});

test("step budget overrun automatically returns to THINK without escalating", async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const commit = createMetaTools(store).find((t) => t.name === "commit_contract");
    const sid = "sess-replan";
    store.get(sid, "build");
    await commit!.execute(
      {
        goal: "Inspect files",
        allowed_tools: ["read"],
        estimated_steps: 1,
        exit_criteria: "File inspected",
      },
      { sessionID: sid },
    );

    const state = store.get(sid, "build");
    recordToolExecution(state, { toolName: "read", callId: "r1", args: {}, succeeded: true });
    assert.equal(state.phase, "ACT");
    const res = recordToolExecution(state, {
      toolName: "read",
      callId: "r2",
      args: {},
      succeeded: true,
    });
    assert.equal(res.escalated, false);
    assert.equal(state.phase, "THINK");
    assert.equal(state.currentContract, null);
    assert.equal(state.usage.stepsUsed, 0);
    assert.equal(state.escalationReported, false);
    assert.ok(state.knownFacts.some((fact) => fact.includes("Step budget exhausted")));
  } finally {
    cleanup();
  }
});

test("file scope overflow still escalates", async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const commit = createMetaTools(store).find((t) => t.name === "commit_contract");
    const sid = "sess-files";
    store.get(sid, "build");
    await commit!.execute(
      {
        goal: "Edit files",
        allowed_tools: ["write", "edit"],
        estimated_steps: 6,
        max_files: 1,
        exit_criteria: "Done",
      },
      { sessionID: sid },
    );
    const state = store.get(sid, "build");
    recordToolExecution(state, { toolName: "write", callId: "w1", args: { path: "a.ts" }, succeeded: true });
    const res = recordToolExecution(state, {
      toolName: "write",
      callId: "w2",
      args: { path: "b.ts" },
      succeeded: true,
    });
    assert.equal(res.escalated, true);
    assert.equal(state.phase, "ESCALATE");
  } finally {
    cleanup();
  }
});

test("DISCARD prunes noisy tool messages while preserving knownFacts and excludedItems", async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const meta = createMetaTools(store);
    const commit = meta.find((t) => t.name === "commit_contract")!;
    const discard = meta.find((t) => t.name === "discard_iteration")!;
    const sid = "sess-discard";

    store.get(sid, "plan");
    await commit.execute(
      {
        goal: "Search wrong directory",
        allowed_tools: ["grep"],
        estimated_steps: 3,
        exit_criteria: "Found symbol",
      },
      { sessionID: sid },
    );

    const state = store.get(sid, "plan");
    recordToolExecution(state, {
      toolName: "grep",
      callId: "call-noisy-1",
      args: { path: "legacy/" },
      succeeded: true,
    });
    store.save(state);

    await discard.execute(
      {
        reason: "legacy directory is deprecated",
        known_facts: ["Active code lives outside legacy/"],
        excluded_items: ["legacy/"],
      },
      { sessionID: sid },
    );

    const after = store.get(sid, "plan");
    assert.equal(after.phase, "THINK");
    assert.ok(after.knownFacts.includes("Active code lives outside legacy/"));
    assert.ok(after.excludedItems.includes("legacy/"));
    assert.ok(after.discardedToolCallIds.includes("call-noisy-1"));

    const msgs = [
      { role: "user", content: [{ type: "text", text: "Find symbol X" }] },
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "call-noisy-1", toolName: "grep" }],
      },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "call-noisy-1", result: "noise" }],
      },
    ];
    const pruned = filterDiscardedMessages(msgs, after.discardedToolCallIds);
    assert.equal(pruned.length, 1);

    // Status bars are appended to tool results by the tool hook; message history stays append-only.
    const withBar = injectStatusBarIntoMessages(pruned, after);
    const bar = formatStatusBar(after);
    assert.ok(bar.includes("Mode: plan | State: THINK"));
    assert.equal(withBar, pruned);
  } finally {
    cleanup();
  }
});

test("build -> plan mode switch detects write contract violation", () => {
  const { contract } = buildAndClampContract(
    {
      goal: "Edit file",
      allowed_tools: ["read", "edit"],
      estimated_steps: 2,
      exit_criteria: "File edited",
    },
    "build",
    "iter-9",
  );
  assert.equal(contractViolatesMode(contract, "build"), false);
  assert.equal(contractViolatesMode(contract, "plan"), true);
});

test("system instruction follows user language by default and accepts free-form language prompt", () => {
  const auto = buildSystemInstruction();
  assert.match(auto, /same language as the user's latest message/i);

  const custom = buildSystemInstruction("日本語 (Japanese)");
  assert.ok(
    custom.includes(
      "Write contract fields, summaries, and user-facing responses in: 日本語 (Japanese).",
    ),
  );
});

test("plan mode allows contracted shell calls and still rejects write tools", () => {
  const { store, cleanup } = makeTempStore();
  try {
    const { contract } = buildAndClampContract(
      {
        goal: "Inspect workspace",
        allowed_tools: ["shell", "write", "edit"],
        allow_bash: true,
        estimated_steps: 2,
        exit_criteria: "Files listed",
      },
      "plan",
      "iter-plan-shell",
    );
    const state = store.get("sess-plan-shell", "plan");
    state.currentContract = contract;
    state.phase = "ACT";

    assert.equal(
      validateToolExecution("shell", { command: "find . -maxdepth 1 | head" }, state).allowed,
      true,
    );
    assert.equal(
      validateToolExecution("write", { path: "a.ts" }, state).allowed,
      false,
    );
  } finally {
    cleanup();
  }
});
