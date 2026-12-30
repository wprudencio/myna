import test from "node:test";
import assert from "node:assert/strict";
import { candidateLanguages, findPackForLanguage } from "../src/model.js";
import { TinyAsr, cleanText, joinWords } from "../src/tinyasr.js";

test("the tinyasr WebAssembly module loads and reports its API version", async () => {
  const wasm = await TinyAsr.load();
  assert.equal(wasm.version(), 10);
});

test("words join with and without spaces", () => {
  assert.equal(joinWords([{ text: "Hello," }, { text: "world." }]), "Hello, world.");
  assert.equal(joinWords([{ text: "你好" }, { text: "世界", join: true }]), "你好世界");
  assert.equal(joinWords([]), "");
});

test("cleanText collapses whitespace from the model output", () => {
  assert.equal(cleanText("  Hello,\n\nworld.  "), "Hello, world.");
});

test("language packs cover the European languages and map detection codes", () => {
  const languages = candidateLanguages();
  assert.equal(languages.length, 31);
  assert.ok(languages.includes("no"));
  assert.ok(!languages.includes("no-Bokmål"));
  assert.equal(findPackForLanguage("en").name, "en-ru-uk.tzf.gz");
  assert.equal(findPackForLanguage("ru").name, "en-ru-uk.tzf.gz");
  assert.equal(findPackForLanguage("es").name, "en-es-it-pt.tzf.gz");
  assert.equal(findPackForLanguage("de").name, "fr-de.tzf.gz");
  assert.equal(findPackForLanguage("no").name, "nl-sv-no-da-is-af.tzf.gz");
  assert.equal(findPackForLanguage("sr").name, "bg-sr-hr-bs-sl-mk.tzf.gz");
  assert.equal(findPackForLanguage("el").name, "el.tzf.gz");
  assert.equal(findPackForLanguage("zz"), null);
});
