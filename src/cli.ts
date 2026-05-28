import { parseProgram } from "./parser.ts";
import { createOpenAiLlmProvider } from "./openai.ts";
import { runProgram } from "./runtime.ts";
import type { Program } from "./types.ts";
import { AgentLangError } from "./types.ts";
import { exprName, verifyProgram } from "./verifier.ts";
import { loadDotenv } from "./dotenv.ts";

export interface CliIo {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  env?: (name: string) => string | undefined;
  fetch?: typeof fetch;
  dotenv?: Record<string, string>;
}

export async function main(args: string[], io: CliIo = {}): Promise<number> {
  const stdout = io.stdout ?? ((text: string) => console.log(text));
  const stderr = io.stderr ?? ((text: string) => console.error(text));
  const [command, file] = args;

  if (!command || !file || command === "help" || command === "--help") {
    stdout(usage());
    return command ? 0 : 1;
  }

  try {
    const source = await Deno.readTextFile(file);
    const program = parseProgram(source);

    if (command === "check") {
      const verification = verifyProgram(program);
      if (!verification.ok) {
        stderr(verification.errors.join("\n"));
        return 1;
      }
      stdout(`${program.name} is valid\n`);
      return 0;
    }

    if (command === "inspect") {
      const verification = verifyProgram(program);
      stdout(formatInspection(program.name, verification));
      return verification.ok ? 0 : 1;
    }

    if (command === "run") {
      const flags = parseFlags(args.slice(2));
      const input = flags.input ? JSON.parse(flags.input) : {};
      const approvals = flags.approve
        ? new Set(flags.approve.split(",").map((approval) => approval.trim()).filter(Boolean))
        : undefined;
      const dotenv = io.dotenv ?? (io.env ? {} : await loadDotenv(flags["env-file"] ?? ".env"));
      const result = await runProgram(program, {
        inputs: input,
        runtimeDir: flags["runtime-dir"] ?? ".agentlang",
        approvals,
        llmProvider: createCliLlmProvider(program, { ...io, dotenv }),
      });
      stdout(formatOutput(result.output));
      return 0;
    }

    stderr(`Unknown command ${command}\n${usage()}`);
    return 1;
  } catch (error) {
    stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

function usage(): string {
  return [
    "Usage:",
    "  agentlang check <file>",
    "  agentlang inspect <file>",
    "  agentlang run <file> --input '<json>' [--approve name[,name]] [--runtime-dir .agentlang] [--env-file .env]",
    "",
  ].join("\n");
}

function formatOutput(output: unknown): string {
  if (typeof output === "string") return output.endsWith("\n") ? output : `${output}\n`;
  return `${JSON.stringify(output, null, 2)}\n`;
}

function formatInspection(
  programName: string,
  verification: ReturnType<typeof verifyProgram>,
): string {
  const lines = [`program ${programName}`];
  if (!verification.ok) {
    lines.push("verification errors:");
    lines.push(...verification.errors.map((error) => `- ${error}`));
  }

  if (verification.capabilities.length) {
    lines.push("capabilities:");
    for (const capability of verification.capabilities) {
      const fields = Object.entries(capability.fields)
        .map(([key, value]) => `${key}=${formatExpr(value)}`)
        .join(", ");
      lines.push(`- capability ${capability.name}${fields ? ` (${fields})` : ""}`);
    }
  }

  if (verification.approvals.length) {
    lines.push("approvals:");
    for (const approval of verification.approvals) {
      lines.push(`- approval ${approval.name}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

function createCliLlmProvider(
  program: Program,
  io: CliIo,
): Parameters<typeof runProgram>[1]["llmProvider"] {
  const capability = program.capabilities.find((item) => item.name === "llm");
  const provider = capability?.fields.provider ? exprName(capability.fields.provider) : undefined;
  if (!provider || provider === "mock") return undefined;
  if (provider !== "openai") throw new AgentLangError(`Unsupported llm provider ${provider}`);

  const apiKey = readEnv(io, "OPENAI_API_KEY");
  if (!apiKey) {
    throw new AgentLangError("OPENAI_API_KEY is required for llm provider openai");
  }

  return createOpenAiLlmProvider({
    apiKey,
    fetch: io.fetch ?? fetch,
  });
}

function readEnv(io: CliIo, name: string): string | undefined {
  if (io.env) return io.env(name) ?? io.dotenv?.[name];
  try {
    const fromProcess = Deno.env.get(name);
    if (fromProcess) return fromProcess;
  } catch (error) {
    if (!io.dotenv?.[name]) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new AgentLangError(
        `${name} is required for OpenAI LLM calls. Run with --allow-env=${name} or put it in .env. ${detail}`,
      );
    }
  }
  return io.dotenv?.[name];
}

function formatExpr(expr: Parameters<typeof exprName>[0]): string {
  if (expr.kind === "string") return JSON.stringify(expr.value);
  if (expr.kind === "number" || expr.kind === "boolean") return String(expr.value);
  if (expr.kind === "ref") return expr.path.join(".");
  return `[${expr.items.map(formatExpr).join(", ")}]`;
}

function parseFlags(args: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
      flags[key] = "true";
    } else {
      flags[key] = value;
      index++;
    }
  }
  return flags;
}

if (import.meta.main) {
  Deno.exit(await main(Deno.args));
}
