import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Script } from "node:vm";

const html = await readFile(new URL("../../course-studio.html", import.meta.url), "utf8");

test("course studio has all required agent controls", () => {
  const agents = [...html.matchAll(/data-agent="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(agents, ["planner", "evidence", "lecturer", "slides", "voice", "video", "assessment", "qa"]);
});

test("all referenced UI element IDs exist", () => {
  const declared = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const script = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join("\n");
  for (const match of script.matchAll(/\$\("([^"]+)"\)/g)) {
    assert.ok(declared.has(match[1]), `Missing element id: ${match[1]}`);
  }
});

test("inline JavaScript parses without executing", () => {
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length > 0, "Expected an inline script");
  for (const [index, match] of scripts.entries()) {
    new Script(match[1], { filename: `course-studio-inline-${index}.js` });
  }
});

test("external links opened in a new tab are protected", () => {
  for (const match of html.matchAll(/<a\b([^>]*target="_blank"[^>]*)>/gi)) {
    assert.match(match[1], /rel="[^"]*noopener[^"]*"/i);
  }
});
