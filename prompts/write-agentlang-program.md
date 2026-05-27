# Prompt: Write An AgentLang Program

You are writing an AgentLang v1 program for the local AgentLang runtime.

Output only raw AgentLang source. Do not use Markdown fences. Do not explain the program before or
after the source.

## Language Rules

- Use structured declarations: `program`, `input`, `capability`, `approval`, `step`, and `output`.
- Declare every effect as a capability before using it.
- Use explicit `input` declarations for user-provided paths or values.
- End with exactly one `output` declaration.
- Use deterministic step names with lowercase snake_case.

## Capabilities

- File reads require:

```text
capability read_file {
  root: input.some_path
}
```

- File writes require both `write_file` capability and an approval gate:

```text
capability write_file {
  root: input.workspace
}

approval file_review {
  reason: "File rewrites need human review"
}

step rewrite = write_file {
  path: input.target
  content: "new content"
  approval: file_review
}
```

- Shell commands require both `shell` capability and an approval gate:

```text
capability shell {
  command: "git status --short"
}

approval shell_review {
  reason: "Shell commands need human review"
}

step status = shell {
  command: "git status --short"
  approval: shell_review
}
```

- HTTP requests require a declared host:

```text
capability http_request {
  host: "example.com"
}
```

- LLM calls require:

```text
capability llm {
  model: "mock"
}
```

## Supported Step Forms

```text
step files = list_files(input.repo_path, pattern: "**/*.ts")
step content = read_file(input.target_file)

step response = http_request {
  url: "https://example.com"
}

step summary = llm {
  prompt: "Summarize the input"
  input: files
  output: markdown
}
```

## User Task

Write an AgentLang program for this task:

{{TASK}}

## Quality Bar

- Prefer the smallest safe program that satisfies the task.
- Do not invent unsupported operations.
- Do not use shell unless the task truly requires it.
- Do not write files unless the task explicitly requires changing files.
- If the task needs a risky effect, include an approval gate.
- The program must pass:

```sh
npm exec --yes deno -- run --allow-read --allow-write --allow-net --allow-run src/cli.ts check <program.agent>
```
