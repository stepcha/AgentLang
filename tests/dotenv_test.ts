import { assertEquals } from "./asserts.ts";
import { loadDotenv, parseDotenv } from "../src/dotenv.ts";

Deno.test("parseDotenv handles KEY=VALUE, quotes, exports, comments", () => {
  const source = `
# leading comment
OPENAI_API_KEY=sk-test-123
QUOTED="hello world"
SINGLE='single quoted'
export EXPORTED=ok
INLINE=value # trailing comment
WITH_EQUALS=base64==
EMPTY=
123BAD=skip
`;
  const env = parseDotenv(source);
  assertEquals(env.OPENAI_API_KEY, "sk-test-123");
  assertEquals(env.QUOTED, "hello world");
  assertEquals(env.SINGLE, "single quoted");
  assertEquals(env.EXPORTED, "ok");
  assertEquals(env.INLINE, "value");
  assertEquals(env.WITH_EQUALS, "base64==");
  assertEquals(env.EMPTY, "");
  assertEquals("123BAD" in env, false);
});

Deno.test("loadDotenv returns empty object when file missing", async () => {
  const dir = await Deno.makeTempDir();
  const env = await loadDotenv(`${dir}/does-not-exist`);
  assertEquals(env, {});
});

Deno.test("loadDotenv reads a real file", async () => {
  const dir = await Deno.makeTempDir();
  const file = `${dir}/.env`;
  await Deno.writeTextFile(file, "OPENAI_API_KEY=from-file\n");
  const env = await loadDotenv(file);
  assertEquals(env.OPENAI_API_KEY, "from-file");
});
