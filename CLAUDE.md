# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

AgentLang is a prototype agent-native workflow DSL (not a general-purpose language). A `.agent` program declares `input`, `capability`, `approval`, `step`, and one `output`. The point is reviewable automation: the verifier rejects undeclared effects before anything runs. Keep the language minimal — defer broad language features until the safety story is solid (see `docs/agentlang-openai-status.md`).

## Commands

Targets Deno. If Deno isn't installed globally, prefix any command with `npm exec --yes deno --`.

```sh
deno task test            # full suite (deno test with all --allow flags)
deno task check           # type-check src/cli.ts src/mod.ts tests/*.ts
deno task fmt             # format (lineWidth 100, 2-space, semicolons, double quotes)

# run a single test file / filter by name
deno test --allow-read --allow-write --allow-net --allow-run tests/parser_test.ts
deno test --allow-read --allow-write --allow-net --allow-run --filter "blocks file reads"
```

CLI (the `--allow-*` flags are the host-level safety layer; the verifier is the real policy boundary):

```sh
deno run --allow-read --allow-write --allow-net --allow-run src/cli.ts check  examples/repo_summary.agent
deno run --allow-read --allow-write --allow-net --allow-run src/cli.ts inspect examples/repo_summary.agent
deno run --allow-read --allow-write --allow-net --allow-run src/cli.ts run examples/repo_summary.agent --input '{"repo_path":"."}'
```

OpenAI-backed runs need `--allow-env=OPENAI_API_KEY` and a key in env or `.env` (loaded via `src/dotenv.ts`).

## Architecture

Pipeline: **source → `parseProgram` → `verifyProgram` → `runProgram`**. Public API is re-exported from `src/mod.ts`; `src/types.ts` holds all shared types and `AgentLangError`.

- **`parser.ts`** — line-oriented regex parser (no real lexer/AST-grammar). Produces a `Program`. Steps come in two operation shapes that the rest of the codebase keys off of:
  - `call`: `step x = read_file(args, named: val)` → `Operation { kind: "call" }`
  - `block`: `step x = llm { field: val }` → `Operation { kind: "block" }`
  - `write_file` is special: accepted in **both** forms (see `runtime.writeFile`).
- **`verifier.ts`** — the policy boundary. `KNOWN_CAPABILITIES` is the allowed capability set; `BUILTIN_CAPABILITY` maps each operation to the capability it requires. Deny-by-default: an undeclared capability, unknown ref, or missing approval is an error. `write_file` and `shell` additionally require a named `approval` field. **The runtime calls `verifyProgram` again before executing** — never rely on the CLI having verified first.
- **`runtime.ts`** — executes verified steps in order, threading results through `context.values` (referenced by step name; `input.*` for inputs). Enforces capabilities at execution time: read/write paths are canonicalized with `Deno.realPath` and checked against declared `root`s (`assertReadAllowed`/`assertWriteAllowed` block symlink escapes); HTTP is restricted to declared hosts; shell to declared commands; approvals checked against the runtime `approvals` set. Writes `state.json` + append-only `audit.jsonl` under `<runtimeDir>/runs/<runId>/`.
- **`openai.ts`** — LLM provider calling the OpenAI **Responses API** (`/v1/responses`), injected into the runtime via `RunOptions.llmProvider`. The runtime itself has no OpenAI dependency.
- **`cli.ts`** — `check` / `inspect` / `run`. Chooses the provider from the `llm` capability's `provider` field: absent or `"mock"` → no provider (runtime returns deterministic mock text); `"openai"` → wires `createOpenAiLlmProvider` and requires `OPENAI_API_KEY`.

## Conventions

- **No external dependencies.** Only `node:path` is imported. The std library is deliberately not used — test assertions are hand-rolled in `tests/asserts.ts` (`assert`, `assertEquals`, `assertStringIncludes`, `assertRejects`, …). Add to that file rather than importing `@std/assert`.
- **LLM `mock` mode must keep working** — it's how tests run without network/keys. Don't make OpenAI the default.
- **Never put API keys in `.agent` files.** Secrets come from env / `.env` only.
- Tests use `Deno.makeTempDir()` for filesystem isolation and pass `runId` explicitly for deterministic run directories.
- Effects are injectable for testing: `RunOptions` takes `fetch` and `llmProvider`; `CliIo` takes `env`, `fetch`, `dotenv`.
