import {
  ALL_META_TOOLS,
  CODE_MODE_TOOLS,
  GLOBAL_BUDGET_LIMITS,
  PLAN_ALLOWED_TOOLS,
  SHELL_TOOLS,
  WRITE_TOOLS,
  type BaseMode,
  type IterationContract,
} from "./types.ts";

export interface RawContractInput {
  goal: string;
  allowed_tools: string[];
  allowed_paths?: string[];
  allowed_keywords?: string[];
  allow_bash?: boolean;
  allow_execute?: boolean;
  estimated_steps: number;
  max_files?: number;
  exit_criteria: string;
}

export interface ContractValidationResult {
  contract: IterationContract;
  adjustments: string[];
}

function normalizeToolName(name: string): string {
  const trimmed = name.trim().toLowerCase();
  if (trimmed === "bash") return "shell";
  return trimmed;
}

function normalizeStringList(items: string[] | undefined): string[] {
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function buildAndClampContract(
  input: RawContractInput,
  baseMode: BaseMode,
  iterationId: string,
): ContractValidationResult {
  const adjustments: string[] = [];

  const goal = (input.goal ?? "").trim();
  if (!goal) {
    throw new Error("commit_contract requires a non-empty goal");
  }

  const exitCriteria = (input.exit_criteria ?? "").trim();
  if (!exitCriteria) {
    throw new Error("commit_contract requires a non-empty exit_criteria");
  }

  const rawEstimated = Number.isFinite(input.estimated_steps)
    ? Math.round(input.estimated_steps)
    : 3;
  const clampedSteps = Math.max(
    GLOBAL_BUDGET_LIMITS.MIN_STEPS_PER_ITERATION,
    Math.min(GLOBAL_BUDGET_LIMITS.MAX_STEPS_PER_ITERATION, rawEstimated),
  );
  if (clampedSteps !== rawEstimated) {
    adjustments.push(
      `estimated_steps clamped from ${rawEstimated} to ${clampedSteps} (limit ${GLOBAL_BUDGET_LIMITS.MAX_STEPS_PER_ITERATION})`,
    );
  }

  const rawMaxFiles = Number.isFinite(input.max_files)
    ? Math.round(input.max_files as number)
    : GLOBAL_BUDGET_LIMITS.DEFAULT_MAX_FILES;
  const clampedMaxFiles = Math.max(
    1,
    Math.min(GLOBAL_BUDGET_LIMITS.MAX_FILES_PER_ITERATION, rawMaxFiles),
  );
  if (input.max_files !== undefined && clampedMaxFiles !== rawMaxFiles) {
    adjustments.push(
      `max_files clamped from ${rawMaxFiles} to ${clampedMaxFiles} (limit ${GLOBAL_BUDGET_LIMITS.MAX_FILES_PER_ITERATION})`,
    );
  }

  let allowBash = Boolean(input.allow_bash);
  let allowExecute = Boolean(input.allow_execute);

  const normalizedTools: string[] = [];
  const seenTools = new Set<string>();
  for (const raw of input.allowed_tools ?? []) {
    if (typeof raw !== "string") continue;
    const t = normalizeToolName(raw);
    if (!t || ALL_META_TOOLS.has(t) || seenTools.has(t)) continue;

    if (SHELL_TOOLS.has(t)) {
      allowBash = true;
    }
    if (CODE_MODE_TOOLS.has(t)) {
      allowExecute = true;
    }
    seenTools.add(t);
    normalizedTools.push(t);
  }

  if (allowBash && !seenTools.has("shell")) {
    seenTools.add("shell");
    normalizedTools.push("shell");
  }
  if (allowExecute && !seenTools.has("execute")) {
    seenTools.add("execute");
    normalizedTools.push("execute");
  }

  const paths = normalizeStringList(input.allowed_paths);
  const keywords = normalizeStringList(input.allowed_keywords);

  const draft: IterationContract = {
    iterationId,
    goal,
    allowedScope: {
      tools: normalizedTools,
      paths,
      keywords,
      allowBash,
      allowExecute,
    },
    budget: {
      estimatedSteps: clampedSteps,
      maxSteps: clampedSteps,
      maxFiles: clampedMaxFiles,
      maxConsecutiveFailures: GLOBAL_BUDGET_LIMITS.MAX_CONSECUTIVE_FAILURES,
    },
    exitCriteria,
    createdAt: new Date().toISOString(),
  };

  return applyModeCeiling(draft, baseMode, adjustments);
}

export function applyModeCeiling(
  contract: IterationContract,
  baseMode: BaseMode,
  existingAdjustments: string[] = [],
): ContractValidationResult {
  const adjustments = [...existingAdjustments];
  const filteredTools: string[] = [];

  let allowBash = contract.allowedScope.allowBash;
  let allowExecute = contract.allowedScope.allowExecute;

  for (const tool of contract.allowedScope.tools) {
    if (baseMode === "plan") {
      if (WRITE_TOOLS.has(tool)) {
        adjustments.push(`plan mode removed write tool "${tool}"`);
        continue;
      }
      if (CODE_MODE_TOOLS.has(tool)) {
        allowExecute = false;
        adjustments.push(`plan mode removed code-mode tool "${tool}"`);
        continue;
      }
      if (!PLAN_ALLOWED_TOOLS.has(tool)) {
        adjustments.push(`plan mode removed non-readonly tool "${tool}"`);
        continue;
      }
    }
    filteredTools.push(tool);
  }

  if (baseMode === "plan" && allowExecute) {
    allowExecute = false;
    adjustments.push("plan mode disabled allowExecute");
  }

  if (!allowBash) {
    const idx = filteredTools.indexOf("shell");
    if (idx !== -1) filteredTools.splice(idx, 1);
  }

  if (!allowExecute) {
    const idx = filteredTools.indexOf("execute");
    if (idx !== -1) filteredTools.splice(idx, 1);
  }

  if (filteredTools.length === 0) {
    throw new Error(
      `commit_contract has no permitted tools left after applying ${baseMode} mode ceiling`,
    );
  }

  return {
    contract: {
      ...contract,
      allowedScope: {
        ...contract.allowedScope,
        tools: filteredTools,
        allowBash,
        allowExecute,
      },
    },
    adjustments,
  };
}

export function contractViolatesMode(
  contract: IterationContract,
  baseMode: BaseMode,
): boolean {
  if (baseMode !== "plan") return false;
  if (contract.allowedScope.allowExecute) return true;
  return contract.allowedScope.tools.some(
    (t) => WRITE_TOOLS.has(t) || CODE_MODE_TOOLS.has(t) || !PLAN_ALLOWED_TOOLS.has(t),
  );
}
