import path from "node:path";
import {
  ALL_META_TOOLS,
  CODE_MODE_TOOLS,
  META_TOOL_NAMES,
  PLAN_ALLOWED_TOOLS,
  PLAN_FORBIDDEN_SHELL_TOKENS,
  PLAN_READONLY_SHELL_ALLOWLIST,
  SHELL_TOOLS,
  WRITE_TOOLS,
  type BaseMode,
  type GatingStrategy,
  type HarnessState,
} from "./types.ts";
import { extractTouchedPath } from "./accounting.ts";

export function normalizeToolId(toolId: string): string {
  const lower = toolId.trim().toLowerCase();
  if (lower === "bash") return "shell";
  return lower;
}

export function isToolVisibleInState(
  toolId: string,
  state: HarnessState,
): boolean {
  const id = normalizeToolId(toolId);

  if (state.phase === "THINK") {
    return id === META_TOOL_NAMES.COMMIT_CONTRACT;
  }

  if (state.phase === "ESCALATE") {
    return id === META_TOOL_NAMES.REPORT_RISK;
  }

  // ACT phase
  const contract = state.currentContract;
  if (!contract) {
    return id === META_TOOL_NAMES.COMMIT_CONTRACT;
  }

  const budgetExhausted = state.usage.stepsUsed >= contract.budget.maxSteps;
  if (budgetExhausted) {
    return (
      id === META_TOOL_NAMES.COMPLETE_ITERATION ||
      id === META_TOOL_NAMES.DISCARD_ITERATION
    );
  }

  if (
    id === META_TOOL_NAMES.COMPLETE_ITERATION ||
    id === META_TOOL_NAMES.DISCARD_ITERATION
  ) {
    return true;
  }
  if (ALL_META_TOOLS.has(id)) {
    return false;
  }

  if (state.baseMode === "plan") {
    if (WRITE_TOOLS.has(id) || CODE_MODE_TOOLS.has(id)) {
      return false;
    }
  }

  if (SHELL_TOOLS.has(id) && !contract.allowedScope.allowBash) {
    return false;
  }
  if (CODE_MODE_TOOLS.has(id) && !contract.allowedScope.allowExecute) {
    return false;
  }

  return contract.allowedScope.tools.includes(id);
}

export function isToolVisibleInBaseMode(
  toolId: string,
  baseMode: BaseMode,
): boolean {
  const id = normalizeToolId(toolId);
  if (ALL_META_TOOLS.has(id)) return true;
  if (CODE_MODE_TOOLS.has(id)) return false;
  if (baseMode === "plan") {
    if (WRITE_TOOLS.has(id)) return false;
    return PLAN_ALLOWED_TOOLS.has(id);
  }
  return true;
}

export function filterToolMapInPlace(
  tools: Record<string, unknown>,
  state: HarnessState,
  strategy: GatingStrategy = "cache",
): { kept: string[]; removed: string[] } {
  const kept: string[] = [];
  const removed: string[] = [];
  for (const key of Object.keys(tools)) {
    const visible =
      strategy === "strict"
        ? isToolVisibleInState(key, state)
        : isToolVisibleInBaseMode(key, state.baseMode);
    if (visible) {
      kept.push(key);
    } else {
      delete tools[key];
      removed.push(key);
    }
  }
  return { kept, removed };
}

function normalizePathForCompare(p: string): string {
  return path.posix.normalize(p.replace(/\\/g, "/")).replace(/^\.\//, "");
}

export function isPathWithinAllowed(
  targetPath: string,
  allowedPaths: string[],
): boolean {
  if (allowedPaths.length === 0) return true;
  const target = normalizePathForCompare(targetPath);
  for (const rawAllowed of allowedPaths) {
    const allowed = normalizePathForCompare(rawAllowed).replace(/\/+$/, "");
    if (!allowed || allowed === "." || allowed === "*") return true;
    if (target === allowed || target.startsWith(`${allowed}/`) || target.includes(allowed)) {
      return true;
    }
  }
  return false;
}

export function isReadOnlyShellCommand(command: string): boolean {
  const trimmed = command.trim();
  if (!trimmed) return false;
  for (const token of PLAN_FORBIDDEN_SHELL_TOKENS) {
    if (trimmed.includes(token)) return false;
  }
  return PLAN_READONLY_SHELL_ALLOWLIST.some(
    (prefix) => trimmed === prefix || trimmed.startsWith(`${prefix} `),
  );
}

export function validateToolExecution(
  toolId: string,
  args: Record<string, unknown> | undefined,
  state: HarnessState,
): { allowed: boolean; reason?: string } {
  const id = normalizeToolId(toolId);

  if (!isToolVisibleInState(id, state)) {
    return {
      allowed: false,
      reason: `Tool "${id}" is not permitted in phase ${state.phase} (${state.baseMode} mode).`,
    };
  }

  if (ALL_META_TOOLS.has(id)) {
    return { allowed: true };
  }

  const contract = state.currentContract;
  if (!contract) {
    return { allowed: false, reason: "No active iteration contract." };
  }

  if (SHELL_TOOLS.has(id)) {
    const cmd =
      typeof args?.command === "string"
        ? args.command
        : typeof args?.cmd === "string"
          ? args.cmd
          : "";
    if (state.baseMode === "plan" && !isReadOnlyShellCommand(cmd)) {
      return {
        allowed: false,
        reason: `Plan mode only permits read-only shell commands. Rejected: "${cmd.slice(0, 80)}"`,
      };
    }
  }

  const touchedPath = extractTouchedPath(id, args);
  if (
    touchedPath &&
    contract.allowedScope.paths.length > 0 &&
    !isPathWithinAllowed(touchedPath, contract.allowedScope.paths)
  ) {
    return {
      allowed: false,
      reason: `Path "${touchedPath}" is outside contract allowed_paths [${contract.allowedScope.paths.join(", ")}].`,
    };
  }

  return { allowed: true };
}
