import { assertEquals, assertStringIncludes } from "./asserts.ts";
import { parseProgram } from "../src/parser.ts";
import { verifyProgram } from "../src/verifier.ts";

Deno.test("verifyProgram accepts declared effects and returns required capabilities", () => {
  const program = parseProgram(`
program ok
input repo_path: path

capability read_file {
  root: input.repo_path
}

capability llm {
  model: "mock"
}

step files = list_files(input.repo_path)
step summary = llm {
  prompt: "Summarize"
  input: files
  output: markdown
}

output summary
`);

  const result = verifyProgram(program);

  assertEquals(result.ok, true);
  assertEquals(result.capabilities.map((capability) => capability.name), ["read_file", "llm"]);
});

Deno.test("verifyProgram rejects undeclared file and llm effects", () => {
  const program = parseProgram(`
program unsafe
input repo_path: path

step files = list_files(input.repo_path)
step summary = llm {
  prompt: "Summarize"
  input: files
  output: markdown
}

output summary
`);

  const result = verifyProgram(program);

  assertEquals(result.ok, false);
  assertStringIncludes(
    result.errors.join("\n"),
    "Step files uses list_files but capability read_file is not declared",
  );
  assertStringIncludes(
    result.errors.join("\n"),
    "Step summary uses llm but capability llm is not declared",
  );
});

Deno.test("verifyProgram requires shell steps to name an approval gate", () => {
  const program = parseProgram(`
program unsafe_shell

capability shell {
  command: "git status"
}

step status = shell {
  command: "git status"
}

output status
`);

  const result = verifyProgram(program);

  assertEquals(result.ok, false);
  assertStringIncludes(
    result.errors.join("\n"),
    "Step status uses shell without an approval field",
  );
});

Deno.test("verifyProgram requires write_file steps to name an approval gate", () => {
  const program = parseProgram(`
program unsafe_write
input repo_path: path
input target_path: path

capability write_file {
  root: input.repo_path
}

step rewrite = write_file {
  path: input.target_path
  content: "updated"
}

output rewrite
`);

  const result = verifyProgram(program);

  assertEquals(result.ok, false);
  assertStringIncludes(
    result.errors.join("\n"),
    "Step rewrite uses write_file without an approval field",
  );
});

Deno.test("verifyProgram rejects references to unknown step values", () => {
  const program = parseProgram(`
program bad_ref

capability llm {
  model: "mock"
}

step summary = llm {
  prompt: "Summarize"
  input: missing_value
  output: markdown
}

output summary
`);

  const result = verifyProgram(program);

  assertEquals(result.ok, false);
  assertStringIncludes(
    result.errors.join("\n"),
    "Step summary references unknown value missing_value",
  );
});
