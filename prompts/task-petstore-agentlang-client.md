# Task Prompt: Petstore AgentLang Client

You are in the AgentLang prototype repository. Implement the first real API client test using
AgentLang.

## Goal

Read the Swagger Petstore OpenAPI/Swagger spec from:

https://petstore.swagger.io/v2/swagger.json

Then implement an AgentLang program that consumes representative read-only endpoints from that API.

Save the AgentLang program to:

```text
examples/petstore_read_client.agent
```

## Important Runtime Constraints

This repository contains a custom language/runtime called AgentLang. Do not write Python,
JavaScript, TypeScript, Go, or another conventional API client. The deliverable must be an `.agent`
program.

AgentLang v1 currently supports:

- `program`
- `input`
- `capability`
- `approval`
- `step`
- `output`
- `http_request { url: "https://..." }`
- `llm { prompt: "...", input: ..., output: markdown }`
- array expressions such as `input: [a, b, c]`

AgentLang v1 does **not** currently support:

- HTTP methods other than the runtime's default request behavior
- request bodies
- custom request headers
- string interpolation
- loops
- functions
- user-defined object literals

Because of those constraints, implement a safe read-only Petstore client using GET endpoints only.
Do not attempt to implement POST, PUT, DELETE, uploads, OAuth, or API-key header flows unless you
also change the runtime and tests. For this task, do **not** change the runtime.

## AgentLang Syntax Reference

Use this style:

```text
program petstore_read_client

capability http_request {
  host: "petstore.swagger.io"
}

capability llm {
  model: "mock"
}

step inventory = http_request {
  url: "https://petstore.swagger.io/v2/store/inventory"
}

step report = llm {
  prompt: "Summarize the Petstore API responses"
  input: [inventory]
  output: markdown
}

output report
```

## Required Behavior

Your AgentLang program must:

- Declare `program petstore_read_client`.
- Declare `capability http_request` for host `"petstore.swagger.io"`.
- Fetch the Swagger document itself:
  - `https://petstore.swagger.io/v2/swagger.json`
- Consume at least three representative read-only endpoints from the spec.
- Include at least one endpoint from the `pet` area and one from the `store` area.
- Avoid deprecated endpoints unless no better read-only option exists.
- Use an `llm` step to produce a final markdown report from all fetched responses.
- End with `output <final_report_step>`.

Good candidate endpoints from the spec:

```text
https://petstore.swagger.io/v2/store/inventory
https://petstore.swagger.io/v2/store/order/1
https://petstore.swagger.io/v2/pet/findByStatus?status=available
https://petstore.swagger.io/v2/user/user1
```

## Validation

After writing the file, run:

```sh
npm exec --yes deno -- run --allow-read --allow-write --allow-net --allow-run src/cli.ts check examples/petstore_read_client.agent
```

Then run:

```sh
npm exec --yes deno -- run --allow-read --allow-write --allow-net --allow-run src/cli.ts inspect examples/petstore_read_client.agent
```

Then run the program:

```sh
npm exec --yes deno -- run --allow-read --allow-write --allow-net --allow-run src/cli.ts run examples/petstore_read_client.agent --input '{}'
```

## Acceptance Criteria

- `examples/petstore_read_client.agent` exists.
- `check` exits with code 0.
- `inspect` shows only the expected `http_request` and `llm` capabilities.
- `run` exits with code 0 and prints a markdown-style report generated from the fetched responses.
- No runtime source files are changed.
- No non-AgentLang API client is created.

## Final Response

When complete, respond with:

- The path of the created AgentLang program.
- The exact commands you ran.
- Whether `check`, `inspect`, and `run` passed.
- A short note about any Petstore endpoints that failed at runtime, if any.
