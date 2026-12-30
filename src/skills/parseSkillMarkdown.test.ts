import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSkillMarkdown } from "./parseSkillMarkdown.ts";

test("reads a single-line description", () => {
  const parsed = parseSkillMarkdown(
    "---\nname: demo\ndescription: Reviews pull requests\n---\n# demo\n",
  );
  assert.equal(parsed.title, "demo");
  assert.equal(parsed.description, "Reviews pull requests");
  assert.equal(parsed.body, "# demo");
});

test("folds YAML >- block scalars instead of showing >-", () => {
  const parsed = parseSkillMarkdown(
    [
      "---",
      "name: schema-design",
      "description: >-",
      "  库表详细设计助手。",
      "  输出字段与约束。",
      "disable-model-invocation: true",
      "---",
      "",
      "# 库表详细设计",
      "",
    ].join("\n"),
  );
  assert.equal(parsed.description, "库表详细设计助手。 输出字段与约束。");
  assert.deepEqual(parsed.meta, [
    { key: "disable-model-invocation", value: "true" },
  ]);
  assert.match(parsed.body, /库表详细设计/);
});

test("keeps literal | block scalars as multiline text", () => {
  const parsed = parseSkillMarkdown(
    "---\ndescription: |\n  line one\n  line two\n---\nbody\n",
  );
  assert.equal(parsed.description, "line one\nline two");
});
