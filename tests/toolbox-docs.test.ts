import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import MarkdownIt from "markdown-it";
import { parseDocument } from "yaml";
import { blockFields } from "../shared/topic-blocks.ts";
import { labModels } from "../src/ui/models/catalog.ts";

const guide = "toolbox/GUIDE.md";
const root = resolve(import.meta.dirname, "..");
const lines = (path: string) =>
  readFileSync(resolve(root, path), "utf8").split(/\r?\n/);
const scripts = JSON.parse(
  readFileSync(resolve(root, "package.json"), "utf8"),
).scripts;
const template = /[<>{}*…]|\.\.\./;
const hasPrivate = existsSync(resolve(root, "private"));
const patterns = [
  "README.md",
  "toolbox/**/*.md",
  "docs/**/*.md",
  ".agents/skills/**/SKILL.md",
];
if (hasPrivate)
  patterns.push(
    "private/AGENTS.md",
    "private/docs/**/*.md",
    "private/toolbox/**/*.md",
    "private/.agents/skills/**/SKILL.md",
  );
const documents = globSync(patterns, {
  cwd: root,
  exclude: [
    "**/archive/**",
    "**/history/**",
    "**/research/**",
    "**/research-notes/**",
  ],
}).sort();

test("the guide documents every registered block in its catalogue tables", () => {
  const documented = new Set<string>();
  const errors: string[] = [];
  let inTable = false;
  let firstTable = 1;
  for (const [i, line] of lines(guide).entries()) {
    if (/^\|\s*块\s*\|/.test(line)) {
      if (!documented.size) firstTable = i + 1;
      inTable = true;
      continue;
    }
    if (!line.startsWith("|")) inTable = false;
    if (!inTable || /^\|\s*:?-/.test(line)) continue;
    const cell = line.split("|")[1].trim();
    for (const name of cell
      .split("、")
      .map((item) => item.replaceAll("`", "").trim())) {
      documented.add(name);
      if (!Object.hasOwn(blockFields, name))
        errors.push(
          `${guide}:${i + 1} unknown block '${name}'; remove it or use its registered type.`,
        );
    }
  }
  for (const name of Object.keys(blockFields)) {
    if (!documented.has(name))
      errors.push(
        `${guide}:${firstTable} missing block '${name}'; add its fields and behavior to the block table.`,
      );
  }
  assert.deepEqual(errors, []);
});

test("the lab guide points to the registry and uses registered example IDs", () => {
  const content = lines(guide);
  const start = content.indexOf("### 实验模型");
  const registry = "src/ui/models/catalog.ts";
  assert.ok(
    start >= 0,
    `${guide}:1 missing lab model section; add the registry and lookup instructions.`,
  );
  const errors: string[] = [];
  let inSection = false;
  let hasRegistry = false;
  for (const [i, line] of content.entries()) {
    if (/^#{1,3} /.test(line)) inSection = i === start;
    if (
      inSection &&
      line.includes(`\`${registry}\``) &&
      line.includes("`labModels`")
    )
      hasRegistry = true;
    const ids = [...line.matchAll(/["']?\bmodel["']?\s*:\s*["']([^"']*)["']/g)];
    if (inSection)
      ids.push(...line.matchAll(/`([a-z][a-z\d]*(?:-[a-z\d]+)+)`/g));
    for (const [, id] of ids) {
      if (!Object.hasOwn(labModels, id))
        errors.push(
          `${guide}:${i + 1} unknown model '${id}'; use a labModels key from ${registry}.`,
        );
    }
  }
  if (!hasRegistry)
    errors.push(
      `${guide}:${start + 1} missing labModels registry reference; link ${registry} in this section.`,
    );
  assert.deepEqual(errors, []);
});

test("authoring documentation refers to existing repository paths and npm scripts", () => {
  const errors: string[] = [];
  for (const file of documents) {
    for (const [i, line] of lines(file).entries()) {
      const at = `${file}:${i + 1}`;
      for (const [, span] of line.matchAll(/`([^`]+)`/g)) {
        for (const [, path] of span.matchAll(
          /(?:^|[\s"'(])((?:src|shared|server|scripts|toolbox|docs|tests|private)\/[^\s"'()`#]*)/g,
        )) {
          if (!hasPrivate && path.startsWith("private/")) continue;
          if (!template.test(path) && !existsSync(resolve(root, path)))
            errors.push(
              `${at} missing path '${path}'; correct the reference to an existing repository file or directory.`,
            );
        }
      }
      for (const [, command] of line.matchAll(
        /\bnpm run\s+([^\s`"'，。)]+)/g,
      )) {
        if (!template.test(command) && !Object.hasOwn(scripts, command))
          errors.push(
            `${at} unknown npm script '${command}'; use a script from package.json.`,
          );
      }
    }
  }
  assert.deepEqual(errors, []);
});

test("flow, timeline and energy examples contain valid YAML", () => {
  const markdown = new MarkdownIt();
  const diagramTypes = new Set(["flow", "timeline", "energy"]);
  const errors: string[] = [];
  for (const file of documents) {
    const tokens = markdown.parse(
      readFileSync(resolve(root, file), "utf8"),
      {},
    );
    for (const token of tokens) {
      if (token.type !== "fence") continue;
      const [language] = token.info.trim().split(/\s+/);
      if (!diagramTypes.has(language)) continue;
      const [error] = parseDocument(token.content).errors;
      if (!error) continue;
      const line = (token.map?.[0] ?? 0) + 1 + (error.linePos?.[0]?.line ?? 1);
      const [message] = error.message.split("\n", 1);
      errors.push(
        `${file}:${line} invalid ${language} YAML: ${message} Fix the example and add <!-- prettier-ignore --> before the fence if formatting rewrites it.`,
      );
    }
  }
  assert.deepEqual(errors, []);
});
