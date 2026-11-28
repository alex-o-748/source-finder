/**
 * The sentence a {{citation needed}} tag is on, and the references attached to
 * it: those are the ones an editor already judged not enough.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { taggedSentenceRange } from "../src/core/wikitext.js";

const TAG = "{{citation needed|date=May 2020}}";

/** The wikitext the range covers for the first tag in `text`. */
function own(text: string): string {
  const at = text.indexOf(TAG);
  const r = taggedSentenceRange(text, at, at + TAG.length);
  return text.slice(r.start, r.end);
}

const PREV = 'It opened in 1889.<ref name="prev">Prev</ref> ';

test("a ref just before the tag belongs to the tagged sentence", () => {
  const span = own(`${PREV}In 2015 it made a film.<ref>Telegraph</ref>${TAG} Next one.<ref>Next</ref>`);
  assert.ok(span.includes("Telegraph"));
  assert.ok(!span.includes("Prev"), "the previous sentence's ref stays out");
  assert.ok(!span.includes("Next"), "the next sentence's ref stays out");
});

test("a ref right after the tag belongs to it", () => {
  const span = own(`${PREV}The novel is about warming.${TAG}<ref>Kirkus</ref> Other text.<ref>Other</ref>`);
  assert.ok(span.includes("Kirkus"));
  assert.ok(!span.includes("Other"));
});

test("a tag in mid-sentence covers the sentence to its end", () => {
  const span = own(
    `${PREV}The communists blamed it for the events of January 1905,${TAG} when troops fired.<ref>Salisbury</ref> Later.<ref>Later</ref>`,
  );
  assert.ok(span.includes("Salisbury"));
  assert.ok(!span.includes("Later"));
});

test("a ref earlier in the same sentence belongs to it", () => {
  const span = own(`${PREV}They filed in July 2024,<ref>Fightful</ref> and it ended on 2 August.${TAG}`);
  assert.ok(span.includes("Fightful"));
  assert.ok(!span.includes("Prev"));
});

test("abbreviations, initials and decimals do not end the sentence", () => {
  const span = own(`${PREV}Paintings by Franz A. Bischoff and 2.5 more by St. John,<ref>Art</ref> hang there.${TAG}`);
  assert.ok(span.includes("Art"));
  assert.ok(!span.includes("Prev"));
});

test("a cited sentence ends at its full stop even if the next starts lowercase", () => {
  const span = own(`He joined eMusement in 2001.<ref>IGN</ref> eMusement was later shut down.${TAG}`);
  assert.ok(!span.includes("IGN"));
});

test("a full stop inside a citation is not a sentence end", () => {
  const span = own(
    `First fact.<ref>{{cite web|url=https://e.org/a.html|title=A. B. C.}}</ref> Second fact, cited,<ref>Mid</ref> and more${TAG}. After.<ref>After</ref>`,
  );
  assert.ok(span.includes("Mid"));
  assert.ok(!span.includes("cite web"));
  assert.ok(!span.includes("After"));
});

// From articles in Citation Hunt's dump whose snippets matched no claim.
const HEADING_FILE = `==History==\n[[File:Ansicht Japare Java.jpg|thumb|200px|Jepara city views around the year 1650]]\nPeople migrated into the northern tip of [[Java]].${TAG}`;
const HEADING_REF = `== History ==\nThe station was opened on 20 August 1932,<ref>{{cite web|url=https://e.org/show.php?name=NSW:Mount+Murray|title=Mount Murray Station|website=www.nswrail.net}}</ref> as part of the war effort for a {{convert|400|m|adj=on}} long${TAG} crossing loop.`;
const QUOTED = `Earlier.<ref>X</ref>\nDillon wrote: "These youths longed for action, and McKeague let them have it."${TAG} Later.`;
const ELLIPSIS = `Before. Citations are introduced as "Ezra says...", and never as 'Nehemiah says...".${TAG}`;
const LIST = `It produced content for:\n* [[Viasat 1]]${TAG}\n* [[GH One]] TV${TAG}\n* [[TV 7 (Ghana)|TV 7]]${TAG}`;

test("a heading or file link before the sentence is not part of it", () => {
  assert.equal(own(HEADING_FILE).trim(), `People migrated into the northern tip of [[Java]].${TAG}`);
  const span = own(HEADING_REF);
  assert.ok(span.startsWith("The station was opened"), span);
  assert.ok(span.includes("nswrail"), "the ref in the sentence still belongs to it");
});

test("a tag after a closing quote covers the quoted sentence", () => {
  assert.ok(own(QUOTED).startsWith('Dillon wrote: "These youths'), own(QUOTED));
  assert.ok(!own(QUOTED).includes("Later"));
  assert.ok(own(ELLIPSIS).startsWith('Citations are introduced as "Ezra says..."'), own(ELLIPSIS));
});

test("each list item is its own sentence", () => {
  const at = (n: number) => {
    let i = -1;
    for (let k = 0; k <= n; k++) i = LIST.indexOf(TAG, i + 1);
    const r = taggedSentenceRange(LIST, i, i + TAG.length);
    return LIST.slice(r.start, r.end).trim();
  };
  assert.equal(at(0), `[[Viasat 1]]${TAG}`);
  assert.equal(at(1), `[[GH One]] TV${TAG}`);
  assert.equal(at(2), `[[TV 7 (Ghana)|TV 7]]${TAG}`);
});

test("the user script finds the same span as the core", async () => {
  const { loadUserScript } = await import("./userscriptLoader.js");
  const script = loadUserScript();
  const cases = [
    `${PREV}In 2015 it made a film.<ref>Telegraph</ref>${TAG} Next one.<ref>Next</ref>`,
    `${PREV}The communists blamed it for the events of January 1905,${TAG} when troops fired.<ref>Salisbury</ref> Later.`,
    `${PREV}Paintings by Franz A. Bischoff and 2.5 more by St. John,<ref>Art</ref> hang there.${TAG}`,
    HEADING_FILE,
    HEADING_REF,
    QUOTED,
    ELLIPSIS,
    LIST,
  ];
  for (const text of cases) {
    const at = text.indexOf(TAG);
    assert.deepEqual(
      script.taggedSentenceRange(text, at, at + TAG.length),
      taggedSentenceRange(text, at, at + TAG.length),
    );
  }
});
