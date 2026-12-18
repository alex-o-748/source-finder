/**
 * pl.wikipedia: {{Fakt}} and its redirects render <sup class="Template-Fact">
 * (since Szablon:Fakt's edit of December 2026), so the page finds them as on
 * en.wikipedia. The wikitext side has to count the same templates, keep the
 * text a {{Fakt|text}} wraps, and find sentences in Polish.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadUserScript } from "./userscriptLoader.js";

const pl = loadUserScript({ wgServer: "//pl.wikipedia.org", wgContentLanguage: "pl" });
const en = loadUserScript();

const TEXT = [
  "Latarnię zbudowano w 1887.{{Fakt|data=2023-03}} Ma 30 m wysokości.<ref>{{Cytuj|tytuł=Latarnie}}</ref>",
  "Świeciła do 1950.{{fakt}} Później {{Weryfikuj|przejęła ją marynarka|data=2024-01}}.",
  "Zarządza nią urząd.{{Wątpię}} {{Cn}} {{Potrzebny przypis}}",
].join("\n\n");

test("pl: Fakt and its redirects are tags; a template pl.wikipedia does not have is not", () => {
  const offsets = pl.citationNeededOffsets(TEXT);
  assert.deepEqual(offsets.map((o: { start: number; end: number }) => TEXT.slice(o.start, o.end)), [
    "{{Fakt|data=2023-03}}",
    "{{fakt}}",
    "{{Weryfikuj|przejęła ją marynarka|data=2024-01}}",
    "{{Wątpię}}",
    "{{Potrzebny przypis}}",
  ]);
});

test("en: {{Fakt}} is not a tag there, {{Cn}} is", () => {
  const found = en.citationNeededOffsets(TEXT).map((o: { start: number; end: number }) => TEXT.slice(o.start, o.end));
  assert.deepEqual(found, ["{{Cn}}"]);
});

test("pl: a <ref> replaces {{Fakt}}, and keeps the text {{Fakt|text}} wraps", () => {
  const ref = "<ref>{{Cytuj|tytuł=Źródło}}</ref>";
  const first = pl.replaceNthCitationNeeded(TEXT, 0, ref);
  assert.ok(first.text.startsWith("Latarnię zbudowano w 1887." + ref + " Ma 30 m"));
  const wrapped = pl.replaceNthCitationNeeded(TEXT, 2, ref);
  assert.ok(wrapped.text.includes("Później przejęła ją marynarka" + ref + "."), wrapped.text);
  assert.equal(wrapped.text.slice(wrapped.replacementStart, wrapped.replacementStart + ref.length), ref);
});

test("pl: the tagged sentence starts at a capital outside ASCII", () => {
  const text = "Budowę ukończono w 1887. Świeciła do 1950 r.{{Fakt|data=2023-03}} Potem ją wygaszono.";
  const span = pl.taggedSentenceSpan(text, 0);
  assert.equal(text.slice(span.start, span.end), "Świeciła do 1950 r.{{Fakt|data=2023-03}}");
});

test("pl: an abbreviation before a name does not end the sentence", () => {
  const text = "Pomnik odsłonięto w 1981. Przedstawia gen. Sikorskiego w mundurze.{{Fakt|data=2023-03}}";
  const span = pl.taggedSentenceSpan(text, 0);
  assert.equal(text.slice(span.start, span.end), "Przedstawia gen. Sikorskiego w mundurze.{{Fakt|data=2023-03}}");
});

test("the claim taken from the page: the last sentence, whatever its first letter", () => {
  assert.equal(pl.lastSentenceOf("Budowę ukończono w 1887. Łódź stała się ośrodkiem przemysłu."),
    "Łódź stała się ośrodkiem przemysłu.");
  assert.equal(pl.lastSentenceOf("Budowę ukończono w 1887. „Gazeta” o tym pisała."), "„Gazeta” o tym pisała.");
  assert.equal(pl.lastSentenceOf("Pomnik odsłonięto w 1981. Przedstawia gen. Sikorskiego w mundurze."),
    "Przedstawia gen. Sikorskiego w mundurze.");
  // en: "St. Louis" too, while "U.S." before a capital still ends one.
  assert.equal(en.lastSentenceOf("It moved. The firm settled in St. Louis in 1902."), "The firm settled in St. Louis in 1902.");
  assert.equal(en.lastSentenceOf("It grew in the U.S. The firm later moved."), "The firm later moved.");
});
