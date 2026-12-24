export type BaseMode = "plan" | "build";

export type HarnessPhase = "THINK" | "ACT" | "ESCALATE";

export type HarnessToggle = "auto" | "on" | "off";

export type SubagentHarnessSwitch = "on" | "off" | null;

export const HARNESS_PERMISSION_ACTION = "deepseek_harness";

export interface AgentPermissionRule {
  action?: unknown;
  resource?: unknown;
  effect?: unknown;
}

export interface AgentInfoLike {
  id?: unknown;
  name?: unknown;
  mode?: unknown;
  permissions?: unknown;
}

export interface AllowedScope {
  tools: string[];
  paths: string[];
  allowBash: boolean;
}

export interface ContractBudget {
  maxSteps: number;
  maxFiles: number;
  maxConsecutiveFailures: number;
}

export interface IterationContract {
  iterationId: string;
  goal: string;
  allowedScope: AllowedScope;
  budget: ContractBudget;
  exitCriteria: string;
  createdAt: string;
}

export interface BudgetUsage {
  stepsUsed: number;
  touchedFiles: string[];
  consecutiveFailures: number;
  lastFailureMessageId?: string;
}

export interface HarnessState {
  sessionId: string;
  baseMode: BaseMode;
  phase: HarnessPhase;
  iterationSeq: number;
  currentContract: IterationContract | null;
  usage: BudgetUsage;
  activeToolCallIds: string[];
  discardedToolCallIds: string[];
  knownFacts: string[];
  excludedItems: string[];
  escalationReported: boolean;
  escalationReason: string | null;
  turnIterationCount: number;
  lastUserMessageCount: number;
  updatedAt: string;
}

export const META_TOOL_NAMES = {
  COMMIT_CONTRACT: "commit_contract",
  COMPLETE_ITERATION: "complete_iteration",
  DISCARD_ITERATION: "discard_iteration",
  REPORT_RISK: "report_risk",
} as const;

export const ALL_META_TOOLS = new Set<string>(Object.values(META_TOOL_NAMES));

export const WRITE_TOOLS = new Set<string>([
  "write",
  "edit",
  "patch",
  "generate_image",
  "generate_video",
]);

export const SHELL_TOOLS = new Set<string>(["shell", "bash"]);


export const PLAN_ALLOWED_TOOLS = new Set<string>([
  "read",
  "glob",
  "grep",
  "websearch",
  "webfetch",
  "skill",
  "question",
  "shell",
  "bash",
]);

export const GLOBAL_BUDGET_LIMITS = {
  MAX_STEPS_PER_ITERATION: 8,
  MIN_STEPS_PER_ITERATION: 1,
  DEFAULT_MAX_FILES: 12,
  MAX_FILES_PER_ITERATION: 20,
  MAX_CONSECUTIVE_FAILURES: 3,
  MAX_ITERATIONS_PER_TURN: 10,
} as const;

