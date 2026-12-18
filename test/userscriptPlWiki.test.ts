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

// -- Citations: {{Cytuj}}, not {{cite …}} ----------------------------------

const body = (ref: string) => ref.replace(/^<ref>|<\/ref>$/g, "");

test("pl: a web result goes out as {{Cytuj}}", () => {
  const c = pl.formatCitation({ url: "https://www.example.org/latarnie", title: "Latarnie | Pomorze" });
  assert.match(c.template, /^\{\{cite web /);
  const date = new Date().toISOString().slice(0, 10);
  assert.equal(pl.localRef(c.ref),
    `<ref>{{Cytuj |tytuł=Latarnie {{!}} Pomorze |data dostępu=${date} |opublikowany=example.org |url=https://www.example.org/latarnie}}</ref>`);
});

test("pl: an Internet Archive lending book: |dostęp=r, and no |via=", () => {
  const c = pl.formatArchiveCitation(
    { identifier: "latarnie00kowa", title: "Latarnie morskie", creator: "Kowalski, Jan", year: 1987 },
    "borrow", { publisher: "Wydawnictwo Morskie", isbn: "8321500000" }, null,
    "https://archive.org/details/latarnie00kowa?q=%22Rozewie%22");
  assert.equal(body(pl.localRef(c.ref)),
    "{{Cytuj |autor=Jan Kowalski |tytuł=Latarnie morskie |data=1987 |isbn=8321500000 |wydawca=Wydawnictwo Morskie " +
    "|url=https://archive.org/details/latarnie00kowa?q=%22Rozewie%22 |dostęp=r}}");
});

test("pl: a journal article as Citoid fills it: authors joined by ;, the journal in |czasopismo=", () => {
  const ref = "<ref>{{cite journal |last=Smith |first=John |last2=Nowak |first2=Anna |title=Lighthouses " +
    "|journal=Maritime History |volume=12 |issue=3 |pages=45–67 |date=2019-05 |doi=10.1000/xyz |language=en-US " +
    "|editor-last=Brown |editor-first=Ann |url=https://doi.org/10.1000/xyz |access-date=2026-12-18}}</ref>";
  assert.equal(body(pl.localRef(ref)),
    "{{Cytuj |autor=John Smith; Anna Nowak |redaktor=Ann Brown |tytuł=Lighthouses |czasopismo=Maritime History " +
    "|data=2019-05 |data dostępu=2026-12-18 |wolumin=12 |numer=3 |s=45–67 |doi=10.1000/xyz " +
    "|url=https://doi.org/10.1000/xyz |język=en}}");
});

test("pl: a citation copied from en.wikipedia loses what {{Cytuj}} has no place for", () => {
  const ref = "<ref name=\"bbc\">{{Cite web|url=https://www.bbc.co.uk/news/1|title=Storm|website=BBC News" +
    "|date=1 May 2020|access-date=2 May 2020|url-status=live|archive-url=https://web.archive.org/x|archive-date=3 May 2020}}</ref>";
  assert.equal(pl.localRef(ref),
    "<ref name=\"bbc\">{{Cytuj |tytuł=Storm |data=1 May 2020 |data dostępu=2 May 2020 |opublikowany=BBC News " +
    "|url=https://www.bbc.co.uk/news/1 |archiwum=https://web.archive.org/x |zarchiwizowano=3 May 2020}}</ref>");
});

test("pl: a newspaper's name from {{cite news}} goes in |czasopismo=, a bare host in |opublikowany=", () => {
  assert.match(pl.localRef("{{cite news |title=A |work=The Guardian |url=https://x.org}}"), /\|czasopismo=The Guardian/);
  assert.match(pl.localRef("{{cite news |title=A |work=theguardian.com |url=https://x.org}}"), /\|opublikowany=theguardian\.com/);
});

test("pl: anything but a {{cite …}} is left as it is", () => {
  for (const ref of [
    "<ref name=\"a\" />",
    "<ref>{{Cytuj |tytuł=X |url=https://x.org}}</ref>",
    "<ref>{{Harvnb|Smith|2001|p=4}}</ref>",
    "<ref>Kowalski, ''Latarnie'', s. 4.</ref>",
  ]) assert.equal(pl.localRef(ref), ref);
});

test("en: citations stay in en.wikipedia's templates", () => {
  const ref = "<ref>{{cite web |url=https://x.org |title=X |access-date=2026-12-18}}</ref>";
  assert.equal(en.localRef(ref), ref);
});

test("pl: what Insert and Copy hand over is {{Cytuj}}, with the book's search link", async () => {
  const citation = pl.formatArchiveCitation({ identifier: "b1", title: "Księga", creator: null, year: null },
    "open", null, null, "https://archive.org/details/b1");
  citation.citoid = true; // already completed: no lookup
  const item = {
    ref: citation.ref,
    refUrl: "https://archive.org/details/b1?q=%22Rozewie%22",
    cite: { holder: { citation }, save() {} },
  };
  assert.equal(await pl.refFor(item), "<ref>{{Cytuj |tytuł=Księga |url=https://archive.org/details/b1?q=%22Rozewie%22}}</ref>");
  assert.equal(await pl.refFor({ ref: "<ref>{{cite web |url=https://x.org |title=X}}</ref>" }),
    "<ref>{{Cytuj |tytuł=X |url=https://x.org}}</ref>");
});

test("pl: an author given surname first is turned round, when that is plainly what it is", () => {
  const autor = (a: string) => /\|autor=([^|}]*)/.exec(pl.localRef(`{{cite book |author=${a} |title=T}}`))?.[1].trim();
  assert.equal(autor("Kowalski, Jan"), "Jan Kowalski");
  assert.equal(autor("Kowalski, Jan Maria"), "Jan Maria Kowalski");
  assert.equal(autor("Kowalski, Jan, 1920-1990"), "Kowalski, Jan, 1920-1990");
  assert.equal(autor("Główny Urząd Statystyczny"), "Główny Urząd Statystyczny");
});
