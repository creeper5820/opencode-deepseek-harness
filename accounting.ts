import { appendUnique, createEmptyUsage } from "./state.ts";
import { ALL_META_TOOLS, type HarnessState } from "./types.ts";

export interface ExecutionRecordInput {
  toolName: string;
  callId?: string;
  messageId?: string;
  args: Record<string, unknown> | undefined;
  succeeded: boolean;
}

export interface AccountingOutcome {
  escalated: boolean;
  reason: string | null;
}

export function extractTouchedPath(
  toolName: string,
  args: Record<string, unknown> | undefined,
): string | null {
  if (!args || typeof args !== "object") return null;
  const candidateKeys = [
    "file_path",
    "filePath",
    "path",
    "target",
    "file",
    "directory",
  ];
  for (const key of candidateKeys) {
    const val = args[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  if (toolName === "patch" && typeof args.patchText === "string") {
    const m = args.patchText.match(/^\*\*\* (?:Update|Add|Delete) File:\s*(.+)$/m);
    if (m?.[1]) return m[1].trim();
  }
  return null;
}

export function recordToolExecution(
  state: HarnessState,
  rec: ExecutionRecordInput,
): AccountingOutcome {
  const normalized = rec.toolName.trim().toLowerCase();
  if (ALL_META_TOOLS.has(normalized)) {
    return { escalated: false, reason: null };
  }

  if (rec.callId && !state.activeToolCallIds.includes(rec.callId)) {
    state.activeToolCallIds.push(rec.callId);
  }

  if (state.phase !== "ACT" || !state.currentContract) {
    return { escalated: false, reason: null };
  }

  state.usage.stepsUsed += 1;

  const touched = extractTouchedPath(normalized, rec.args);
  if (touched && !state.usage.touchedFiles.includes(touched)) {
    state.usage.touchedFiles.push(touched);
  }

  if (rec.succeeded) {
    state.usage.consecutiveFailures = 0;
    state.usage.lastFailureMessageId = undefined;
  } else {
    state.usage.totalFailures += 1;
    // Count parallel tool failures within the same assistant message as a single consecutive failure step.
    if (!rec.messageId || state.usage.lastFailureMessageId !== rec.messageId) {
      state.usage.consecutiveFailures += 1;
      state.usage.lastFailureMessageId = rec.messageId;
    }
  }

  const budget = state.currentContract.budget;
  if (state.usage.consecutiveFailures >= budget.maxConsecutiveFailures) {
    return escalate(
      state,
      `consecutive tool failures reached ${state.usage.consecutiveFailures}/${budget.maxConsecutiveFailures}`,
    );
  }

  if (state.usage.touchedFiles.length > budget.maxFiles) {
    return escalate(
      state,
      `touched files exceeded budget (${state.usage.touchedFiles.length}/${budget.maxFiles})`,
    );
  }

  if (state.usage.stepsUsed > budget.maxSteps) {
    // Step budget overrun is not a hard blocker: automatically return to THINK for replanning.
    const note = `Step budget exhausted (${state.usage.stepsUsed}/${budget.maxSteps}); auto-returned to THINK for replanning.`;
    state.knownFacts = appendUnique(state.knownFacts, [note]);
    state.phase = "THINK";
    state.currentContract = null;
    state.usage = createEmptyUsage();
    state.activeToolCallIds = [];
    state.escalationReported = false;
    state.escalationReason = null;
    return { escalated: false, reason: null };
  }

  return { escalated: false, reason: null };
}

function escalate(state: HarnessState, reason: string): AccountingOutcome {
  state.phase = "ESCALATE";
  state.escalationReported = false;
  state.escalationReason = reason;
  return { escalated: true, reason };
}
