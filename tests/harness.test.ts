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
} from "../context.ts";
import { buildAndClampContract, contractViolatesMode } from "../contract.ts";
import { filterToolMapInPlace, validateToolExecution } from "../gating.ts";
import { createMetaTools } from "../meta-tools.ts";
import plugin, {
  hasAllMetaTools,
  resolveBaseMode,
  resolveSubagentHarnessSwitch,
} from "../index.ts";
import { HarnessStateStore } from "../state.ts";
import { HARNESS_PERMISSION_ACTION } from "../types.ts";

function makeTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deepseek-harness-test-"));
  return {
    dir,
    store: new HarnessStateStore(dir),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test("plan mode ceiling removes write tools", () => {
  const { contract, adjustments } = buildAndClampContract(
    {
      goal: "Inspect module entry points",
      allowed_tools: ["glob", "grep", "edit", "write", "execute"],
      estimated_steps: 20,
      exit_criteria: "Entry file identified",
    },
    "plan",
    "iter-1",
  );

  assert.deepEqual(contract.allowedScope.tools, ["glob", "grep"]);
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
    recordToolExecution(state, {
      toolName: "shell",
      callId: "c3",
      args: {},
      succeeded: false,
    });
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
    recordToolExecution(state, {
      toolName: "read",
      callId: "r2",
      args: {},
      succeeded: true,
    });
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
    recordToolExecution(state, {
      toolName: "write",
      callId: "w2",
      args: { path: "b.ts" },
      succeeded: true,
    });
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

    const bar = formatStatusBar(after);
    assert.ok(bar.includes("Mode: plan | State: THINK"));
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
  assert.ok(
    auto.includes(
      "Always use opencode's native read/write tools so that relevant context is loaded automatically and readable change records are shown to the user.",
    ),
  );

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

test("resolveSubagentHarnessSwitch reads exact subagent permission rules with last-match-wins", () => {
  assert.equal(
    resolveSubagentHarnessSwitch({
      mode: "subagent",
      permissions: [
        { action: "*", resource: "*", effect: "allow" },
        { action: "subagent", resource: "*", effect: "deny" },
      ],
    }),
    null,
  );

  assert.equal(
    resolveSubagentHarnessSwitch({
      mode: "subagent",
      permissions: [
        { action: "*", resource: "*", effect: "deny" },
        { action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "allow" },
      ],
    }),
    "on",
  );

  assert.equal(
    resolveSubagentHarnessSwitch({
      mode: "subagent",
      permissions: [
        { action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "allow" },
        { action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "deny" },
      ],
    }),
    "off",
  );

  assert.equal(
    resolveSubagentHarnessSwitch({
      mode: "subagent",
      permissions: [
        { action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "allow" },
        { action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "ask" },
      ],
    }),
    null,
  );

  assert.equal(
    resolveSubagentHarnessSwitch({
      mode: "subagent",
      permissions: [{ action: HARNESS_PERMISSION_ACTION, resource: "other", effect: "allow" }],
    }),
    null,
  );

  assert.equal(
    resolveSubagentHarnessSwitch({
      mode: "primary",
      permissions: [{ action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "allow" }],
    }),
    null,
  );
});

test("resolveBaseMode applies subagent permission switch with explicit off taking precedence", () => {
  assert.equal(resolveBaseMode("plan"), "plan");
  assert.equal(resolveBaseMode("build"), "build");
  assert.equal(resolveBaseMode("coder"), null);

  assert.equal(
    resolveBaseMode("coder", {
      mode: "subagent",
      permissions: [{ action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "allow" }],
    }),
    "build",
  );

  assert.equal(
    resolveBaseMode("coder", {
      mode: "subagent",
      permissions: [{ action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "deny" }],
    }),
    null,
  );

  assert.equal(
    resolveBaseMode("custom/plan", {
      mode: "subagent",
      permissions: [{ action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "deny" }],
    }),
    null,
  );

  assert.equal(
    resolveBaseMode("custom/plan", {
      mode: "subagent",
      permissions: [{ action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "allow" }],
    }),
    "plan",
  );

  assert.equal(
    resolveBaseMode("custom-primary", {
      mode: "primary",
      permissions: [{ action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "allow" }],
    }),
    null,
  );
});

test("plugin setup activates harness for opted-in subagents via agent.get and guards missing meta-tools", async () => {
  const registeredTools: Array<{ name: string; options?: Record<string, unknown> }> = [];
  const sessionHooks = new Map<string, (ctx: any) => Promise<void>>();
  const toolHooks = new Map<string, (ctx: any) => Promise<void>>();
  const requestedAgentIds: string[] = [];

  const agents: Record<string, unknown> = {
    coder: {
      id: "coder",
      mode: "subagent",
      permissions: [
        { action: "*", resource: "*", effect: "allow" },
        { action: "subagent", resource: "*", effect: "deny" },
        { action: "question", resource: "*", effect: "deny" },
        { action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "allow" },
      ],
    },
    CoderOff: {
      id: "CoderOff",
      mode: "subagent",
      permissions: [
        { action: "*", resource: "*", effect: "allow" },
        { action: HARNESS_PERMISSION_ACTION, resource: "*", effect: "deny" },
      ],
    },
    explore: {
      id: "explore",
      mode: "subagent",
      permissions: [
        { action: "*", resource: "*", effect: "deny" },
        { action: "read", resource: "*", effect: "allow" },
      ],
    },
  };

  const mockContext = {
    options: {},
    agent: {
      get: async ({ agentID }: { agentID: string }) => {
        requestedAgentIds.push(agentID);
        if (!(agentID in agents)) {
          throw new Error(`Agent not found: ${agentID}`);
        }
        return { location: { directory: "/tmp" }, data: agents[agentID] };
      },
    },
    tool: {
      transform: async (fn: (draft: any) => void) => {
        fn({
          get: () => undefined,
          remove: () => {},
          add: (tool: any) => registeredTools.push(tool),
        });
      },
      reload: async () => {},
      hook: async (name: string, fn: (ctx: any) => Promise<void>) => {
        toolHooks.set(name, fn);
      },
    },
    session: {
      hook: async (name: string, fn: (ctx: any) => Promise<void>) => {
        sessionHooks.set(name, fn);
      },
    },
  };

  const prevEnv = process.env.OPENCODE_DEEPSEEK_HARNESS;
  delete process.env.OPENCODE_DEEPSEEK_HARNESS;

  const stateDir = path.join(os.homedir(), ".local", "share", "opencode", "deepseek-harness");
  const testSessionIds = [
    `test-subagent-on-${process.pid}`,
    `test-subagent-off-${process.pid}`,
    `test-subagent-nomodel-${process.pid}`,
    `test-subagent-missing-meta-${process.pid}`,
    `test-subagent-missing-agent-${process.pid}`,
  ];

  const makeToolMap = () => ({
    commit_contract: {},
    complete_iteration: {},
    discard_iteration: {},
    report_risk: {},
    read: {},
    edit: {},
    execute: {},
  });

  try {
    await plugin.setup(mockContext);

    assert.equal(registeredTools.length, 4);
    for (const tool of registeredTools) {
      assert.equal(tool.options?.permission, HARNESS_PERMISSION_ACTION);
      assert.equal(tool.options?.codemode, false);
    }

    const contextHook = sessionHooks.get("context");
    const beforeHook = toolHooks.get("execute.before");
    assert.ok(contextHook && beforeHook);

    // 1. Subagent with deepseek_harness: allow + DeepSeek model activates in build mode.
    const onCtx = {
      sessionID: testSessionIds[0],
      agent: "coder",
      model: { providerID: "insta-deepseek", id: "deepseek-v4-flash" },
      tools: makeToolMap(),
      system: ["base prompt"],
      messages: [{ role: "user", content: "implement task" }],
    };
    await contextHook(onCtx);
    assert.ok("commit_contract" in onCtx.tools);
    assert.equal("execute" in onCtx.tools, false);
    assert.equal(onCtx.system.length, 2);
    await assert.rejects(
      () => beforeHook({ sessionID: testSessionIds[0], tool: "read", input: {} }),
      /not permitted in phase THINK \(build mode\)/,
    );

    // 2. Subagent with deepseek_harness: deny stays disabled and preserves exact agentID casing.
    const offCtx = {
      sessionID: testSessionIds[1],
      agent: "CoderOff",
      model: { providerID: "insta-deepseek", id: "deepseek-v4-flash" },
      tools: makeToolMap(),
      system: ["base prompt"],
      messages: [{ role: "user", content: "task" }],
    };
    await contextHook(offCtx);
    assert.ok(requestedAgentIds.includes("CoderOff"));
    assert.equal("commit_contract" in offCtx.tools, false);
    assert.equal(offCtx.system.length, 1);
    await beforeHook({ sessionID: testSessionIds[1], tool: "read", input: {} });

    // 3. Subagent with deepseek_harness: allow + non-DeepSeek model stays disabled in auto mode.
    const nonDeepSeekCtx = {
      sessionID: testSessionIds[2],
      agent: "coder",
      model: { providerID: "anthropic", id: "claude-sonnet" },
      tools: makeToolMap(),
      system: ["base prompt"],
      messages: [{ role: "user", content: "task" }],
    };
    await contextHook(nonDeepSeekCtx);
    assert.equal("commit_contract" in nonDeepSeekCtx.tools, false);
    assert.equal(nonDeepSeekCtx.system.length, 1);

    // 4. Missing meta-tool prevents activation deadlock and cleans remaining meta-tools.
    const missingMetaTools: Record<string, unknown> = {
      complete_iteration: {},
      read: {},
    };
    assert.equal(hasAllMetaTools(missingMetaTools), false);
    const missingMetaCtx = {
      sessionID: testSessionIds[3],
      agent: "coder",
      model: { providerID: "insta-deepseek", id: "deepseek-v4-flash" },
      tools: missingMetaTools,
      system: ["base prompt"],
      messages: [{ role: "user", content: "task" }],
    };
    await contextHook(missingMetaCtx);
    assert.equal("complete_iteration" in missingMetaCtx.tools, false);
    assert.equal(missingMetaCtx.system.length, 1);

    // 5. Unknown agent error from context.agent.get degrades gracefully.
    const unknownCtx = {
      sessionID: testSessionIds[4],
      agent: "nonexistent-subagent",
      model: { providerID: "insta-deepseek", id: "deepseek-v4-flash" },
      tools: makeToolMap(),
      system: ["base prompt"],
      messages: [{ role: "user", content: "task" }],
    };
    await contextHook(unknownCtx);
    assert.equal("commit_contract" in unknownCtx.tools, false);
    assert.equal(unknownCtx.system.length, 1);
  } finally {
    if (prevEnv === undefined) {
      delete process.env.OPENCODE_DEEPSEEK_HARNESS;
    } else {
      process.env.OPENCODE_DEEPSEEK_HARNESS = prevEnv;
    }
    for (const sid of testSessionIds) {
      fs.rmSync(path.join(stateDir, `${sid}.json`), { force: true });
    }
  }
});
