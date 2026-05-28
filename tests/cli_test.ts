import { assertEquals, assertStringIncludes } from "./asserts.ts";
import { main } from "../src/cli.ts";

Deno.test("CLI check validates a program file", async () => {
  const dir = await Deno.makeTempDir();
  const file = `${dir}/program.agent`;
  await Deno.writeTextFile(
    file,
    `
program check_me
input repo_path: path
capability read_file {
  root: input.repo_path
}
step files = list_files(input.repo_path)
output files
`,
  );

  const writes: string[] = [];
  const code = await main(["check", file], {
    stdout: (text) => writes.push(text),
    stderr: (text) => writes.push(text),
  });

  assertEquals(code, 0);
  assertStringIncludes(writes.join(""), "check_me is valid");
});

Deno.test("CLI inspect prints required capabilities", async () => {
  const dir = await Deno.makeTempDir();
  const file = `${dir}/program.agent`;
  await Deno.writeTextFile(
    file,
    `
program inspect_me
capability llm {
  model: "mock"
}
step summary = llm {
  prompt: "Hi"
  output: markdown
}
output summary
`,
  );

  const writes: string[] = [];
  const code = await main(["inspect", file], {
    stdout: (text) => writes.push(text),
    stderr: (text) => writes.push(text),
  });

  assertEquals(code, 0);
  assertStringIncludes(writes.join(""), "capability llm");
});

Deno.test("CLI run uses OpenAI provider when llm capability requests it", async () => {
  const dir = await Deno.makeTempDir();
  const file = `${dir}/program.agent`;
  await Deno.writeTextFile(
    file,
    `
program openai_run
capability llm {
  provider: "openai"
  model: "gpt-5-mini"
}
step summary = llm {
  prompt: "Write a tiny brief"
  input: "release data"
  output: markdown
}
output summary
`,
  );

  const writes: string[] = [];
  const code = await main(["run", file, "--input", "{}"], {
    stdout: (text) => writes.push(text),
    stderr: (text) => writes.push(text),
    env: (name) => name === "OPENAI_API_KEY" ? "test-key" : undefined,
    fetch: async (_input, _init) =>
      new Response(
        JSON.stringify({
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: "# Real brief" }],
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });

  assertEquals(code, 0);
  assertStringIncludes(writes.join(""), "# Real brief");
});

Deno.test("CLI run picks up OPENAI_API_KEY from dotenv when process env is absent", async () => {
  const dir = await Deno.makeTempDir();
  const file = `${dir}/program.agent`;
  await Deno.writeTextFile(
    file,
    `
program dotenv_run
capability llm {
  provider: "openai"
  model: "gpt-5-mini"
}
step summary = llm {
  prompt: "Write a tiny brief"
  output: markdown
}
output summary
`,
  );

  const writes: string[] = [];
  const code = await main(["run", file, "--input", "{}"], {
    stdout: (text) => writes.push(text),
    stderr: (text) => writes.push(text),
    env: () => undefined,
    dotenv: { OPENAI_API_KEY: "from-dotenv" },
    fetch: async (_input, init) => {
      const initHeaders = (init as RequestInit | undefined)?.headers;
      const headers = new Headers(initHeaders);
      if (headers.get("Authorization") !== "Bearer from-dotenv") {
        return new Response("wrong key", { status: 401 });
      }
      return new Response(
        JSON.stringify({
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: "# Dotenv brief" }],
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  assertEquals(code, 0);
  assertStringIncludes(writes.join(""), "# Dotenv brief");
});

Deno.test("CLI run prints string output without JSON escaping", async () => {
  const dir = await Deno.makeTempDir();
  const file = `${dir}/program.agent`;
  await Deno.writeTextFile(
    file,
    `
program raw_string_output
capability llm {
  model: "mock"
}
step summary = llm {
  prompt: "Hi"
  output: markdown
}
output summary
`,
  );

  const writes: string[] = [];
  const code = await main(["run", file, "--input", "{}"], {
    stdout: (text) => writes.push(text),
    stderr: (text) => writes.push(text),
  });

  assertEquals(code, 0);
  assertStringIncludes(writes.join(""), "[llm:mock:markdown]\nHi");
});
