import { assertEquals } from "./asserts.ts";
import { parseProgram } from "../src/parser.ts";

Deno.test("parseProgram reads structured blocks into an AST", () => {
  const program = parseProgram(`
program repo_summary

input repo_path: path

capability read_file {
  root: input.repo_path
}

capability llm {
  model: "mock"
}

approval shell_review {
  reason: "Shell commands need human review"
}

step files = list_files(input.repo_path, pattern: "**/*.ts")
step summary = llm {
  prompt: "Summarize the files"
  input: files
  output: markdown
}

output summary
`);

  assertEquals(program.name, "repo_summary");
  assertEquals(program.inputs, [{ name: "repo_path", type: "path" }]);
  assertEquals(program.capabilities.map((capability) => capability.name), ["read_file", "llm"]);
  assertEquals(program.approvals[0].name, "shell_review");
  assertEquals(program.steps.map((step) => step.name), ["files", "summary"]);
  assertEquals(program.steps[0].operation.kind, "call");
  assertEquals(program.steps[1].operation.kind, "block");
  assertEquals(program.output, { kind: "ref", path: ["summary"] });
});

Deno.test("parseProgram reports line numbers for malformed declarations", () => {
  try {
    parseProgram(`
program bad
input repo_path path
`);
  } catch (error) {
    assertEquals(
      error instanceof Error ? error.message : String(error),
      "Line 3: Invalid input declaration",
    );
    return;
  }

  throw new Error("Expected parseProgram to throw");
});
