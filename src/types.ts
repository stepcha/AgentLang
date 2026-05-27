export type ValueType = "string" | "path" | "number" | "boolean" | "json" | "markdown";

export type Expr =
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  | { kind: "ref"; path: string[] }
  | { kind: "array"; items: Expr[] };

export type Operation =
  | {
    kind: "call";
    name: string;
    args: Expr[];
    namedArgs: Record<string, Expr>;
    line: number;
  }
  | {
    kind: "block";
    name: string;
    fields: Record<string, Expr>;
    line: number;
  };

export interface InputDecl {
  name: string;
  type: ValueType;
}

export interface CapabilityDecl {
  name: string;
  fields: Record<string, Expr>;
}

export interface ApprovalDecl {
  name: string;
  fields: Record<string, Expr>;
}

export interface StepDecl {
  name: string;
  operation: Operation;
}

export interface Program {
  name: string;
  inputs: InputDecl[];
  capabilities: CapabilityDecl[];
  approvals: ApprovalDecl[];
  steps: StepDecl[];
  output: Expr;
}

export interface VerificationResult {
  ok: boolean;
  errors: string[];
  capabilities: CapabilityDecl[];
  approvals: ApprovalDecl[];
}

export class AgentLangError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentLangError";
  }
}
