/**
 * What the user script makes of failed Internet Archive searches: "no book"
 * is only said, saved and followed by a web search when every search answered.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { loadUserScript } from "./userscriptLoader.js";

const SEARCH = JSON.parse(readFileSync(new URL("./fixtures/archive/search_eiffel_1889.json", import.meta.url), "utf8"));
const EMPTY = { response: { body: { hits: { total: 0, hits: [] } } } };
const CLAIM = "The tower was completed in 1889 by Gustave Eiffel and is 300 metres tall.";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

/** One claim, Wikipedia searched with no result, a Claude key saved. */
function page(storage: Record<string, string> = {}) {
  const { document } = parseHTML("<html><body><sup></sup></body></html>");
  const script = loadUserScript(
    { wgTitle: "Eiffel Tower", wgPageName: "Eiffel_Tower" },
    {
      document,
      window: { cnfirmedArchiveLibrarian: false, cnfirmedArchiveRetryWait: 0 },
      storage: { "cnfirmed-provider": "claude", "cnfirmed-key-claude": "test", ...storage },
    },
  );
  script.setCnSups([document.querySelector("sup")]);
  script.setClaimContexts([{ claim: CLAIM, context: CLAIM, section: null, links: [] }]);
  script.getStates().wiki[0] = { status: "done", candidates: [] };
  const text = () => script.drawSearched(0, script.stageStates(0), { wiki: null, books: null, web: null }).textContent as string;
  const saved = () => {
    for (let n = 0; n < script.storage.length; n++) {
      const k = script.storage.key(n)!;
      if (k.startsWith("cnfirmed:ia2:")) return JSON.parse(script.storage.getItem(k)!);
    }
    return {};
  };
  return { script, text, saved };
}

/** Answers the n-th full-text search with `reply(n)`; null is a network error. */
function archive(reply: (n: number) => unknown) {
  let n = 0;
  globalThis.fetch = (async (url: string) => {
    if (String(url).includes("/metadata/")) return Response.json({ metadata: {} });
    if (!String(url).includes("/page_production/")) return new Promise(() => {});
    const r = reply(n++);
    if (r === null) throw new TypeError("NetworkError when attempting to fetch resource.");
    return Response.json(r);
  }) as typeof fetch;
}

test("no book and failed searches: incomplete, not saved, no web search; Retry can still finish it", async () => {
  // Every search fails, or only the later ones.
  for (const fails of [() => true, (n: number) => n > 1]) {
    const { script, text, saved } = page();
    archive((n) => (fails(n) ? null : EMPTY));
    await script.runBooks(0);
    assert.equal(script.stageStates(0).books, "error");
    assert.match(text(), /Book search incomplete: \d+ search(es)? failed.*Retry/s);
    assert.doesNotMatch(text(), /No book matches/);
    assert.equal(script.claimStatus(0).kind, "error");
    script.persistArchive();
    assert.deepEqual(saved(), {});
    script.maybeAutoWeb(0);
    assert.equal(script.getStates().web[0], undefined);

    archive(() => EMPTY);
    await script.runBooks(0, true);
    assert.match(text(), /No book matches the claim/);
    assert.equal(script.claimStatus(0).kind, "nothing");
    assert.equal(saved()[0].status, "done");
    script.maybeAutoWeb(0);
    assert.equal(script.getStates().web[0].status, "running");
  }
});

test("books found beside failed searches are kept, with a note", async () => {
  const { script, saved } = page();
  // Both strictest queries fail, and so do their retries.
  archive((n) => (n > 3 ? SEARCH : null));
  // The check needs a model this test does not answer: only the search is run.
  void script.runBooks(0);
  while (script.getStates().archive[0].status === "running") await new Promise((r) => setTimeout(r, 1));
  const a = script.getStates().archive[0];
  assert.equal(a.status, "done");
  assert.ok(a.candidates.length > 0);
  assert.equal(saved()[0].candidates.length, a.candidates.length);
  a.check = { status: "done" };
  a.candidates.forEach((c: { check: unknown }) => { c.check = { verdict: "supports" }; });
  const { document } = parseHTML("<html><body><div></div></body></html>");
  const pad = document.querySelector("div")!;
  script.drawClaimView(pad, 0);
  assert.match(pad.textContent!, /\d books?: \d supports? it · \d search(es)? failed/);
});

test("an old saved \"no book\" that had failed searches is searched again", () => {
  const key = "cnfirmed:ia2:en:Eiffel_Tower:1";
  for (const [errors, kept] of [[["search failed: Failed to fetch"], false], [["planner: HTTP 500"], true], [[], true]] as const) {
    const { script } = page({ [key]: JSON.stringify({ 0: { status: "done", candidates: [], funnel: { errors } } }) });
    script.hydrateArchiveCache();
    assert.equal(0 in script.getStates().archive, kept, errors.join());
  }
});
