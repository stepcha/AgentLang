# AgentLang

AgentLang is a small prototype of an agent-native workflow language. It is not a general-purpose
programming language. Programs declare inputs, capabilities, steps, approval gates, and outputs. The
verifier rejects undeclared effects before the runtime executes anything.

## Run

This repo targets Deno. If Deno is not installed globally, use the npm wrapper:

```sh
npm exec --yes deno -- task test
npm exec --yes deno -- run --allow-read --allow-write --allow-net --allow-run src/cli.ts check examples/repo_summary.agent
```

With Deno installed:

```sh
deno task test
deno run --allow-read --allow-write --allow-net --allow-run src/cli.ts inspect examples/repo_summary.agent
deno run --allow-read --allow-write --allow-net --allow-run src/cli.ts run examples/repo_summary.agent --input '{"repo_path":"."}'
```

OpenAI-backed LLM steps require an API key in the environment and Deno env access:

```sh
export OPENAI_API_KEY="..."
npm exec --yes deno -- run --allow-read --allow-write --allow-net --allow-run --allow-env=OPENAI_API_KEY src/cli.ts run examples/daily_ops_brief.agent --input '{}'
```

## CLI

```text
agentlang check <file>
agentlang inspect <file>
agentlang run <file> --input '<json>' [--approve name[,name]] [--runtime-dir .agentlang]
```

`check` parses and verifies a program. `inspect` prints the required capabilities and approval
gates. `run` verifies first, then executes through capability wrappers and writes run state plus
`audit.jsonl` under `.agentlang/runs/<run_id>/`.

For the current OpenAI-backed workflow status, run commands, and next-step notes, see
[`docs/agentlang-openai-status.md`](docs/agentlang-openai-status.md).

## Security Model

- Deny by default: file, network, shell, write, and LLM effects require declared capabilities.
- File reads and writes are scoped to declared roots.
- File writes and shell commands require named approvals.
- HTTP requests are restricted to declared hosts.
- LLM calls are explicit workflow steps. `provider: "openai"` uses `OPENAI_API_KEY`; otherwise the
  runtime returns deterministic mock output unless a provider is injected through the runtime API.
- The runtime canonicalizes file paths and blocks symlink escapes for writes.

The Deno permission flags are a host-level safety layer. The AgentLang verifier and runtime wrappers
are the primary policy boundary for v1.

## Example

```text
program repo_summary

input repo_path: path

capability read_file {
  root: input.repo_path
}

capability llm {
  model: "mock"
}

step files = list_files(input.repo_path, pattern: "**/*.ts")
step summary = llm {
  prompt: "Summarize the TypeScript files"
  input: files
  output: markdown
}

output summary
```
