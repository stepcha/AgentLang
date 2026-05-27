import type { CapabilityDecl, Expr, Operation, Program, VerificationResult } from "./types.ts";

const KNOWN_CAPABILITIES = new Set([
  "read_file",
  "write_file",
  "http_request",
  "shell",
  "llm",
  "secret",
]);

const BUILTIN_CAPABILITY: Record<string, string> = {
  list_files: "read_file",
  read_file: "read_file",
  write_file: "write_file",
  http_request: "http_request",
  shell: "shell",
  llm: "llm",
};

export function verifyProgram(program: Program): VerificationResult {
  const errors: string[] = [];
  const declaredCapabilities = new Map(program.capabilities.map((capability) => [
    capability.name,
    capability,
  ]));
  const approvalNames = new Set(program.approvals.map((approval) => approval.name));
  const inputNames = new Set(program.inputs.map((input) => input.name));
  const availableValues = new Set<string>();

  checkDuplicateNames("input", program.inputs.map((input) => input.name), errors);
  checkDuplicateNames(
    "capability",
    program.capabilities.map((capability) => capability.name),
    errors,
  );
  checkDuplicateNames("approval", program.approvals.map((approval) => approval.name), errors);
  checkDuplicateNames("step", program.steps.map((step) => step.name), errors);

  for (const capability of program.capabilities) {
    if (!KNOWN_CAPABILITIES.has(capability.name)) {
      errors.push(`Capability ${capability.name} is not supported`);
    }
    validateCapability(capability, inputNames, errors);
  }

  for (const step of program.steps) {
    const operation = step.operation;
    const requiredCapability = BUILTIN_CAPABILITY[operation.name];
    if (!requiredCapability) {
      errors.push(`Step ${step.name} uses unsupported operation ${operation.name}`);
    } else if (!declaredCapabilities.has(requiredCapability)) {
      errors.push(
        `Step ${step.name} uses ${operation.name} but capability ${requiredCapability} is not declared`,
      );
    }

    if (operation.name === "shell") {
      validateShellApproval(step.name, operation, approvalNames, errors);
    }
    if (operation.name === "write_file") {
      validateApprovalField(step.name, "write_file", operation, approvalNames, errors);
    }

    validateOperationReferences(step.name, operation, inputNames, availableValues, errors);
    availableValues.add(step.name);
  }

  validateExprReferences("Output", program.output, inputNames, availableValues, errors);

  return {
    ok: errors.length === 0,
    errors,
    capabilities: program.capabilities,
    approvals: program.approvals,
  };
}

function validateCapability(
  capability: CapabilityDecl,
  inputNames: Set<string>,
  errors: string[],
): void {
  if (capability.name === "read_file" || capability.name === "write_file") {
    if (!capability.fields.root) {
      errors.push(`Capability ${capability.name} requires root`);
    } else {
      validateCapabilityExpr(
        `Capability ${capability.name}`,
        capability.fields.root,
        inputNames,
        errors,
      );
    }
  }

  if (capability.name === "http_request" && !capability.fields.host && !capability.fields.hosts) {
    errors.push("Capability http_request requires host or hosts");
  }
}

function validateCapabilityExpr(
  owner: string,
  expr: Expr,
  inputNames: Set<string>,
  errors: string[],
): void {
  if (expr.kind === "ref" && expr.path[0] === "input") {
    const inputName = expr.path[1];
    if (!inputName || !inputNames.has(inputName)) {
      errors.push(`${owner} references unknown input ${expr.path.join(".")}`);
    }
  }
}

function validateShellApproval(
  stepName: string,
  operation: Operation,
  approvalNames: Set<string>,
  errors: string[],
): void {
  validateApprovalField(stepName, "shell", operation, approvalNames, errors);
}

function validateApprovalField(
  stepName: string,
  operationName: string,
  operation: Operation,
  approvalNames: Set<string>,
  errors: string[],
): void {
  const approval = operation.kind === "block"
    ? operation.fields.approval
    : operation.namedArgs.approval;
  if (!approval) {
    errors.push(`Step ${stepName} uses ${operationName} without an approval field`);
    return;
  }

  const approvalName = exprName(approval);
  if (!approvalName || !approvalNames.has(approvalName)) {
    errors.push(`Step ${stepName} references unknown approval ${approvalName ?? "<invalid>"}`);
  }
}

function validateOperationReferences(
  stepName: string,
  operation: Operation,
  inputNames: Set<string>,
  availableValues: Set<string>,
  errors: string[],
): void {
  if (operation.kind === "call") {
    for (const expr of operation.args) {
      validateExprReferences(`Step ${stepName}`, expr, inputNames, availableValues, errors);
    }
    for (const expr of Object.values(operation.namedArgs)) {
      validateExprReferences(`Step ${stepName}`, expr, inputNames, availableValues, errors);
    }
    return;
  }

  for (const [field, expr] of Object.entries(operation.fields)) {
    if (field === "output" || field === "approval") continue;
    validateExprReferences(`Step ${stepName}`, expr, inputNames, availableValues, errors);
  }
}

function validateExprReferences(
  owner: string,
  expr: Expr,
  inputNames: Set<string>,
  availableValues: Set<string>,
  errors: string[],
): void {
  if (expr.kind === "array") {
    for (const item of expr.items) {
      validateExprReferences(owner, item, inputNames, availableValues, errors);
    }
    return;
  }

  if (expr.kind !== "ref") return;

  const root = expr.path[0];
  if (root === "input") {
    const inputName = expr.path[1];
    if (!inputName || !inputNames.has(inputName)) {
      errors.push(`${owner} references unknown input ${expr.path.join(".")}`);
    }
    return;
  }

  if (!availableValues.has(root)) {
    errors.push(`${owner} references unknown value ${root}`);
  }
}

function checkDuplicateNames(kind: string, names: string[], errors: string[]): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) {
      errors.push(`Duplicate ${kind} ${name}`);
    }
    seen.add(name);
  }
}

export function exprName(expr: Expr): string | undefined {
  if (expr.kind === "string") return expr.value;
  if (expr.kind === "ref" && expr.path.length === 1) return expr.path[0];
  return undefined;
}
