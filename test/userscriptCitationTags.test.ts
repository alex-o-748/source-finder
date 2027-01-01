/**
 * On en.wikipedia <sup class="Template-Fact"> is not only {{citation needed}}:
 * {{Copy edit inline}} and other clean-up tags carry the class too. They get
 * no badge, and must not shift which wikitext tag a badge stands for.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { loadUserScript } from "./userscriptLoader.js";

const sup = (label: string) =>
  `<sup class="noprint Inline-Template Template-Fact">[<i><a href="/wiki/X"><span>${label}</span></a></i>]</sup>`;
const page = (...labels: string[]) =>
  parseHTML(`<html><body><p>${labels.map((l) => `Text.${sup(l)}`).join(" ")}</p></body></html>`).document;

test("clean-up tags that share the class are not citation tags", () => {
  const s = loadUserScript();
  const others = ["needs copy edit", "quantify", "failed verification", "cleanup needed",
    "excessive citations", "close paraphrasing", "AI-generated?", "image reference needed"];
  assert.equal(s.findCitationTags(page(...others)).length, 0);
});

test("every tag asking for a source is one, whatever spaces its label has", () => {
  const s = loadUserScript();
  const labels = ["citation needed\u200a", "additional citation(s) needed\u200a",
    "better\u00a0source\u00a0needed\u200a", "medical citation needed", "scientific citation needed",
    "non-primary source needed", "independent source needed", "non-tertiary source needed",
    "needs\u00a0independent\u00a0confirmation", "paragraph citation needed", "cn"];
  assert.equal(s.findCitationTags(page(...labels)).length, labels.length);
});

test("a copy edit tag before a citation tag does not shift the insertion", () => {
  const s = loadUserScript();
  const text = "One.{{Copy edit inline|date=May 2024}} Two.{{cn}} Three.{{Independent source inline}}";
  const tags = s.findCitationTags(page("needs copy edit", "citation needed", "independent source needed"));
  assert.equal(tags.length, s.citationNeededOffsets(text).length);
  assert.equal(s.replaceNthCitationNeeded(text, 0, "<ref>R</ref>").text,
    "One.{{Copy edit inline|date=May 2024}} Two.<ref>R</ref> Three.{{Independent source inline}}");
});

test("the text a {{Medical citation needed span}} wraps is kept", () => {
  const s = loadUserScript();
  assert.equal(s.replaceNthCitationNeeded("A {{mcn span|cures it}}.", 0, "<ref>R</ref>").text,
    "A cures it<ref>R</ref>.");
});

test("a wiki without its own labels counts every tag with the class", () => {
  const s = loadUserScript({ wgServer: "//pl.wikipedia.org", wgContentLanguage: "pl" });
  assert.equal(s.findCitationTags(page("potrzebny przypis")).length, 1);
});
