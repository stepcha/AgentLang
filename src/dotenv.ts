export function parseDotenv(source: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const withoutExport = line.startsWith("export ") ? line.slice(7).trimStart() : line;
    const equalsAt = withoutExport.indexOf("=");
    if (equalsAt <= 0) continue;

    const key = withoutExport.slice(0, equalsAt).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = withoutExport.slice(equalsAt + 1).trim();
    value = stripInlineComment(value);
    value = unquote(value);
    env[key] = value;
  }
  return env;
}

export async function loadDotenv(path: string): Promise<Record<string, string>> {
  try {
    const source = await Deno.readTextFile(path);
    return parseDotenv(source);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return {};
    if (error instanceof Deno.errors.PermissionDenied) return {};
    throw error;
  }
}

function stripInlineComment(value: string): string {
  if (value.startsWith(`"`) || value.startsWith("'")) return value;
  const hashAt = value.indexOf(" #");
  return hashAt === -1 ? value : value.slice(0, hashAt).trimEnd();
}

function unquote(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === `"` && last === `"`) || (first === "'" && last === "'")) {
      const inner = value.slice(1, -1);
      if (first === `"`) {
        return inner.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\"/g, `"`).replace(
          /\\\\/g,
          "\\",
        );
      }
      return inner;
    }
  }
  return value;
}
