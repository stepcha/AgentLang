import { assert, assertEquals, assertRejects, assertStringIncludes } from "./asserts.ts";
import { createOpenAiLlmProvider } from "../src/openai.ts";
import { parseProgram } from "../src/parser.ts";
import { runProgram } from "../src/runtime.ts";

Deno.test("runProgram executes a verified local workflow and writes audit logs", async () => {
  const root = await Deno.makeTempDir();
  const runtimeDir = await Deno.makeTempDir();
  await Deno.writeTextFile(`${root}/a.ts`, "export const a = 1;");
  await Deno.writeTextFile(`${root}/b.txt`, "ignore");

  const program = parseProgram(`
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
  prompt: "Summarize TypeScript files"
  input: files
  output: markdown
}

output summary
`);

  const result = await runProgram(program, {
    inputs: { repo_path: root },
    runtimeDir,
    runId: "test-run",
  });

  assertStringIncludes(String(result.output), "Summarize TypeScript files");
  assertStringIncludes(String(result.output), "a.ts");
  const audit = await Deno.readTextFile(`${runtimeDir}/runs/test-run/audit.jsonl`);
  assertStringIncludes(audit, '"event":"step.completed"');
  assertStringIncludes(audit, '"step":"summary"');
});

Deno.test("runProgram blocks file reads outside declared roots", async () => {
  const root = await Deno.makeTempDir();
  const outside = await Deno.makeTempDir();
  const runtimeDir = await Deno.makeTempDir();
  await Deno.writeTextFile(`${outside}/secret.txt`, "secret");

  const program = parseProgram(`
program blocked_read
input repo_path: path
input secret_path: path

capability read_file {
  root: input.repo_path
}

step secret = read_file(input.secret_path)
output secret
`);

  await assertRejects(
    () =>
      runProgram(program, {
        inputs: { repo_path: root, secret_path: `${outside}/secret.txt` },
        runtimeDir,
        runId: "blocked-run",
      }),
    "outside declared read roots",
  );
});

Deno.test("runProgram requires explicit approval before shell execution", async () => {
  const runtimeDir = await Deno.makeTempDir();
  const program = parseProgram(`
program shell_gate

capability shell {
  command: "echo approved"
}

approval shell_review {
  reason: "Shell commands need human review"
}

step status = shell {
  command: "echo approved"
  approval: shell_review
}

output status
`);

  await assertRejects(
    () => runProgram(program, { inputs: {}, runtimeDir, runId: "shell-run" }),
    "requires approval shell_review",
  );

  const approved = await runProgram(program, {
    inputs: {},
    runtimeDir,
    runId: "shell-run-approved",
    approvals: new Set(["shell_review"]),
  });

  assertEquals(approved.output, "approved\n");
});

Deno.test("runProgram writes files only with explicit approval", async () => {
  const root = await Deno.makeTempDir();
  const runtimeDir = await Deno.makeTempDir();
  const target = `${root}/note.txt`;

  const program = parseProgram(`
program approved_write
input repo_path: path
input target_path: path

capability write_file {
  root: input.repo_path
}

approval file_review {
  reason: "File rewrites need review"
}

step rewrite = write_file {
  path: input.target_path
  content: "updated"
  approval: file_review
}

output rewrite
`);

  await assertRejects(
    () =>
      runProgram(program, {
        inputs: { repo_path: root, target_path: target },
        runtimeDir,
        runId: "write-denied",
      }),
    "requires approval file_review",
  );

  const approved = await runProgram(program, {
    inputs: { repo_path: root, target_path: target },
    runtimeDir,
    runId: "write-approved",
    approvals: new Set(["file_review"]),
  });

  assertEquals(approved.output, await Deno.realPath(target));
  assertEquals(await Deno.readTextFile(target), "updated");
});

Deno.test("runProgram blocks writes that escape roots through symlinks", async () => {
  const root = await Deno.makeTempDir();
  const outside = await Deno.makeTempDir();
  const runtimeDir = await Deno.makeTempDir();
  await Deno.symlink(outside, `${root}/link`, { type: "dir" });

  const program = parseProgram(`
program symlink_write
input repo_path: path
input target_path: path

capability write_file {
  root: input.repo_path
}

approval file_review {
  reason: "File rewrites need review"
}

step rewrite = write_file {
  path: input.target_path
  content: "secret"
  approval: file_review
}

output rewrite
`);

  await assertRejects(
    () =>
      runProgram(program, {
        inputs: { repo_path: root, target_path: `${root}/link/secret.txt` },
        runtimeDir,
        runId: "symlink-write",
        approvals: new Set(["file_review"]),
      }),
    "outside declared write roots",
  );
});

Deno.test("runProgram blocks network requests to undeclared hosts", async () => {
  const runtimeDir = await Deno.makeTempDir();
  const program = parseProgram(`
program blocked_http

capability http_request {
  host: "example.com"
}

step response = http_request {
  url: "https://not-example.com/data"
}

output response
`);

  await assertRejects(
    () => runProgram(program, { inputs: {}, runtimeDir, runId: "http-run" }),
    "not covered by declared http_request hosts",
  );
});

Deno.test("createOpenAiLlmProvider calls the Responses API and extracts text output", async () => {
  const provider = createOpenAiLlmProvider({
    apiKey: "test-key",
    fetch: async (input, init) => {
      assertEquals(input, "https://api.openai.com/v1/responses");
      const requestInit = init as
        | { method?: string; headers?: HeadersInit; body?: BodyInit | null }
        | undefined;
      assertEquals(requestInit?.method, "POST");
      const headers = new Headers(requestInit?.headers);
      assertEquals(headers.get("authorization"), "Bearer test-key");
      assertEquals(headers.get("content-type"), "application/json");

      const body = JSON.parse(String(requestInit?.body));
      assertEquals(body.model, "gpt-5-mini");
      assertStringIncludes(body.instructions, "Summarize");
      assertStringIncludes(body.instructions, "markdown");
      assertStringIncludes(body.input, "alpha");

      return new Response(
        JSON.stringify({
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: "# Brief\nOpenAI output." }],
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  const output = await provider({
    prompt: "Summarize signals",
    input: { service: "alpha" },
    outputType: "markdown",
    model: "gpt-5-mini",
  });

  assertEquals(output, "# Brief\nOpenAI output.");
});
