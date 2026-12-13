import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractClaims } from "../src/core/extractClaims.js";
import type { ArchiveCandidate } from "../src/core/types.js";
import { claimProse, htmlToText, matchClaims, textShowsClaim } from "../src/hints/match.js";
import { keptBooks, toBookHint, PIPELINE_VERSION, type PageHints } from "../src/hints/compute.js";
import { fileStore, memoryStore } from "../src/hints/store.js";
import { handleRequest } from "../src/hints/server.js";
import { upToDate } from "../src/hints/batch.js";

// The paragraph Citation Hunt showed for Mad (magazine), as wikitext and as
// rendered HTML (abridged to the parts that matter).
const WIKITEXT = `== Other satiric-comics magazines ==
In 1967, [[Marvel Comics]] produced the first of 13 issues of the comic book ''[[Not Brand Echh]]'', which parodied the company's own superhero titles as well as other publishers. Another publisher's comic was ''Trash'' (1978){{citation needed|date=December 2013}} featured a blurb on the debut cover reading, "We mess with ''Mad'' (p.&nbsp;21)".

== Film and television ==
''Mad'' has been criticized for its over-reliance on a core group of aging regulars throughout the 1970s and 1980s.{{cn|date=February 2022}}`;

const SNIPPET_HTML = `<p>In 1967, <a href="/wiki/Marvel_Comics">Marvel Comics</a> produced the first of 13 issues of the comic book <i><a href="/wiki/Not_Brand_Echh">Not Brand Echh</a></i>, which parodied the company&#39;s own superhero titles as well as other publishers. Another publisher&#39;s comic was <i>Trash</i> (1978)<sup class="superscript">[<i>citation needed</i>]</sup> featured a blurb on the debut cover reading, &quot;We mess with <i>Mad</i> (p.&nbsp;21)&quot;.</p>`;

test("claimProse drops wiki markup", () => {
  const [trash] = extractClaims(WIKITEXT);
  assert.equal(claimProse(trash.claim), "Another publisher's comic was Trash (1978)");
});

test("htmlToText decodes entities and drops tags", () => {
  assert.match(htmlToText(SNIPPET_HTML), /Another publisher's comic was Trash \(1978\)\[citation needed\]/);
});

test("a snippet matches the claim whose sentence it shows, and no other", () => {
  const claims = extractClaims(WIKITEXT).map((c) => ({ claim: claimProse(c.claim) }));
  const matched = matchClaims(claims, SNIPPET_HTML);
  assert.deepEqual(matched.map((c) => c.claim), ["Another publisher's comic was Trash (1978)"]);
});

test("a short claim must appear whole; a long one survives a small edit", () => {
  assert.equal(textShowsClaim("Mad has never been criticized", "Mad has been criticized"), false);
  const long = "Mad has been criticized for its over-reliance on a core group of aging regulars throughout the 1970s and 1980s";
  const edited = "Mad was criticized for its over-reliance on a core group of ageing regulars throughout the 1970s and 1980s.";
  assert.equal(textShowsClaim(edited, long), true);
  assert.equal(textShowsClaim("Mad was popular in the 1970s and 1980s.", long), false);
});

function candidate(over: Partial<ArchiveCandidate["evidence"]> & { title: string }): ArchiveCandidate {
  const viewerUrl = `https://archive.org/details/${over.identifier ?? "x"}?q=%22old%22`;
  return {
    url: `https://archive.org/details/${over.identifier ?? "x"}`,
    title: over.title,
    relevance: "",
    snippet: "",
    evidence: {
      origin: "internet-archive",
      identifier: over.identifier ?? "x",
      year: over.year ?? 2002,
      access: over.access ?? "borrow",
      passages: over.passages ?? [],
      score: over.score ?? 0.5,
      matchedAnchors: [],
      query: "",
      viewerUrl,
    },
    citation: {
      kind: "cite book",
      template: `{{cite book |title=${over.title} |url=${viewerUrl} |via=Internet Archive}}`,
      ref: `<ref>{{cite book |title=${over.title} |url=${viewerUrl} |via=Internet Archive}}</ref>`,
    },
  };
}

test("keptBooks keeps only checked books with a quote, supports first", () => {
  const books = [
    candidate({ title: "A", identifier: "a", score: 0.9 }),
    candidate({ title: "B", identifier: "b", score: 0.4 }),
    candidate({ title: "C", identifier: "c", score: 0.8 }),
    candidate({ title: "D", identifier: "d", score: 0.7 }),
  ];
  const kept = keptBooks(books, [
    { verdict: "partial", quote: "some words", reason: "" },
    { verdict: "supports", quote: "the words", reason: "" },
    { verdict: "unsupported", quote: "", reason: "" },
    { verdict: "supports", quote: "  ", reason: "" },
  ]);
  assert.deepEqual(kept.map((k) => k.candidate.title), ["B", "A"]);
});

test("a hint links to the book searched for the checked quote, in its citation too", () => {
  const c = candidate({ title: "The Official Overstreet Comic Book Price Guide", identifier: "officialoverstre00robe" });
  const hint = toBookHint(
    c,
    { verdict: "supports", quote: "TRASH Trash Publ. Co.: Mar, 1978 - No. 4, Oct, 1978", reason: "" },
    "Another publisher's comic was ''Trash'' (1978)",
    "Mad (magazine)",
  );
  assert.match(hint.url, /^https:\/\/archive\.org\/details\/officialoverstre00robe\?q=/);
  assert.notEqual(hint.url, c.evidence.viewerUrl);
  assert.ok(hint.cite.includes(hint.url), hint.cite);
  assert.ok(!hint.cite.includes(c.evidence.viewerUrl));
});

const PAGE: PageHints = {
  version: PIPELINE_VERSION,
  wiki: "en",
  pageId: 19399,
  title: "Mad (magazine)",
  revId: 1000,
  computedAt: "2026-11-24T00:00:00.000Z",
  claims: [
    {
      claim: "Another publisher's comic was Trash (1978)",
      section: "Other satiric-comics magazines",
      status: "checked",
      checked: 11,
      books: [
        {
          verdict: "supports",
          quote: "TRASH Trash Publ. Co.: Mar, 1978 - No. 4, Oct, 1978",
          title: "Official Overstreet comic book price guide",
          year: 2002,
          access: "borrow",
          url: "https://archive.org/details/officialoverstre00robe?q=x",
          identifier: "officialoverstre00robe",
          cite: "<ref>{{cite book}}</ref>",
        },
      ],
    },
    {
      claim: "Mad has been criticized for its over-reliance on a core group of aging regulars throughout the 1970s and 1980s.",
      section: "Film and television",
      status: "checked",
      checked: 7,
      books: [],
    },
  ],
};

test("the API returns the snippet's claim and its book", async () => {
  const store = memoryStore();
  await store.put(PAGE);
  const q = new URLSearchParams({ wiki: "en", page_id: "19399", text: SNIPPET_HTML });
  const r = await handleRequest("GET", `/v1/hints?${q}`, store);
  assert.equal(r.status, 200);
  const body = r.body as { claims: { claim: string; books: Record<string, unknown>[] }[] };
  assert.equal(body.claims.length, 1);
  assert.equal(body.claims[0].books[0].title, "Official Overstreet comic book price guide");
  assert.equal("identifier" in body.claims[0].books[0], false);
});

test("the API says when an article has not been checked, and rejects bad input", async () => {
  const store = memoryStore();
  assert.equal((await handleRequest("GET", "/v1/hints?wiki=en&page_id=1", store)).status, 404);
  assert.equal((await handleRequest("GET", "/v1/hints?wiki=en", store)).status, 400);
  assert.equal((await handleRequest("GET", "/v1/hints?wiki=../x&page_id=1", store)).status, 400);
  assert.equal((await handleRequest("POST", "/v1/hints?wiki=en&page_id=1", store)).status, 405);
});

test("without text, the API returns every claim of the article", async () => {
  const store = memoryStore();
  await store.put(PAGE);
  const r = await handleRequest("GET", "/v1/hints?wiki=en&page_id=19399", store);
  assert.equal((r.body as { claims: unknown[] }).claims.length, 2);
});

test("the file store round-trips a page and refuses unsafe keys", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hints-"));
  try {
    const store = fileStore(dir);
    assert.equal(await store.get("en", 19399), null);
    await store.put(PAGE);
    assert.deepEqual(await store.get("en", 19399), PAGE);
    await assert.rejects(store.get("../en", 1));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a page is recomputed after an edit, a pipeline change or a failed claim", () => {
  const input = { wiki: "en", pageId: 19399, title: "Mad (magazine)", revId: 1000, wikitext: "" };
  assert.equal(upToDate(PAGE, input), true);
  assert.equal(upToDate(PAGE, { ...input, revId: 1001 }), false);
  assert.equal(upToDate({ ...PAGE, version: PIPELINE_VERSION - 1 }, input), false);
  const failed = { ...PAGE, claims: [{ ...PAGE.claims[0], status: "error" as const }] };
  assert.equal(upToDate(failed, input), false);
  assert.equal(upToDate(null, input), false);
});

// --- Citation Hunt's dump -------------------------------------------------

import { gzipSync } from "node:zlib";
import { writeFile } from "node:fs/promises";
import { byPage, parseDump, readSnippets, sampler, type ChSnippet } from "../src/hints/snippets.js";
import { linkSnippets } from "../src/hints/batch.js";

const DUMP_LINES = [
  JSON.stringify({ id: "914c4d65", page_id: 19399, title: "Mad (magazine)", section: "Other_satiric-comics_magazines", snippet: SNIPPET_HTML, oldest_template_date: "2013-12-01 00:00:00" }),
  JSON.stringify({ id: "0badc0de", page_id: 19399, title: "Mad (magazine)", section: null, snippet: "<p>Something nobody tagged here.</p>", oldest_template_date: null }),
  "not json",
  JSON.stringify({ id: "abc", page_id: "x", snippet: "<p>no page</p>" }),
  JSON.stringify({ id: "12345678", page_id: 42, title: "Other", section: "", snippet: "<p>Other text.</p>", oldest_template_date: null }),
];

test("the dump is streamed gzipped or plain, and bad lines are counted, not fatal", async () => {
  const dir = await mkdtemp(join(tmpdir(), "chdump-"));
  try {
    const gz = join(dir, "citationhunt_en.jsonl.gz");
    const plain = join(dir, "citationhunt_en.jsonl");
    await writeFile(gz, gzipSync(DUMP_LINES.join("\n") + "\n"));
    await writeFile(plain, DUMP_LINES.join("\r\n")); // no final newline, CRLF
    for (const file of [gz, plain]) {
      const snippets: ChSnippet[] = [];
      const stats = await readSnippets(file, (s) => snippets.push(s));
      assert.equal(snippets.length, 3, file);
      assert.deepEqual(
        { read: stats.read, articles: stats.articles, skipped: stats.skipped, first: stats.firstSkipped?.trim() },
        { read: 3, articles: 2, skipped: 2, first: "not json" },
      );
      assert.equal(snippets[0].section, "Other_satiric-comics_magazines");
      assert.equal(snippets[2].section, null);
      assert.equal(snippets[2].id, "12345678");
      assert.deepEqual([...byPage(snippets).keys()], [19399, 42]);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a dump bigger than one string can hold is still read, line by line", async () => {
  // Many small gzip chunks, and a line split across them, in multi-byte UTF-8.
  const dir = await mkdtemp(join(tmpdir(), "chdump-"));
  try {
    const gz = join(dir, "big.jsonl.gz");
    const line = (i: number) => JSON.stringify({ id: `s${i}`, page_id: 1 + (i % 7), snippet: `<p>Ünïcödé ${"é".repeat(i % 50)} ${i}</p>` });
    await writeFile(gz, gzipSync(Array.from({ length: 20000 }, (_, i) => line(i)).join("\n")));
    let n = 0;
    let lastText = "";
    const stats = await readSnippets(gz, (s) => {
      n++;
      lastText = s.snippet;
    });
    assert.equal(n, 20000);
    assert.equal(stats.skipped, 0);
    assert.equal(stats.articles, 7);
    assert.match(lastText, /19999<\/p>$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the sampler keeps n items, the first n or a uniform random n", () => {
  const first = sampler<number>(3, false);
  for (let i = 0; i < 100; i++) first.add(i);
  assert.deepEqual(first.kept, [0, 1, 2]);
  const all = sampler<number>(undefined, true);
  for (let i = 0; i < 5; i++) all.add(i);
  assert.deepEqual(all.kept, [0, 1, 2, 3, 4]);
  // Each of 10 items should end up kept about 3/10 of the time.
  const counts = new Array(10).fill(0);
  for (let trial = 0; trial < 4000; trial++) {
    const r = sampler<number>(3, true);
    for (let i = 0; i < 10; i++) r.add(i);
    assert.equal(new Set(r.kept).size, 3);
    for (const x of r.kept) counts[x]++;
  }
  for (const c of counts) assert.ok(c > 1000 && c < 1400, `kept ${c} of 4000 times`);
});

test("each claim records the Citation Hunt snippets that show it", () => {
  const { snippets } = parseDump(DUMP_LINES.join("\n"));
  const page: PageHints = JSON.parse(JSON.stringify(PAGE));
  assert.equal(linkSnippets(page, byPage(snippets).get(19399)!), true);
  assert.deepEqual(page.claims[0].snippets, ["914c4d65"]);
  assert.deepEqual(page.claims[1].snippets, []);
  assert.equal(linkSnippets(page, byPage(snippets).get(19399)!), false, "nothing changes the second time");
});

test("the API finds a claim by snippet id, and falls back to the text", async () => {
  const store = memoryStore();
  const page: PageHints = JSON.parse(JSON.stringify(PAGE));
  page.claims[0].snippets = ["914c4d65"];
  await store.put(page);
  const byId = await handleRequest("GET", "/v1/hints?wiki=en&page_id=19399&snippet=914c4d65", store);
  assert.equal((byId.body as { claims: unknown[] }).claims.length, 1);
  const stale = await handleRequest("GET", "/v1/hints?wiki=en&page_id=19399&snippet=ffffffff", store);
  assert.equal((stale.body as { claims: unknown[] }).claims.length, 0);
  const q = new URLSearchParams({ wiki: "en", page_id: "19399", snippet: "ffffffff", text: SNIPPET_HTML });
  const fallback = await handleRequest("GET", `/v1/hints?${q}`, store);
  assert.equal((fallback.body as { claims: unknown[] }).claims.length, 1);
  assert.equal((await handleRequest("GET", "/v1/hints?wiki=en&page_id=19399&snippet=<x>", store)).status, 400);
});

// --- Only the claims Citation Hunt shows, reusing what is stored ------------

import { computePageHints } from "../src/hints/compute.js";

const MAD_PAGE = { wiki: "en", pageId: 19399, title: "Mad (magazine)", revId: 1000, wikitext: WIKITEXT };
const offline = async (): Promise<never> => {
  throw new Error("offline test");
};
const noModel = { chat: { chat: offline }, archive: { fullTextSearch: offline, metadata: offline, catalogue: offline } };

test("only the claims a snippet shows are kept, and stored ones are not searched again", async () => {
  const texts = [htmlToText(SNIPPET_HTML)];
  const { hints, computed } = await computePageHints(MAD_PAGE, noModel, {
    only: (prose) => texts.some((t) => textShowsClaim(t, prose)),
    reuse: PAGE,
  });
  assert.equal(computed, 0);
  assert.deepEqual(hints.claims.map((c) => c.claim), ["Another publisher's comic was Trash (1978)"]);
  assert.equal(hints.claims[0].books.length, 1);
  assert.equal(hints.computedAt, PAGE.computedAt);
});

test("a stored claim is not reused after an edit or a failure", async () => {
  const only = (prose: string) => prose.startsWith("Another publisher");
  const edited = await computePageHints({ ...MAD_PAGE, revId: 1001 }, noModel, { only, reuse: PAGE });
  assert.equal(edited.computed, 1);
  const failed = { ...PAGE, claims: [{ ...PAGE.claims[0], status: "error" as const }] };
  const retried = await computePageHints(MAD_PAGE, noModel, { only, reuse: failed });
  assert.equal(retried.computed, 1);
});

test("an entity in the claim's wikitext matches the character the snippet shows", () => {
  // List of military operations on the Eastern Front of World War II, in Citation Hunt's dump.
  const prose = claimProse("''[[Operation Hubertus|Hubertus]]'' (1942) {{flagicon|Germany|Nazi}} &mdash; attack against [[Stalingrad]]");
  assert.equal(prose, "Hubertus (1942) — attack against Stalingrad");
  const snippet = '<ul><li><i>Hubertus</i> (1942) <span><img alt="Germany"></span> — attack against Stalingrad<sup>[citation needed]</sup></li></ul>';
  assert.ok(textShowsClaim(htmlToText(snippet), prose));
  assert.equal(htmlToText("a&nbsp;&ndash;&#8212;&#x2014;&bogus;"), "a –——&bogus;");
});
