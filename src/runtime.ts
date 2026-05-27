import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type { CapabilityDecl, Expr, Operation, Program, StepDecl } from "./types.ts";
import { AgentLangError } from "./types.ts";
import { exprName, verifyProgram } from "./verifier.ts";

export interface RunOptions {
  inputs: Record<string, unknown>;
  runtimeDir: string;
  runId?: string;
  approvals?: Set<string>;
  llmProvider?: (request: LlmRequest) => Promise<unknown>;
  fetch?: typeof fetch;
}

export interface LlmRequest {
  prompt: string;
  input: unknown;
  outputType?: string;
  model?: string;
}

export interface RunResult {
  runId: string;
  runDir: string;
  output: unknown;
}

interface RuntimeContext {
  program: Program;
  inputs: Record<string, unknown>;
  values: Record<string, unknown>;
  options: RunOptions;
  runDir: string;
}

export async function runProgram(program: Program, options: RunOptions): Promise<RunResult> {
  const verification = verifyProgram(program);
  if (!verification.ok) {
    throw new AgentLangError(`Program failed verification:\n${verification.errors.join("\n")}`);
  }

  const runId = options.runId ?? createRunId();
  const runDir = resolve(options.runtimeDir, "runs", runId);
  await Deno.mkdir(runDir, { recursive: true });
  const context: RuntimeContext = {
    program,
    inputs: options.inputs,
    values: {},
    options,
    runDir,
  };

  await writeJson(`${runDir}/state.json`, {
    program: program.name,
    status: "running",
    inputs: options.inputs,
  });
  await audit(context, "run.started", { program: program.name });

  try {
    for (const step of program.steps) {
      await executeStep(context, step);
    }
    const output = await evalExpr(context, program.output);
    await writeJson(`${runDir}/state.json`, {
      program: program.name,
      status: "completed",
      inputs: options.inputs,
      output,
    });
    await audit(context, "run.completed", {});
    return { runId, runDir, output };
  } catch (error) {
    await writeJson(`${runDir}/state.json`, {
      program: program.name,
      status: "failed",
      inputs: options.inputs,
      error: error instanceof Error ? error.message : String(error),
    });
    await audit(context, "run.failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

async function executeStep(context: RuntimeContext, step: StepDecl): Promise<void> {
  await audit(context, "step.started", { step: step.name, operation: step.operation.name });
  try {
    const value = await executeOperation(context, step.operation);
    context.values[step.name] = value;
    await audit(context, "step.completed", { step: step.name });
  } catch (error) {
    await audit(context, "step.failed", {
      step: step.name,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

async function executeOperation(context: RuntimeContext, operation: Operation): Promise<unknown> {
  if (operation.kind === "call") {
    if (operation.name === "list_files") return listFiles(context, operation);
    if (operation.name === "read_file") return readFile(context, operation);
    if (operation.name === "write_file") return writeFile(context, operation);
    throw new AgentLangError(`Unsupported call operation ${operation.name}`);
  }

  if (operation.name === "llm") return callLlm(context, operation);
  if (operation.name === "shell") return runShell(context, operation);
  if (operation.name === "http_request") return httpRequest(context, operation);
  if (operation.name === "write_file") return writeFile(context, operation);

  throw new AgentLangError(`Unsupported block operation ${operation.name}`);
}

async function listFiles(context: RuntimeContext, operation: Extract<Operation, { kind: "call" }>) {
  const rootValue = operation.args[0] ? await evalExpr(context, operation.args[0]) : undefined;
  if (typeof rootValue !== "string") {
    throw new AgentLangError("list_files requires a path argument");
  }
  const root = await assertReadAllowed(context, rootValue);
  const pattern = operation.namedArgs.pattern
    ? String(await evalExpr(context, operation.namedArgs.pattern))
    : undefined;
  const files: string[] = [];

  async function walk(directory: string): Promise<void> {
    for await (const entry of Deno.readDir(directory)) {
      const fullPath = resolve(directory, entry.name);
      if (entry.isDirectory) {
        await walk(fullPath);
      } else if (entry.isFile) {
        const relativePath = relative(root, fullPath).split(sep).join("/");
        if (!pattern || matchesPattern(relativePath, pattern)) {
          files.push(fullPath);
        }
      }
    }
  }

  await walk(root);
  files.sort();
  return files;
}

async function readFile(
  context: RuntimeContext,
  operation: Extract<Operation, { kind: "call" }>,
): Promise<string> {
  const value = operation.args[0] ? await evalExpr(context, operation.args[0]) : undefined;
  if (typeof value !== "string") throw new AgentLangError("read_file requires a path argument");
  const path = await assertReadAllowed(context, value);
  return Deno.readTextFile(path);
}

async function writeFile(context: RuntimeContext, operation: Operation): Promise<string> {
  const fields = operation.kind === "block" ? operation.fields : operation.namedArgs;
  const pathExpr = operation.kind === "call" ? operation.args[0] : fields.path;
  const contentExpr = operation.kind === "call" ? operation.args[1] : fields.content;
  if (!pathExpr || !contentExpr) throw new AgentLangError("write_file requires path and content");

  const pathValue = await evalExpr(context, pathExpr);
  const content = await evalExpr(context, contentExpr);
  if (typeof pathValue !== "string") throw new AgentLangError("write_file path must be a string");

  requireApproval(context, fields.approval ? exprName(fields.approval) : undefined);

  const path = await assertWriteAllowed(context, pathValue);
  await Deno.mkdir(dirname(path), { recursive: true });
  await Deno.writeTextFile(path, String(content));
  return path;
}

async function callLlm(
  context: RuntimeContext,
  operation: Extract<Operation, { kind: "block" }>,
): Promise<unknown> {
  const prompt = operation.fields.prompt ? await evalExpr(context, operation.fields.prompt) : "";
  if (typeof prompt !== "string") throw new AgentLangError("llm prompt must be a string");
  const input = operation.fields.input
    ? await evalExpr(context, operation.fields.input)
    : undefined;
  const outputType = operation.fields.output ? exprName(operation.fields.output) : undefined;
  const capability = firstCapability(context.program, "llm");
  const model = capability?.fields.model
    ? String(await evalStaticExpr(context, capability.fields.model))
    : undefined;
  const request = { prompt, input, outputType, model };

  if (context.options.llmProvider) {
    return context.options.llmProvider(request);
  }

  return `[llm:${model ?? "mock"}:${outputType ?? "json"}]\n${prompt}\n${
    JSON.stringify(input, null, 2)
  }`;
}

async function runShell(
  context: RuntimeContext,
  operation: Extract<Operation, { kind: "block" }>,
): Promise<string> {
  const approvalName = operation.fields.approval ? exprName(operation.fields.approval) : undefined;
  requireApproval(context, approvalName);

  const commandValue = operation.fields.command
    ? await evalExpr(context, operation.fields.command)
    : undefined;
  if (typeof commandValue !== "string") throw new AgentLangError("shell command must be a string");
  assertShellAllowed(context, commandValue);

  const command = new Deno.Command("sh", {
    args: ["-c", commandValue],
    stdout: "piped",
    stderr: "piped",
  });
  const output = await command.output();
  const stdout = new TextDecoder().decode(output.stdout);
  const stderr = new TextDecoder().decode(output.stderr);
  if (!output.success) {
    throw new AgentLangError(`Shell command failed with code ${output.code}: ${stderr}`);
  }
  return stdout;
}

async function httpRequest(
  context: RuntimeContext,
  operation: Extract<Operation, { kind: "block" }>,
): Promise<unknown> {
  const urlValue = operation.fields.url ? await evalExpr(context, operation.fields.url) : undefined;
  if (typeof urlValue !== "string") throw new AgentLangError("http_request url must be a string");
  assertHttpAllowed(context, urlValue);

  const response = await (context.options.fetch ?? fetch)(urlValue);
  const text = await response.text();
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return JSON.parse(text);
  }
  return text;
}

async function evalExpr(context: RuntimeContext, expr: Expr): Promise<unknown> {
  if (expr.kind === "string" || expr.kind === "number" || expr.kind === "boolean") {
    return expr.value;
  }
  if (expr.kind === "array") {
    const items: unknown[] = [];
    for (const item of expr.items) items.push(await evalExpr(context, item));
    return items;
  }

  const [root, ...rest] = expr.path;
  let value: unknown;
  if (root === "input") {
    value = context.inputs[rest.shift() ?? ""];
  } else if (Object.hasOwn(context.values, root)) {
    value = context.values[root];
  } else {
    throw new AgentLangError(`Unknown runtime value ${root}`);
  }

  for (const segment of rest) {
    if (value && typeof value === "object" && segment in value) {
      value = (value as Record<string, unknown>)[segment];
    } else {
      throw new AgentLangError(`Unknown runtime field ${expr.path.join(".")}`);
    }
  }

  return value;
}

async function evalStaticExpr(context: RuntimeContext, expr: Expr): Promise<unknown> {
  if (expr.kind === "ref" && expr.path[0] !== "input") return exprName(expr);
  return evalExpr(context, expr);
}

async function assertReadAllowed(context: RuntimeContext, requestedPath: string): Promise<string> {
  const target = await Deno.realPath(requestedPath);
  const roots = await capabilityRoots(context, "read_file");
  if (!roots.some((root) => isInside(root, target))) {
    throw new AgentLangError(`${requestedPath} is outside declared read roots`);
  }
  return target;
}

async function assertWriteAllowed(context: RuntimeContext, requestedPath: string): Promise<string> {
  const target = await canonicalizeWritablePath(requestedPath);
  const roots = await capabilityRoots(context, "write_file");
  if (!roots.some((root) => isInside(root, target))) {
    throw new AgentLangError(`${requestedPath} is outside declared write roots`);
  }
  return target;
}

async function capabilityRoots(context: RuntimeContext, name: string): Promise<string[]> {
  const roots: string[] = [];
  for (
    const capability of context.program.capabilities.filter((capability) =>
      capability.name === name
    )
  ) {
    const root = capability.fields.root
      ? await evalStaticExpr(context, capability.fields.root)
      : undefined;
    if (typeof root !== "string") continue;
    roots.push(await Deno.realPath(root));
  }
  return roots;
}

function isInside(root: string, target: string): boolean {
  const relation = relative(root, target);
  return relation === "" ||
    (!relation.startsWith(`..${sep}`) && relation !== ".." && !isAbsolute(relation));
}

async function canonicalizeWritablePath(requestedPath: string): Promise<string> {
  const target = resolve(requestedPath);
  const missingSegments: string[] = [];
  let probe = target;

  while (true) {
    try {
      const realParentOrTarget = await Deno.realPath(probe);
      return resolve(realParentOrTarget, ...missingSegments);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      const parent = dirname(probe);
      if (parent === probe) throw error;
      missingSegments.unshift(basename(probe));
      probe = parent;
    }
  }
}

function firstCapability(program: Program, name: string): CapabilityDecl | undefined {
  return program.capabilities.find((capability) => capability.name === name);
}

function requireApproval(context: RuntimeContext, approvalName: string | undefined): void {
  if (!approvalName) throw new AgentLangError("Operation requires an approval");
  if (!context.options.approvals?.has(approvalName)) {
    throw new AgentLangError(`Operation requires approval ${approvalName}`);
  }
}

function assertShellAllowed(context: RuntimeContext, command: string): void {
  const capabilities = context.program.capabilities.filter((capability) =>
    capability.name === "shell"
  );
  for (const capability of capabilities) {
    const allowed = capability.fields.command
      ? exprNameOrString(capability.fields.command)
      : undefined;
    if (!allowed || allowed === command) return;
  }
  throw new AgentLangError(
    `Shell command ${command} is not covered by declared shell capabilities`,
  );
}

function assertHttpAllowed(context: RuntimeContext, urlValue: string): void {
  const url = new URL(urlValue);
  const allowedHosts = context.program.capabilities
    .filter((capability) => capability.name === "http_request")
    .flatMap((capability) => capabilityHosts(capability));
  if (!allowedHosts.includes(url.hostname)) {
    throw new AgentLangError(`${url.hostname} is not covered by declared http_request hosts`);
  }
}

function capabilityHosts(capability: CapabilityDecl): string[] {
  const host = capability.fields.host ? exprNameOrString(capability.fields.host) : undefined;
  const hosts = capability.fields.hosts;
  if (hosts?.kind === "array") {
    return hosts.items.map(exprNameOrString).filter((value): value is string => Boolean(value));
  }
  return host ? [host] : [];
}

function exprNameOrString(expr: Expr): string | undefined {
  if (expr.kind === "string") return expr.value;
  return exprName(expr);
}

function matchesPattern(relativePath: string, pattern: string): boolean {
  if (pattern.startsWith("**/*")) {
    return relativePath.endsWith(pattern.slice(4));
  }
  if (pattern.startsWith("*")) {
    return !relativePath.includes("/") && relativePath.endsWith(pattern.slice(1));
  }
  return relativePath === pattern;
}

async function audit(
  context: RuntimeContext,
  event: string,
  data: Record<string, unknown>,
): Promise<void> {
  const record = {
    time: new Date().toISOString(),
    event,
    ...data,
  };
  await Deno.writeTextFile(`${context.runDir}/audit.jsonl`, `${JSON.stringify(record)}\n`, {
    append: true,
    create: true,
  });
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await Deno.writeTextFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

function createRunId(): string {
  return new Date().toISOString().replace(/[^0-9A-Za-z]/g, "");
}
