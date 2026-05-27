import type { LlmRequest } from "./runtime.ts";
import { AgentLangError } from "./types.ts";

const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
const DEFAULT_OPENAI_MODEL = "gpt-5-mini";

export interface OpenAiLlmProviderOptions {
  apiKey: string;
  fetch?: typeof fetch;
  baseUrl?: string;
}

export function createOpenAiLlmProvider(
  options: OpenAiLlmProviderOptions,
): (request: LlmRequest) => Promise<unknown> {
  return async (request) => {
    const model = request.model ?? DEFAULT_OPENAI_MODEL;
    const response = await (options.fetch ?? fetch)(options.baseUrl ?? OPENAI_RESPONSES_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        instructions: buildInstructions(request),
        input: formatInput(request.input),
      }),
    });

    const text = await response.text();
    const body = parseJson(text);
    if (!response.ok) {
      throw new AgentLangError(
        `OpenAI API request failed with ${response.status}: ${openAiErrorMessage(body, text)}`,
      );
    }

    return extractTextOutput(body);
  };
}

function buildInstructions(request: LlmRequest): string {
  const parts = [request.prompt];
  if (request.outputType) parts.push(`Return ${request.outputType}.`);
  return parts.filter(Boolean).join("\n\n");
}

function formatInput(input: unknown): string {
  if (input === undefined) return "";
  if (typeof input === "string") return input;
  return JSON.stringify(input, null, 2);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function openAiErrorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === "object" && "error" in body) {
    const error = (body as { error?: unknown }).error;
    if (error && typeof error === "object" && "message" in error) {
      const message = (error as { message?: unknown }).message;
      if (typeof message === "string" && message) return message;
    }
  }
  return fallback || "unknown error";
}

function extractTextOutput(body: unknown): string {
  if (body && typeof body === "object" && "output_text" in body) {
    const outputText = (body as { output_text?: unknown }).output_text;
    if (typeof outputText === "string") return outputText;
  }

  if (body && typeof body === "object" && "output" in body) {
    const output = (body as { output?: unknown }).output;
    if (Array.isArray(output)) {
      const texts: string[] = [];
      for (const item of output) collectOutputTexts(item, texts);
      if (texts.length) return texts.join("\n");
    }
  }

  throw new AgentLangError("OpenAI API response did not include text output");
}

function collectOutputTexts(value: unknown, texts: string[]): void {
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  if (typeof record.text === "string" && isTextOutputType(record.type)) {
    texts.push(record.text);
  }

  for (const child of Object.values(record)) {
    if (Array.isArray(child)) {
      for (const item of child) collectOutputTexts(item, texts);
    } else if (child && typeof child === "object") {
      collectOutputTexts(child, texts);
    }
  }
}

function isTextOutputType(type: unknown): boolean {
  return type === "output_text" || type === "text";
}
