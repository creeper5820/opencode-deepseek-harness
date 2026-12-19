export type BaseMode = "plan" | "build";

export type HarnessPhase = "THINK" | "ACT" | "ESCALATE";

export type HarnessToggle = "auto" | "on" | "off";

export type GatingStrategy = "cache" | "strict";

export interface AllowedScope {
  tools: string[];
  paths: string[];
  keywords: string[];
  allowBash: boolean;
  allowExecute: boolean;
}

export interface ContractBudget {
  estimatedSteps: number;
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
  totalFailures: number;
  lastFailureMessageId?: string;
}

export interface DiscardRecord {
  iterationId: string;
  goal: string;
  reason: string;
  knownFacts: string[];
  excludedItems: string[];
  discardedAt: string;
}

export interface EscalationReport {
  iterationId: string;
  findings: string[];
  deviation: string;
  requestedSteps: number;
  reportedAt: string;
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
  discardedIterationIds: string[];
  knownFacts: string[];
  excludedItems: string[];
  discardHistory: DiscardRecord[];
  lastEscalation: EscalationReport | null;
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

export const CODE_MODE_TOOLS = new Set<string>(["execute"]);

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

export const PLAN_READONLY_SHELL_ALLOWLIST = [
  "rg",
  "fd",
  "fdfind",
  "ls",
  "cat",
  "head",
  "tail",
  "wc",
  "stat",
  "file",
  "pwd",
  "which",
  "git status",
  "git diff",
  "git log",
  "git show",
  "git branch",
  "git rev-parse",
];

export const PLAN_FORBIDDEN_SHELL_TOKENS = [
  ">",
  ">>",
  "|",
  "&&",
  "||",
  ";",
  "$(",
  "`",
  "rm ",
  "mv ",
  "cp ",
  "chmod ",
  "chown ",
  "tee ",
  "sed -i",
  "perl -i",
  "git add",
  "git commit",
  "git push",
  "git reset",
  "git checkout",
  "git clean",
];
