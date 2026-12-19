import { recordToolExecution } from "./accounting.ts";
import {
  buildSystemInstruction,
  buildTrailingStatusSuffix,
  countUserMessages,
  filterDiscardedMessages,
  formatExternalMemorySummary,
} from "./context.ts";
import { contractViolatesMode } from "./contract.ts";
import { filterToolMapInPlace, validateToolExecution } from "./gating.ts";
import { createMetaTools } from "./meta-tools.ts";
import { createEmptyUsage, HarnessStateStore } from "./state.ts";
import {
  ALL_META_TOOLS,
  type BaseMode,
  type GatingStrategy,
  type HarnessToggle,
} from "./types.ts";

function parseEnvToggle(): HarnessToggle {
  const raw = (process.env.OPENCODE_DEEPSEEK_HARNESS ?? "auto").trim().toLowerCase();
  if (raw === "0" || raw === "off" || raw === "false") return "off";
  if (raw === "1" || raw === "on" || raw === "true") return "on";
  return "auto";
}

function parseGatingStrategy(): GatingStrategy {
  const raw = (process.env.OPENCODE_DEEPSEEK_GATING ?? "cache").trim().toLowerCase();
  return raw === "strict" ? "strict" : "cache";
}

function resolveBaseMode(agent: unknown): BaseMode | null {
  const name =
    typeof agent === "string"
      ? agent.trim().toLowerCase()
      : typeof (agent as any)?.id === "string"
        ? String((agent as any).id).trim().toLowerCase()
        : typeof (agent as any)?.name === "string"
          ? String((agent as any).name).trim().toLowerCase()
          : "";

  if (name === "plan" || name.endsWith("/plan")) return "plan";
  if (name === "build" || name.endsWith("/build")) return "build";
  return null;
}

function isDeepSeekModel(model: any): boolean {
  const provider = String(model?.providerID ?? model?.provider ?? "").toLowerCase();
  const id = String(model?.id ?? model?.modelID ?? "").toLowerCase();
  return provider.includes("deepseek") || id.includes("deepseek");
}

function pushSystemBlock(system: any[], text: string): void {
  if (!Array.isArray(system)) return;
  const sample = system[0];
  if (typeof sample === "string") {
    system.push(text);
    return;
  }
  if (sample && typeof sample === "object" && "text" in sample) {
    system.push({ ...sample, text });
    return;
  }
  system.push({ text });
}

export default {
  id: "deepseek-harness",
  async setup(context: any) {
    const store = new HarnessStateStore();
    let toggle: HarnessToggle = parseEnvToggle();
    const gatingStrategy: GatingStrategy = parseGatingStrategy();
    const sessionActive = new Map<string, boolean>();
    const metaTools = createMetaTools(store);

    function shouldEnable(baseMode: BaseMode | null, model: any): boolean {
      if (!baseMode) return false;
      if (toggle === "off") return false;
      if (toggle === "on") return true;
      return isDeepSeekModel(model);
    }

    // 1. Register the 4 meta-tools natively in OpenCode v2.4.5
    if (context?.tool?.transform) {
      await context.tool.transform((draft: any) => {
        for (const mt of metaTools) {
          if (draft.get?.(mt.name)) {
            draft.remove?.(mt.name);
          }
          draft.add({
            name: mt.name,
            description: mt.description,
            options: { codemode: false },
            input: mt.input,
            output: mt.output,
            execute: mt.execute,
          });
        }
      });
      await context.tool.reload?.();
    }

    // 2. Register /deepseek-mode command for runtime toggle and status inspection
    if (context?.command?.transform) {
      await context.command.transform((draft: any) => {
        draft.add({
          name: "deepseek-mode",
          description: "Toggle or inspect DeepSeek Harness mode (on | off | auto | status)",
          execute: async (input: any) => {
            const arg = String(input?.arguments ?? input?.args ?? "")
              .trim()
              .toLowerCase();
            if (arg === "on" || arg === "off" || arg === "auto") {
              toggle = arg;
              return `deepseek-harness toggle set to "${toggle}".`;
            }
            const sid = input?.sessionID;
            if (sid) {
              const st = store.get(sid);
              return `deepseek-harness toggle="${toggle}", session=${sid}, mode=${st.baseMode}, phase=${st.phase}, steps=${st.usage.stepsUsed}/${st.currentContract?.budget.maxSteps ?? 0}`;
            }
            return `deepseek-harness toggle="${toggle}". Usage: /deepseek-mode [on|off|auto|status]`;
          },
        });
      });
      await context.command.reload?.();
    }

    // 3. Per-turn context hook: physical tool gating, status bar injection, DISCARD pruning
    if (context?.session?.hook) {
      await context.session.hook("context", async (ctx: any) => {
        const sessionId = String(ctx?.sessionID ?? "default");
        const baseMode = resolveBaseMode(ctx?.agent);
        const enabled = shouldEnable(baseMode, ctx?.model);
        sessionActive.set(sessionId, enabled);

        if (!enabled || !baseMode) {
          // Keep default mode completely clean: hide harness meta-tools.
          if (ctx?.tools && typeof ctx.tools === "object") {
            for (const name of ALL_META_TOOLS) {
              delete ctx.tools[name];
            }
          }
          return;
        }

        const state = store.get(sessionId, baseMode);
        const userCount = countUserMessages(ctx?.messages);

        // Handle plan <-> build mode transitions cleanly.
        if (state.baseMode !== baseMode) {
          state.baseMode = baseMode;
          if (
            state.phase === "ACT" &&
            state.currentContract &&
            contractViolatesMode(state.currentContract, baseMode)
          ) {
            state.phase = "THINK";
            state.currentContract = null;
            state.usage = createEmptyUsage();
            state.activeToolCallIds = [];
          }
        }

        // Reset per-turn iteration counter when a new human message arrives.
        if (userCount > state.lastUserMessageCount) {
          state.turnIterationCount = 0;
        }

        // Release ESCALATE into THINK once a new human message arrives after report_risk.
        if (
          state.phase === "ESCALATE" &&
          state.escalationReported &&
          userCount > state.lastUserMessageCount
        ) {
          state.phase = "THINK";
          state.currentContract = null;
          state.usage = createEmptyUsage();
          state.activeToolCallIds = [];
          state.escalationReported = false;
          state.escalationReason = null;
        }

        state.lastUserMessageCount = userCount;
        store.save(state);

        // Tool gating on ctx.tools (cache strategy keeps tools stable per baseMode to preserve KV cache)
        if (ctx?.tools && typeof ctx.tools === "object") {
          filterToolMapInPlace(ctx.tools, state, gatingStrategy);
        }

        // Inject static workflow instruction into system prompt (preserve KV cache prefix)
        if (Array.isArray(ctx?.system)) {
          pushSystemBlock(ctx.system, buildSystemInstruction());
        }

        // Prune discarded iteration messages only when DISCARD occurred; keep normal history strictly append-only
        if (Array.isArray(ctx?.messages) && state.discardedToolCallIds.length > 0) {
          ctx.messages = filterDiscardedMessages(ctx.messages, state.discardedToolCallIds);
        }
      });

      // Preserve external state across context compaction
      await context.session.hook("compaction", async (ctx: any) => {
        const sessionId = String(ctx?.sessionID ?? "default");
        if (!sessionActive.get(sessionId)) return;
        const state = store.get(sessionId);
        if (Array.isArray(ctx?.system)) {
          pushSystemBlock(ctx.system, formatExternalMemorySummary(state));
        }
      });
    }

    // 4. Hard parameter validation before tool execution (shell / execute / path boundaries)
    if (context?.tool?.hook) {
      await context.tool.hook("execute.before", async (ctx: any) => {
        const sessionId = String(ctx?.sessionID ?? "default");
        if (!sessionActive.get(sessionId)) return;

        const toolName = String(ctx?.tool ?? ctx?.info?.id ?? ctx?.info?.name ?? "");
        const state = store.get(sessionId);
        const verdict = validateToolExecution(toolName, ctx?.input, state);
        if (!verdict.allowed) {
          throw new Error(`[deepseek-harness] ${verdict.reason}`);
        }
      });

      // 5. Objective accounting after tool execution
      await context.tool.hook("execute.after", async (ctx: any) => {
        const sessionId = String(ctx?.sessionID ?? "default");
        if (!sessionActive.get(sessionId)) return;

        const toolName = String(ctx?.tool ?? ctx?.info?.id ?? ctx?.info?.name ?? "");
        const callId =
          typeof ctx?.callID === "string"
            ? ctx.callID
            : typeof ctx?.toolCallId === "string"
              ? ctx.toolCallId
              : undefined;
        const messageId =
          typeof ctx?.messageID === "string"
            ? ctx.messageID
            : typeof ctx?.messageId === "string"
              ? ctx.messageId
              : undefined;
        const succeeded = ctx?.status !== "error" && !ctx?.error;

        const state = store.get(sessionId);
        recordToolExecution(state, {
          toolName,
          callId,
          messageId,
          args: ctx?.input,
          succeeded,
        });
        store.save(state);

        // Append status bar persistently onto the tool result so message history stays strictly append-only.
        const suffix = buildTrailingStatusSuffix(state);
        if (ctx?.status === "completed" && ctx?.result !== undefined) {
          if (typeof ctx.result === "string") {
            ctx.result = `${ctx.result}${suffix}`;
          } else if (ctx.result && typeof ctx.result === "object") {
            if (typeof ctx.result.content === "string") {
              ctx.result = { ...ctx.result, content: `${ctx.result.content}${suffix}` };
            } else if (Array.isArray(ctx.result.content)) {
              ctx.result = {
                ...ctx.result,
                content: [...ctx.result.content, { type: "text", text: suffix.trimStart() }],
              };
            }
          }
        }
      });
    }
  },
};
