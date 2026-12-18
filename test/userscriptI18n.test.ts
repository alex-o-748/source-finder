/**
 * The panel's text goes through tr()/trn(), looked up in the reader's
 * language; what the script writes into the wiki comes from wikiContent(), in
 * the wiki's language. Tables are keyed by the English text.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadUserScript } from "./userscriptLoader.js";
import { extractMessages, callsWithoutLiteral, placeholders, scriptSource, tableFor } from "../scripts/messages.js";

// A small Polish table, supplied the way a translator can try one out.
const PL = {
  "Settings": "Ustawienia",
  "Failed: {error}": "Błąd: {error}",
  "{n} lead to check": { one: "{n} trop do sprawdzenia", few: "{n} tropy do sprawdzenia", many: "{n} tropów do sprawdzenia", other: "{n} tropu do sprawdzenia" },
  ", ": "; ",
};

test("with no table, the panel is in English", () => {
  const s = loadUserScript();
  assert.equal(s.uiLang, "en");
  assert.equal(s.tr("Settings"), "Settings");
  assert.equal(s.tr("Failed: {error}", { error: "HTTP 500" }), "Failed: HTTP 500");
  assert.equal(s.trn("{n} lead to check", "{n} leads to check", 1), "1 lead to check");
  assert.equal(s.trn("{n} lead to check", "{n} leads to check", 4), "4 leads to check");
  assert.equal(s.trList(["a", "b"]), "a, b");
});

test("a placeholder with no value is left in place", () => {
  const s = loadUserScript();
  assert.equal(s.tr("Failed: {error}"), "Failed: {error}");
  assert.equal(s.tr("Failed: {error}", { other: 1 }), "Failed: {error}");
});

test("the reader's interface language picks the table, and a supplied one goes over the built-in", () => {
  const s = loadUserScript({ wgUserLanguage: "pl" }, { window: { cnfirmedMessages: { pl: PL } } });
  assert.equal(s.uiLang, "pl");
  assert.equal(s.tr("Settings"), "Ustawienia");
  assert.equal(s.tr("Failed: {error}", { error: "HTTP 500" }), "Błąd: HTTP 500");
  // Not in the supplied table: the built-in Polish.
  assert.equal(s.tr("Close"), "Zamknij");
  // In both: the supplied one.
  assert.equal(s.trList(["a", "b"]), "a; b");
});

test("a string a table lacks is shown in English", () => {
  const s = loadUserScript({ wgUserLanguage: "xx" }, { window: { cnfirmedMessages: { xx: { Settings: "Xettings" } } } });
  assert.equal(s.uiLang, "xx");
  assert.equal(s.tr("Settings"), "Xettings");
  assert.equal(s.tr("Close"), "Close");
  assert.equal(s.trn("{n} book", "{n} books", 3), "3 books");
});

test("counted text takes the form for the language's plural category", () => {
  const s = loadUserScript({ wgUserLanguage: "pl" }, { window: { cnfirmedMessages: { pl: PL } } });
  const leads = (n: number) => s.trn("{n} lead to check", "{n} leads to check", n);
  assert.equal(leads(1), "1 trop do sprawdzenia");
  assert.equal(leads(3), "3 tropy do sprawdzenia");
  assert.equal(leads(5), "5 tropów do sprawdzenia");
  assert.equal(leads(22), "22 tropy do sprawdzenia");
  assert.equal(leads(12), "12 tropów do sprawdzenia");
  // From the built-in table.
  assert.equal(s.trn("{n} book", "{n} books", 3), "3 książki");
});

test("the built-in Polish table covers every string, with every plural form", () => {
  const pl = loadUserScript().messages.pl;
  for (const m of MESSAGES) {
    const v = pl[m.key];
    assert.ok(v, `no Polish for "${m.key}"`);
    if (m.plural) {
      assert.equal(typeof v, "object", `"${m.key}" is counted: it needs a form per category`);
      for (const c of ["one", "few", "many", "other"]) assert.ok((v as Record<string, string>)[c], `"${m.key}": no ${c}`);
    } else {
      assert.equal(typeof v, "string", `"${m.key}" is not counted`);
    }
  }
});

test("Polish on pl.wikipedia, plurals and all", () => {
  const s = loadUserScript({ wgServer: "//pl.wikipedia.org", wgContentLanguage: "pl", wgUserLanguage: "pl" });
  assert.equal(s.uiLang, "pl");
  assert.equal(s.trn("{n} claim needs a citation.", "{n} claims need a citation.", 1), "1 stwierdzenie wymaga przypisu.");
  assert.equal(s.trn("{n} claim needs a citation.", "{n} claims need a citation.", 3), "3 stwierdzenia wymagają przypisu.");
  assert.equal(s.trn("{n} claim needs a citation.", "{n} claims need a citation.", 7), "7 stwierdzeń wymaga przypisu.");
  assert.equal(s.tr("No {tag} tags on this page.", { tag: s.wikiContent().tagName }), "Na tej stronie nie ma szablonów {{Fakt}}.");
});

test("language choice: override, then interface language, then the wiki's, by base code", () => {
  const tables = { cnfirmedMessages: { pl: PL, pt: { Settings: "Configurações" } } };
  const lang = (config: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    loadUserScript(config, { window: { ...tables, ...extra } }).uiLang;
  // Someone with an English interface on pl.wikipedia reads English.
  assert.equal(lang({ wgUserLanguage: "en", wgContentLanguage: "pl" }), "en");
  // An interface language with no table falls through to the wiki's.
  assert.equal(lang({ wgUserLanguage: "de", wgContentLanguage: "pl" }), "pl");
  // Regional variants use the base table.
  assert.equal(lang({ wgUserLanguage: "pt-br" }), "pt");
  // window.cnfirmedLang wins, to try a table on any wiki.
  assert.equal(lang({ wgUserLanguage: "en" }, { cnfirmedLang: "pl" }), "pl");
  assert.equal(lang({ wgUserLanguage: "fr", wgContentLanguage: "fr" }), "en");
});

test("en.wikipedia: English summaries with a local link, and a {{Citation needed}} tag", () => {
  const s = loadUserScript();
  const c = s.wikiContent();
  assert.equal(c.tagName, "{{citation needed}}");
  assert.equal(c.summaries.insert, "Added reference (via [[User:Alaexis/CNfirmed|CNfirmed]])");
  assert.equal(c.tag(new Date(2026, 11, 18)), "{{Citation needed|date=December 2026}}");
  assert.equal(c.toolPage, "User:Alaexis/CNfirmed");
});

test("pl.wikipedia: Polish summaries, and {{Fakt}} dated RRRR-MM", () => {
  const s = loadUserScript({ wgServer: "//pl.wikipedia.org", wgContentLanguage: "pl" });
  const c = s.wikiContent();
  assert.equal(c.tagName, "{{Fakt}}");
  assert.equal(c.tag(new Date(2026, 2, 5)), "{{Fakt|data=2026-03}}");
  assert.match(c.summaries.insert, /^Dodano przypis .*\[\[:en:User:Alaexis\/CNfirmed\|CNfirmed\]\]/);
  assert.equal(c.unsourcedCategory, "Kategoria:Artykuły z brakującymi przypisami");
  assert.equal(s.citationNeededTag(), c.tag(new Date()));
});

test("the wiki's content follows the wiki, not the reader", () => {
  // An English interface on pl.wikipedia still writes Polish summaries.
  const s = loadUserScript({ wgServer: "//pl.wikipedia.org", wgContentLanguage: "pl", wgUserLanguage: "en" });
  assert.equal(s.uiLang, "en");
  assert.equal(s.wikiContent().tagName, "{{Fakt}}");
});

test("a wiki with no entry gets English text with links that work from anywhere", () => {
  const s = loadUserScript({ wgServer: "//de.wikipedia.org", wgContentLanguage: "de" });
  const c = s.wikiContent();
  assert.equal(c.summaries.remove, "Removed unsourced statement (via [[:en:User:Alaexis/CNfirmed|CNfirmed]])");
  assert.equal(c.toolPage, "en:User:Alaexis/CNfirmed");
  assert.equal(c.unsourcedCategory, null);
});

// -- The catalogue ----------------------------------------------------------

const SRC = scriptSource();
const MESSAGES = extractMessages(SRC);
const KEYS = new Map(MESSAGES.map((m) => [m.key, m]));

test("every tr()/trn() call has literal text, so the catalogue lists it", () => {
  assert.deepEqual(callsWithoutLiteral(SRC), []);
  assert.ok(MESSAGES.length > 150, `only ${MESSAGES.length} strings found`);
});

test("text joined with + is one key, and trn() carries its English plural", () => {
  assert.ok(KEYS.has("Select it in the article, then click Find sources. A whole sentence works best; a fact within one works too."));
  assert.equal(KEYS.get("{n} lead to check")?.plural, "{n} leads to check");
  assert.equal(KEYS.get("Settings")?.plural, undefined);
});

test("both English forms of a counted string have the same placeholders", () => {
  for (const m of MESSAGES) {
    if (!m.plural) continue;
    assert.deepEqual(placeholders(m.plural), placeholders(m.key), m.key);
    assert.ok(placeholders(m.key).includes("n"), `${m.key}: no {n}`);
  }
});

function checkTable(lang: string, table: Record<string, string | Record<string, string>>) {
  for (const [key, value] of Object.entries(table)) {
    const m = KEYS.get(key);
    assert.ok(m, `${lang}: "${key}" is not a string the script shows`);
    const forms = typeof value === "string" ? [value] : Object.values(value);
    if (typeof value !== "string") {
      assert.ok(m.plural, `${lang}: "${key}" is not counted, so it takes one string`);
      assert.ok("other" in value, `${lang}: "${key}" has no "other" form`);
    }
    for (const form of forms) {
      if (!form) continue;
      assert.deepEqual(placeholders(form), placeholders(key), `${lang}: "${key}" → "${form}"`);
    }
  }
}

test("built-in tables: known keys, the right shape, the same placeholders", () => {
  for (const [lang, table] of Object.entries(loadUserScript().messages)) checkTable(lang, table);
  // The check itself, on the sample table above.
  checkTable("pl", PL);
  assert.throws(() => checkTable("pl", { "Failed: {error}": "Błąd" }), /Błąd/);
  assert.throws(() => checkTable("pl", { "No such string": "x" }), /not a string the script shows/);
});

test("the translator's table has a form for each Polish plural category", () => {
  const table = tableFor("pl", [{ key: "{n} book", plural: "{n} books" }, { key: "Settings" }], { Settings: "Ustawienia" });
  assert.match(table, /'\{n\} book': \{ one: '', few: '', many: '', other: '' \}/);
  assert.match(table, /'Settings': 'Ustawienia',/);
});
