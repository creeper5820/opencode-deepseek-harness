import type { HarnessState } from "./types.ts";

const STATUS_BAR_PREFIX = "[DEEPSEEK-HARNESS ";

const HARNESS_SYSTEM_BLOCK = [
  "# DeepSeek Harness Controlled Workflow",
  "",
  "Execution in this session is controlled by a deterministic three-phase state machine shared across both plan and build modes:",
  "1. THINK: Only `commit_contract` is available. Define one verifiable `goal`, narrow `allowed_tools` (and optional `allowed_paths` / `allowed_keywords`), a realistic `estimated_steps` budget, and objective `exit_criteria`. Do not request tools you do not need in this iteration.",
  "2. ACT: Only tools inside the locked contract plus `complete_iteration` and `discard_iteration` are available. Execute strictly toward `exit_criteria`. As soon as `exit_criteria` is satisfied, call `complete_iteration` with verified facts. If the direction is falsified or produces noisy output, call `discard_iteration` with known facts and excluded items so the noisy steps are dropped from context.",
  "3. RE-THINK ON ITERATION BUDGET: When an ACT iteration reaches its step budget before the overall task finishes, do NOT stop the task. Call `complete_iteration(task_done=false)` (with current progress and remaining work) or `discard_iteration` to return to THINK and commit a focused follow-up contract; a tool call that exceeds the step budget automatically returns to THINK for replanning.",
  "4. ESCALATE: Reserved for true hard blockers (consecutive tool failures reaching limit, file-scope overflow, or exceeding total iteration cap). When in ESCALATE, call `report_risk` to report to the human.",
  "",
  "Constraints:",
  "- Plan mode enforces a read-only capability ceiling: write tools and code-mode `execute` are removed by the harness.",
  "- Build mode permits contracted write and execution tools within the declared scope.",
  "- When all budgeted steps in an ACT iteration are consumed, close with `complete_iteration` or `discard_iteration`; a tool call beyond the step budget automatically returns to THINK for replanning.",
  "- Never fabricate tool results or assume unverified file contents. Keep responses concise, factual, and grounded in observed tool outputs.",
].join("\n");

export function formatStatusBar(state: HarnessState): string {
  const stepText = state.currentContract
    ? `${state.usage.stepsUsed}/${state.currentContract.budget.maxSteps}`
    : "0/0";

  let allowedText = "commit_contract ONLY";
  if (state.phase === "ESCALATE") {
    allowedText = "report_risk ONLY";
  } else if (state.phase === "ACT" && state.currentContract) {
    if (state.usage.stepsUsed >= state.currentContract.budget.maxSteps) {
      allowedText =
        "complete_iteration or discard_iteration ONLY (step budget reached; return to THINK and replan)";
    } else {
      const tools = [
        ...state.currentContract.allowedScope.tools,
        "complete_iteration",
        "discard_iteration",
      ].join(",");
      const paths = state.currentContract.allowedScope.paths.join(",");
      allowedText = paths ? `${tools} @ ${paths}` : tools;
    }
  }

  return `${STATUS_BAR_PREFIX}| Mode: ${state.baseMode} | State: ${state.phase} | Step: ${stepText} | Allowed: ${allowedText}]`;
}

export function formatExternalMemorySummary(state: HarnessState): string {
  const lines: string[] = [];
  lines.push("## Harness External State");
  lines.push(`- Mode: ${state.baseMode}`);
  lines.push(`- Phase: ${state.phase}`);
  if (state.currentContract) {
    lines.push(`- Active Goal (${state.currentContract.iterationId}): ${state.currentContract.goal}`);
    lines.push(`- Exit Criteria: ${state.currentContract.exitCriteria}`);
    lines.push(
      `- Budget Usage: steps ${state.usage.stepsUsed}/${state.currentContract.budget.maxSteps}, files ${state.usage.touchedFiles.length}/${state.currentContract.budget.maxFiles}, consecutive failures ${state.usage.consecutiveFailures}/${state.currentContract.budget.maxConsecutiveFailures}`,
    );
  }
  if (state.escalationReason) {
    lines.push(`- Escalation Reason: ${state.escalationReason}`);
  }
  if (state.knownFacts.length > 0) {
    lines.push("- Known Facts:");
    for (const fact of state.knownFacts.slice(-15)) {
      lines.push(`  - ${fact}`);
    }
  }
  if (state.excludedItems.length > 0) {
    lines.push("- Excluded Items:");
    for (const item of state.excludedItems.slice(-15)) {
      lines.push(`  - ${item}`);
    }
  }
  return lines.join("\n");
}

export function buildSystemInstruction(language?: string): string {
  const custom = typeof language === "string" ? language.replace(/\s+/g, " ").trim() : "";
  const languageRule = custom
    ? `- Language: Write contract fields, summaries, and user-facing responses in: ${custom}.`
    : "- Language: Use the same language as the user's latest message for contract fields, summaries, and user-facing responses.";
  return `${HARNESS_SYSTEM_BLOCK}\n${languageRule}`;
}

export function buildTrailingStatusSuffix(state: HarnessState): string {
  const parts: string[] = [formatStatusBar(state)];
  if (state.phase !== "ACT") {
    if (state.escalationReason) {
      parts.push(`Escalation: ${state.escalationReason}`);
    }
    if (state.knownFacts.length > 0) {
      parts.push(`Known facts: ${state.knownFacts.slice(-10).join(" | ")}`);
    }
    if (state.excludedItems.length > 0) {
      parts.push(`Excluded: ${state.excludedItems.slice(-10).join(" | ")}`);
    }
  }
  return `\n${parts.join("\n")}`;
}

export function injectStatusBarIntoMessages(
  messages: any[],
  state: HarnessState,
): any[] {
  if (!Array.isArray(messages) || messages.length === 0) {
    return messages;
  }
  // Keep history strictly append-only: do not mutate existing messages or inject ephemeral turns.
  // Status updates are appended persistently to tool outputs in tool.hook("execute.after").
  void state;
  return messages;
}

export function filterDiscardedMessages(
  messages: any[],
  discardedCallIds: string[],
): any[] {
  if (!Array.isArray(messages) || discardedCallIds.length === 0) {
    return messages;
  }
  const dropSet = new Set(discardedCallIds);
  const filtered: any[] = [];

  for (const msg of messages) {
    if (!msg || typeof msg !== "object") {
      filtered.push(msg);
      continue;
    }

    if (Array.isArray(msg.content)) {
      const keptParts = msg.content.filter((part: any) => {
        if (!part || typeof part !== "object") return true;
        const callId = part.toolCallId ?? part.callID ?? part.id;
        if (
          (part.type === "tool-call" ||
            part.type === "tool-result" ||
            part.type === "tool_use" ||
            part.type === "tool_result") &&
          typeof callId === "string" &&
          dropSet.has(callId)
        ) {
          return false;
        }
        return true;
      });
      if (keptParts.length === 0 && (msg.role === "tool" || msg.role === "assistant")) {
        continue;
      }
      if (keptParts.length !== msg.content.length) {
        filtered.push({ ...msg, content: keptParts });
      } else {
        filtered.push(msg);
      }
      continue;
    }

    filtered.push(msg);
  }

  return filtered;
}

export function countUserMessages(messages: any[]): number {
  if (!Array.isArray(messages)) return 0;
  let count = 0;
  for (const m of messages) {
    if (m?.role !== "user") continue;
    if (
      Array.isArray(m.content) &&
      m.content.length === 1 &&
      m.content[0]?.type === "text" &&
      typeof m.content[0]?.text === "string" &&
      m.content[0].text.startsWith(STATUS_BAR_PREFIX)
    ) {
      continue;
    }
    count += 1;
  }
  return count;
}
