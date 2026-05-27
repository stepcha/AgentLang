# AgentLang OpenAI Workflow Status

## Reader And Action

This note is for a future engineer or agent opening the project cold. After reading it, they should
be able to run the real OpenAI-backed ops workflow, understand the safety model, and choose the next
implementation step without relying on prior chat context.

## Current Shape

AgentLang is a small workflow DSL, not a general programming language. A program declares:

- inputs
- capabilities
- approval gates
- steps
- one output

The core value is reviewable automation. Before a workflow runs, `inspect` shows what it can touch.
The runtime then enforces those declared powers.

## What Works Now

The prototype can run read-only workflows that combine public HTTP data with an LLM summary.

The main real-world example is the daily ops brief. It fetches:

- OpenAI status summary
- Deno latest GitHub release
- TypeScript latest npm package metadata

Then it calls OpenAI through the Responses API and prints a markdown report.

OpenAI credentials stay outside AgentLang files. The CLI reads `OPENAI_API_KEY` from the
environment only when the workflow declares `provider: "openai"`.

## Run Commands

Use the npm Deno wrapper if Deno is not installed globally:

```sh
npm exec --yes deno -- run --allow-read --allow-write --allow-net --allow-run src/cli.ts check examples/daily_ops_brief.agent
npm exec --yes deno -- run --allow-read --allow-write --allow-net --allow-run src/cli.ts inspect examples/daily_ops_brief.agent
```

Run the real OpenAI-backed workflow:

```sh
export OPENAI_API_KEY="..."
npm exec --yes deno -- run --allow-read --allow-write --allow-net --allow-run --allow-env=OPENAI_API_KEY src/cli.ts run examples/daily_ops_brief.agent --input '{}'
```

Run the full verification suite:

```sh
npm exec --yes deno -- check src/cli.ts src/mod.ts tests/*.ts
npm exec --yes deno -- task test
```

Last verified state in this session:

```text
deno check: pass
deno task test: 18 passed, 0 failed
```

## Important Behavior

Mock LLM behavior remains the default. If a workflow omits `provider` or uses `provider: "mock"`,
the runtime returns deterministic debug text and does not call OpenAI.

OpenAI LLM behavior is opt-in:

```text
capability llm {
  provider: "openai"
  model: "gpt-5-mini"
}
```

CLI output now prints string results as raw text. This matters because markdown reports should render
as markdown, not as JSON strings with escaped newlines.

## Useful Next Steps

Good next product work:

- Add an installable `agentlang` command so users do not need the long Deno invocation.
- Add a first-class `--model` or config override if model selection should be runtime-controlled.
- Add response shaping or extraction so large upstream payloads can be reduced before the LLM call.
- Add small docs for writing AgentLang programs.
- Add support for simple string interpolation when workflows need dynamic URLs.

Good next safety work:

- Add explicit approval gates for paid LLM calls, or at least a cost-warning inspect field.
- Add network response status handling for failed HTTP calls.
- Add structured audit records for OpenAI model, provider, and token usage when the API returns it.

## Constraints To Preserve

- Do not put API keys in `.agent` files.
- Keep `mock` behavior available for tests.
- Keep capability inspection as the review surface.
- Avoid broad language features until the safety story is clear.
