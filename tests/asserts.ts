export function assert(
  condition: unknown,
  message = "Expected condition to be truthy",
): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

export function assertEquals<T>(actual: T, expected: T, message?: string): void {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(message ?? `Expected ${expectedJson}, got ${actualJson}`);
  }
}

export function assertStringIncludes(actual: string, expected: string): void {
  if (!actual.includes(expected)) {
    throw new Error(`Expected "${actual}" to include "${expected}"`);
  }
}

export function assertMatch(actual: string, pattern: RegExp): void {
  if (!pattern.test(actual)) {
    throw new Error(`Expected "${actual}" to match ${pattern}`);
  }
}

export async function assertRejects(
  fn: () => Promise<unknown>,
  expectedMessage?: string | RegExp,
): Promise<void> {
  try {
    await fn();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (typeof expectedMessage === "string" && !message.includes(expectedMessage)) {
      throw new Error(`Expected rejection to include "${expectedMessage}", got "${message}"`);
    }
    if (expectedMessage instanceof RegExp && !expectedMessage.test(message)) {
      throw new Error(`Expected rejection to match ${expectedMessage}, got "${message}"`);
    }
    return;
  }

  throw new Error("Expected function to reject");
}
