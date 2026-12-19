import { buildAndClampContract, type RawContractInput } from "./contract.ts";
import { appendUnique, createEmptyUsage, type HarnessStateStore } from "./state.ts";
import { GLOBAL_BUDGET_LIMITS, META_TOOL_NAMES } from "./types.ts";

export interface MetaToolRegistration {
  name: string;
  description: string;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  execute: (
    args: any,
    ctx: { sessionID?: string },
  ) => Promise<{ output: Record<string, unknown>; content: string }>;
}

export function createMetaTools(store: HarnessStateStore): MetaToolRegistration[] {
  return [
    {
      name: META_TOOL_NAMES.COMMIT_CONTRACT,
      description:
        "THINK phase only. Commit a single verifiable iteration contract to transition into ACT phase. The harness clamps budget limits and applies the active plan/build mode capability ceiling.",
      input: {
        type: "object",
        properties: {
          goal: {
            type: "string",
            description: "Single concrete, verifiable goal for this iteration.",
          },
          allowed_tools: {
            type: "array",
            items: { type: "string" },
            description:
              "Minimal list of tool names needed in this iteration (e.g. ['websearch'], ['glob','grep'], ['read','edit'], ['write','shell']).",
          },
          allowed_paths: {
            type: "array",
            items: { type: "string" },
            description: "Optional path prefixes restricting file access in this iteration.",
          },
          allowed_keywords: {
            type: "array",
            items: { type: "string" },
            description: "Optional search keywords or focus areas.",
          },
          allow_bash: {
            type: "boolean",
            description: "Set true only if shell execution is required in this iteration.",
          },
          allow_execute: {
            type: "boolean",
            description: "Set true only if code-mode execute is required (build mode only).",
          },
          estimated_steps: {
            type: "integer",
            minimum: 1,
            maximum: 8,
            description: "Expected tool call count for this iteration (clamped to 1..8).",
          },
          max_files: {
            type: "integer",
            minimum: 1,
            maximum: 20,
            description: "Optional max distinct files touched in this iteration.",
          },
          exit_criteria: {
            type: "string",
            description: "Objective condition that ends this iteration.",
          },
        },
        required: ["goal", "allowed_tools", "estimated_steps", "exit_criteria"],
      },
      output: {
        type: "object",
        properties: {
          iteration_id: { type: "string" },
          phase: { type: "string" },
          locked_tools: { type: "array", items: { type: "string" } },
          max_steps: { type: "integer" },
          adjustments: { type: "array", items: { type: "string" } },
        },
      },
      execute: async (args: RawContractInput, ctx) => {
        const sessionId = ctx?.sessionID || "default";
        const state = store.get(sessionId);

        state.iterationSeq += 1;
        state.turnIterationCount = (state.turnIterationCount ?? 0) + 1;
        if (state.turnIterationCount > GLOBAL_BUDGET_LIMITS.MAX_ITERATIONS_PER_TURN) {
          state.phase = "ESCALATE";
          state.escalationReported = false;
          state.escalationReason = `total iterations in this turn exceeded limit (${GLOBAL_BUDGET_LIMITS.MAX_ITERATIONS_PER_TURN})`;
          store.save(state);
          return {
            output: {
              iteration_id: `iter-${state.iterationSeq}`,
              phase: state.phase,
              locked_tools: [],
              max_steps: 0,
              adjustments: [state.escalationReason],
            },
            content: `Iteration cap reached (${GLOBAL_BUDGET_LIMITS.MAX_ITERATIONS_PER_TURN}). Phase -> ESCALATE. Call report_risk to request human decision.`,
          };
        }
        const iterationId = `iter-${state.iterationSeq}`;
        const { contract, adjustments } = buildAndClampContract(
          args,
          state.baseMode,
          iterationId,
        );

        state.phase = "ACT";
        state.currentContract = contract;
        state.usage = createEmptyUsage();
        state.activeToolCallIds = [];
        state.escalationReported = false;
        state.escalationReason = null;
        store.save(state);

        const out = {
          iteration_id: iterationId,
          phase: state.phase,
          locked_tools: contract.allowedScope.tools,
          max_steps: contract.budget.maxSteps,
          adjustments,
        };
        const adjText =
          adjustments.length > 0 ? ` Adjustments: ${adjustments.join("; ")}.` : "";
        return {
          output: out,
          content: `Contract ${iterationId} locked in ${state.baseMode} mode. Phase -> ACT. Allowed tools: [${contract.allowedScope.tools.join(", ")}], max_steps=${contract.budget.maxSteps}.${adjText}`,
        };
      },
    },
    {
      name: META_TOOL_NAMES.COMPLETE_ITERATION,
      description:
        "ACT phase only. Close the current iteration after exit_criteria is met, store concise verified facts into external harness state, and return to THINK (or deliver the final answer if task_done is true).",
      input: {
        type: "object",
        properties: {
          summary: {
            type: "string",
            description: "Concise summary of what this iteration achieved.",
          },
          known_facts: {
            type: "array",
            items: { type: "string" },
            description: "Verified facts discovered in this iteration.",
          },
          excluded_items: {
            type: "array",
            items: { type: "string" },
            description: "Optional ruled-out paths or hypotheses.",
          },
          task_done: {
            type: "boolean",
            description: "Set true if the overall user request is completely satisfied.",
          },
        },
        required: ["summary"],
      },
      output: {
        type: "object",
        properties: {
          phase: { type: "string" },
          task_done: { type: "boolean" },
          steps_used: { type: "integer" },
        },
      },
      execute: async (args, ctx) => {
        const sessionId = ctx?.sessionID || "default";
        const state = store.get(sessionId);
        const stepsUsed = state.usage.stepsUsed;

        if (Array.isArray(args?.known_facts)) {
          state.knownFacts = appendUnique(state.knownFacts, args.known_facts);
        }
        if (typeof args?.summary === "string" && args.summary.trim()) {
          state.knownFacts = appendUnique(state.knownFacts, [args.summary.trim()]);
        }
        if (Array.isArray(args?.excluded_items)) {
          state.excludedItems = appendUnique(state.excludedItems, args.excluded_items);
        }

        state.phase = "THINK";
        state.currentContract = null;
        state.usage = createEmptyUsage();
        state.activeToolCallIds = [];
        store.save(state);

        const taskDone = Boolean(args?.task_done);
        return {
          output: {
            phase: state.phase,
            task_done: taskDone,
            steps_used: stepsUsed,
          },
          content: taskDone
            ? `Iteration completed in ${stepsUsed} step(s). Task marked done; provide the final response now.`
            : `Iteration completed in ${stepsUsed} step(s). Phase -> THINK. Call commit_contract for the next iteration.`,
        };
      },
    },
    {
      name: META_TOOL_NAMES.DISCARD_ITERATION,
      description:
        "ACT phase only. Discard noisy or falsified exploration from the current iteration. Removes this iteration's tool history from subsequent context while preserving known_facts and excluded_items, then returns to THINK.",
      input: {
        type: "object",
        properties: {
          reason: {
            type: "string",
            description: "Why the current iteration direction is discarded.",
          },
          known_facts: {
            type: "array",
            items: { type: "string" },
            description: "Confirmed facts to keep.",
          },
          excluded_items: {
            type: "array",
            items: { type: "string" },
            description: "Ruled-out files, directions, or hypotheses to avoid repeating.",
          },
        },
        required: ["reason"],
      },
      output: {
        type: "object",
        properties: {
          phase: { type: "string" },
          dropped_calls: { type: "integer" },
        },
      },
      execute: async (args, ctx) => {
        const sessionId = ctx?.sessionID || "default";
        const state = store.get(sessionId);
        const iterId = state.currentContract?.iterationId ?? `iter-${state.iterationSeq}`;
        const goal = state.currentContract?.goal ?? "unknown";
        const reason = String(args?.reason ?? "direction falsified").trim();
        const facts = Array.isArray(args?.known_facts) ? args.known_facts : [];
        const excluded = Array.isArray(args?.excluded_items) ? args.excluded_items : [];

        const droppedCount = state.activeToolCallIds.length;
        state.discardedToolCallIds = appendUnique(
          state.discardedToolCallIds,
          state.activeToolCallIds,
          200,
        );
        state.discardedIterationIds = appendUnique(
          state.discardedIterationIds,
          [iterId],
          50,
        );
        state.knownFacts = appendUnique(state.knownFacts, facts);
        state.excludedItems = appendUnique(state.excludedItems, excluded);
        state.discardHistory.push({
          iterationId: iterId,
          goal,
          reason,
          knownFacts: facts,
          excludedItems: excluded,
          discardedAt: new Date().toISOString(),
        });

        state.phase = "THINK";
        state.currentContract = null;
        state.usage = createEmptyUsage();
        state.activeToolCallIds = [];
        store.save(state);

        return {
          output: {
            phase: state.phase,
            dropped_calls: droppedCount,
          },
          content: `Iteration ${iterId} discarded (${droppedCount} tool calls marked for context pruning). Phase -> THINK. Call commit_contract with a revised scope.`,
        };
      },
    },
    {
      name: META_TOOL_NAMES.REPORT_RISK,
      description:
        "ESCALATE phase only. Report confirmed findings, root deviation, and requested budget to the user when the iteration exceeds budget or failure limits.",
      input: {
        type: "object",
        properties: {
          findings: {
            type: "array",
            items: { type: "string" },
            description: "Confirmed findings collected so far.",
          },
          deviation: {
            type: "string",
            description: "Why the iteration did not complete within budget.",
          },
          requested_steps: {
            type: "integer",
            minimum: 1,
            maximum: 8,
            description: "Requested step budget for the next iteration if approved.",
          },
        },
        required: ["findings", "deviation", "requested_steps"],
      },
      output: {
        type: "object",
        properties: {
          phase: { type: "string" },
          reported: { type: "boolean" },
        },
      },
      execute: async (args, ctx) => {
        const sessionId = ctx?.sessionID || "default";
        const state = store.get(sessionId);
        const iterId = state.currentContract?.iterationId ?? `iter-${state.iterationSeq}`;
        const findings = Array.isArray(args?.findings) ? args.findings : [];
        const deviation = String(args?.deviation ?? "").trim();
        const requestedSteps = Math.max(
          1,
          Math.min(8, Math.round(Number(args?.requested_steps) || 4)),
        );

        state.knownFacts = appendUnique(state.knownFacts, findings);
        state.lastEscalation = {
          iterationId: iterId,
          findings,
          deviation,
          requestedSteps,
          reportedAt: new Date().toISOString(),
        };
        state.escalationReported = true;
        store.save(state);

        return {
          output: {
            phase: state.phase,
            reported: true,
          },
          content: `Escalation recorded for ${iterId}. Present the findings, deviation, and requested budget (${requestedSteps} steps) to the user and stop for human decision.`,
        };
      },
    },
  ];
}
