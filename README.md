# opencode-deepseek-harness

An OpenCode plugin that wraps DeepSeek model runs in a contract-driven
`THINK` → `ACT` → `ESCALATE` workflow. Each iteration is locked to a declared
goal, tool scope, step budget, and exit criteria. Tools outside the contract
are hidden from the model, and usage is accounted objectively after every tool
call.

- Registers four native meta-tools: `commit_contract`, `complete_iteration`,
  `discard_iteration`, and `report_risk`.
- Applies the contract's tool scope to each turn, with a KV-cache-friendly
  `cache` mode or a stricter `strict` mode.
- Enforces plan-mode read-only boundaries for shell commands and file paths.
- Appends a compact status bar to completed tool results so message history
  stays append-only.
- Prunes discarded iteration messages only when `discard_iteration` is used.
- Preserves harness state across context compaction.
- Adds a `/deepseek-mode` command for runtime toggle and status inspection.

## Requirements

- OpenCode v2 (tested against v2.4.5 hook APIs).
- Node.js with native TypeScript strip-and-run support (Node 22.6+; developed
  on Node 26). The plugin has no npm dependencies.

## Install

### From GitHub

```sh
opencode plugin add github:creeper5820/opencode-deepseek-harness
```

Pin a commit or tag for stability:

```sh
opencode plugin add github:creeper5820/opencode-deepseek-harness#<tag-or-commit>
```

### From a local path

```jsonc
{
  "plugins": [
    { "package": "/absolute/path/to/opencode-deepseek-harness" }
  ]
}
```

## Configuration

| Environment variable | Values | Default | Description |
| --- | --- | --- | --- |
| `OPENCODE_DEEPSEEK_HARNESS` | `auto` \| `on` \| `off` | `auto` | When the harness is active. `auto` enables it only for DeepSeek models. |
| `OPENCODE_DEEPSEEK_GATING` | `cache` \| `strict` | `cache` | Tool visibility strategy during an iteration. |

Runtime toggle and status command:

```
/deepseek-mode [on|off|auto|status]
```

## Workflow

1. `THINK` — the model drafts an iteration contract and calls
   `commit_contract`.
2. `ACT` — the contract is clamped to mode limits and tool scope; only
   contracted tools are exposed. Meta-tools close the iteration:
   - `complete_iteration` records verified facts and returns to `THINK`.
   - `discard_iteration` drops noisy steps from the active context while
     keeping confirmed facts and ruled-out items.
   - `report_risk` escalates when the iteration exceeds budget or failure
     limits.
3. `ESCALATE` — the model reports confirmed findings, deviation, and requested
   budget; a new human message returns to `THINK`.

Plan mode forbids write tools and shell commands that mutate state. Build mode
allows contracted writes within declared paths.

## Repository layout

```
index.ts       plugin entrypoint (hooks, meta-tools, /deepseek-mode command)
accounting.ts  objective step and failure accounting
context.ts     system instruction, status bar, compaction summary, pruning
contract.ts    contract validation and mode clamping
gating.ts      per-turn tool gating and shell/path validation
meta-tools.ts  definitions for the four meta-tools
state.ts       per-session persistent state store
types.ts       shared types, limits, and allowlists
tests/         node:test suite
```

State is persisted under `~/.local/share/opencode/deepseek-harness/`.

## Development

```sh
npm test
```

The repo has no build step: OpenCode loads the TypeScript entrypoint directly.

## License

MIT
