import type {
  ApprovalDecl,
  CapabilityDecl,
  Expr,
  InputDecl,
  Operation,
  Program,
  StepDecl,
  ValueType,
} from "./types.ts";
import { AgentLangError } from "./types.ts";

const IDENTIFIER = "[A-Za-z_][A-Za-z0-9_]*";
const VALUE_TYPES = new Set(["string", "path", "number", "boolean", "json", "markdown"]);

interface SourceLine {
  number: number;
  text: string;
}

export function parseProgram(source: string): Program {
  const lines = source.split(/\r?\n/).map((line, index) => ({
    number: index + 1,
    text: stripComment(line).trim(),
  }));

  let program: Program | undefined;
  const inputs: InputDecl[] = [];
  const capabilities: CapabilityDecl[] = [];
  const approvals: ApprovalDecl[] = [];
  const steps: StepDecl[] = [];
  let output: Expr | undefined;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.text) continue;

    const programMatch = line.text.match(new RegExp(`^program\\s+(${IDENTIFIER})$`));
    if (programMatch) {
      if (program) throw parseError(line, "Program is already declared");
      program = {
        name: programMatch[1],
        inputs,
        capabilities,
        approvals,
        steps,
        output: { kind: "ref", path: [] },
      };
      continue;
    }

    const inputMatch = line.text.match(
      new RegExp(`^input\\s+(${IDENTIFIER})\\s*:\\s*(${IDENTIFIER})$`),
    );
    if (line.text.startsWith("input ") && !inputMatch) {
      throw parseError(line, "Invalid input declaration");
    }
    if (inputMatch) {
      const type = inputMatch[2];
      if (!VALUE_TYPES.has(type)) throw parseError(line, `Unknown input type ${type}`);
      inputs.push({ name: inputMatch[1], type: type as ValueType });
      continue;
    }

    const capabilityMatch = line.text.match(new RegExp(`^capability\\s+(${IDENTIFIER})\\s*\\{$`));
    if (capabilityMatch) {
      const block = collectBlock(lines, index);
      capabilities.push({
        name: capabilityMatch[1],
        fields: parseFields(block.lines),
      });
      index = block.endIndex;
      continue;
    }

    const approvalMatch = line.text.match(new RegExp(`^approval\\s+(${IDENTIFIER})\\s*\\{$`));
    if (approvalMatch) {
      const block = collectBlock(lines, index);
      approvals.push({
        name: approvalMatch[1],
        fields: parseFields(block.lines),
      });
      index = block.endIndex;
      continue;
    }

    const blockStepMatch = line.text.match(
      new RegExp(`^step\\s+(${IDENTIFIER})\\s*=\\s*(${IDENTIFIER})\\s*\\{$`),
    );
    if (blockStepMatch) {
      const block = collectBlock(lines, index);
      steps.push({
        name: blockStepMatch[1],
        operation: {
          kind: "block",
          name: blockStepMatch[2],
          fields: parseFields(block.lines),
          line: line.number,
        },
      });
      index = block.endIndex;
      continue;
    }

    const callStepMatch = line.text.match(
      new RegExp(`^step\\s+(${IDENTIFIER})\\s*=\\s*(${IDENTIFIER})\\((.*)\\)$`),
    );
    if (callStepMatch) {
      const callArgs = parseCallArgs(callStepMatch[3], line);
      steps.push({
        name: callStepMatch[1],
        operation: {
          kind: "call",
          name: callStepMatch[2],
          args: callArgs.args,
          namedArgs: callArgs.namedArgs,
          line: line.number,
        },
      });
      continue;
    }

    if (line.text.startsWith("step ")) {
      throw parseError(line, "Invalid step declaration");
    }

    const outputMatch = line.text.match(/^output\s+(.+)$/);
    if (outputMatch) {
      output = parseExpr(outputMatch[1], line);
      continue;
    }

    throw parseError(line, `Unexpected declaration "${line.text}"`);
  }

  if (!program) throw new AgentLangError("Missing program declaration");
  if (!output) throw new AgentLangError("Missing output declaration");

  return { ...program, output };
}

function stripComment(line: string): string {
  let quoted = false;
  let quote = "";
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if ((char === `"` || char === "'") && line[index - 1] !== "\\") {
      if (!quoted) {
        quoted = true;
        quote = char;
      } else if (quote === char) {
        quoted = false;
      }
    }
    if (!quoted && char === "#") {
      return line.slice(0, index);
    }
  }
  return line;
}

function collectBlock(
  lines: SourceLine[],
  startIndex: number,
): { lines: SourceLine[]; endIndex: number } {
  const blockLines: SourceLine[] = [];
  for (let index = startIndex + 1; index < lines.length; index++) {
    const line = lines[index];
    if (!line.text) continue;
    if (line.text === "}") return { lines: blockLines, endIndex: index };
    blockLines.push(line);
  }

  throw parseError(lines[startIndex], "Unterminated block");
}

function parseFields(lines: SourceLine[]): Record<string, Expr> {
  const fields: Record<string, Expr> = {};
  for (const line of lines) {
    const splitAt = findTopLevelColon(line.text);
    if (splitAt === -1) throw parseError(line, "Invalid block field");
    const key = line.text.slice(0, splitAt).trim();
    const value = line.text.slice(splitAt + 1).trim();
    if (!key.match(new RegExp(`^${IDENTIFIER}$`)) || !value) {
      throw parseError(line, "Invalid block field");
    }
    fields[key] = parseExpr(value, line);
  }
  return fields;
}

function parseCallArgs(
  raw: string,
  line: SourceLine,
): { args: Expr[]; namedArgs: Record<string, Expr> } {
  const args: Expr[] = [];
  const namedArgs: Record<string, Expr> = {};

  for (const part of splitTopLevel(raw, ",")) {
    if (!part.trim()) continue;
    const splitAt = findTopLevelColon(part);
    if (splitAt === -1) {
      args.push(parseExpr(part.trim(), line));
      continue;
    }

    const key = part.slice(0, splitAt).trim();
    const value = part.slice(splitAt + 1).trim();
    if (!key.match(new RegExp(`^${IDENTIFIER}$`))) throw parseError(line, "Invalid named argument");
    namedArgs[key] = parseExpr(value, line);
  }

  return { args, namedArgs };
}

function parseExpr(rawValue: string, line: SourceLine): Expr {
  const value = rawValue.trim();
  if (!value) throw parseError(line, "Missing value");

  if (
    (value.startsWith(`"`) && value.endsWith(`"`)) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return { kind: "string", value: unquote(value) };
  }

  if (value === "true" || value === "false") {
    return { kind: "boolean", value: value === "true" };
  }

  if (/^-?\d+(\.\d+)?$/.test(value)) {
    return { kind: "number", value: Number(value) };
  }

  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1);
    return {
      kind: "array",
      items: splitTopLevel(inner, ",").filter((item) => item.trim()).map((item) =>
        parseExpr(item, line)
      ),
    };
  }

  if (!value.match(new RegExp(`^${IDENTIFIER}(\\.${IDENTIFIER})*$`))) {
    throw parseError(line, `Invalid value ${value}`);
  }

  return { kind: "ref", path: value.split(".") };
}

function unquote(value: string): string {
  return value.slice(1, -1).replace(/\\"/g, `"`).replace(/\\'/g, "'");
}

function splitTopLevel(value: string, delimiter: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let quote = "";
  let start = 0;

  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if ((char === `"` || char === "'") && value[index - 1] !== "\\") {
      if (!quoted) {
        quoted = true;
        quote = char;
      } else if (quote === char) {
        quoted = false;
      }
    }
    if (quoted) continue;
    if (char === "[" || char === "(" || char === "{") depth++;
    if (char === "]" || char === ")" || char === "}") depth--;
    if (depth === 0 && char === delimiter) {
      parts.push(value.slice(start, index));
      start = index + 1;
    }
  }

  parts.push(value.slice(start));
  return parts;
}

function findTopLevelColon(value: string): number {
  let quoted = false;
  let quote = "";
  let depth = 0;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if ((char === `"` || char === "'") && value[index - 1] !== "\\") {
      if (!quoted) {
        quoted = true;
        quote = char;
      } else if (quote === char) {
        quoted = false;
      }
    }
    if (quoted) continue;
    if (char === "[" || char === "(" || char === "{") depth++;
    if (char === "]" || char === ")" || char === "}") depth--;
    if (depth === 0 && char === ":") return index;
  }
  return -1;
}

function parseError(line: SourceLine, message: string): AgentLangError {
  return new AgentLangError(`Line ${line.number}: ${message}`);
}
