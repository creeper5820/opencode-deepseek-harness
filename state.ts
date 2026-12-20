import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BaseMode, BudgetUsage, HarnessState } from "./types.ts";

const DEFAULT_STATE_DIR = path.join(
  os.homedir(),
  ".local",
  "share",
  "opencode",
  "deepseek-harness",
);

export function createEmptyUsage(): BudgetUsage {
  return {
    stepsUsed: 0,
    touchedFiles: [],
    consecutiveFailures: 0,
  };
}

export function createInitialState(
  sessionId: string,
  baseMode: BaseMode = "build",
): HarnessState {
  return {
    sessionId,
    baseMode,
    phase: "THINK",
    iterationSeq: 0,
    currentContract: null,
    usage: createEmptyUsage(),
    activeToolCallIds: [],
    discardedToolCallIds: [],
    knownFacts: [],
    excludedItems: [],
    escalationReported: false,
    escalationReason: null,
    turnIterationCount: 0,
    lastUserMessageCount: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function sanitizeSessionId(sessionId: string): string {
  return sessionId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 128) || "default";
}

export class HarnessStateStore {
  private readonly dir: string;
  private readonly cache = new Map<string, HarnessState>();

  constructor(dir: string = DEFAULT_STATE_DIR) {
    this.dir = dir;
  }

  private filePath(sessionId: string): string {
    return path.join(this.dir, `${sanitizeSessionId(sessionId)}.json`);
  }

  get(sessionId: string, baseMode: BaseMode = "build"): HarnessState {
    const cached = this.cache.get(sessionId);
    if (cached) {
      return cached;
    }

    const fp = this.filePath(sessionId);
    if (fs.existsSync(fp)) {
      try {
        const raw = fs.readFileSync(fp, "utf8");
        const parsed = JSON.parse(raw) as HarnessState;
        if (parsed && parsed.sessionId === sessionId) {
          this.cache.set(sessionId, parsed);
          return parsed;
        }
      } catch {
        // Corrupted state file falls back to clean state.
      }
    }

    const initial = createInitialState(sessionId, baseMode);
    this.save(initial);
    return initial;
  }

  save(state: HarnessState): void {
    state.updatedAt = new Date().toISOString();
    this.cache.set(state.sessionId, state);
    fs.mkdirSync(this.dir, { recursive: true });
    const fp = this.filePath(state.sessionId);
    const tmp = `${fp}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, fp);
  }

}

export function appendUnique(target: string[], items: string[], limit = 40): string[] {
  const seen = new Set(target);
  for (const raw of items) {
    const item = raw.trim();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    target.push(item);
  }
  if (target.length > limit) {
    return target.slice(target.length - limit);
  }
  return target;
}

export function returnToThink(state: HarnessState, note?: string): void {
  if (note) state.knownFacts = appendUnique(state.knownFacts, [note]);
  state.phase = "THINK";
  state.currentContract = null;
  state.usage = createEmptyUsage();
  state.activeToolCallIds = [];
  state.escalationReported = false;
  state.escalationReason = null;
}
