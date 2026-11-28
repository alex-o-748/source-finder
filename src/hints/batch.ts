#!/usr/bin/env node
/**
 * The batch job: computes hints for articles and stores them for the API.
 *
 *   node dist/hints/batch.js --citationhunt --limit 10 --random
 *   node dist/hints/batch.js --snippets citationhunt_en.jsonl.gz
 *   node dist/hints/batch.js --title "Mad (magazine)"
 *   node dist/hints/batch.js --titles pilot.txt
 *   node dist/hints/batch.js --search 'incategory:"All articles with unsourced statements" articletopic:military-and-warfare' --limit 50 --random
 *
 * `--citationhunt` reads Citation Hunt's snippet dump (src/hints/snippets.ts)
 * and computes only the claims its snippets show (`--limit` counts snippets),
 * recording which snippet ids each claim belongs to, so the API can be asked
 * by snippet id. With titles or a search, every claim in the article is.
 *
 * A claim already stored at the article's current revision, by the same
 * pipeline version and without an error, is kept, not searched again
 * (`--force` recomputes it); snippet ids are brought up to date regardless.
 * Articles run one after another: the Internet Archive and the model provider
 * are shared services, and each claim takes a minute or so anyway.
 */

import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { mwApi } from "../core/mediawiki.js";
import { defaultChatClient } from "./chat.js";
import { computePageHints, PIPELINE_VERSION, type PageHints, type PageInput } from "./compute.js";
import { htmlToText, textShowsClaim } from "./match.js";
import { byPage, CITATION_HUNT_DUMP, readSnippets, sampler, type ChSnippet } from "./snippets.js";
import { defaultHintsDir, fileStore, type HintStore } from "./store.js";

interface RevisionsResponse {
  query?: {
    pages?: {
      pageid?: number;
      title: string;
      missing?: boolean;
      revisions?: { revid: number; slots?: { main?: { content?: string } } }[];
    }[];
  };
}

/** The article's current wikitext, with the page and revision ids the store is keyed on. */
export async function fetchPage(wiki: string, which: string | number): Promise<PageInput | null> {
  const data = await mwApi<RevisionsResponse>(wiki, {
    action: "query",
    prop: "revisions",
    rvprop: "ids|content",
    rvslots: "main",
    redirects: "1",
    ...(typeof which === "number" ? { pageids: String(which) } : { titles: which }),
  });
  const page = data.query?.pages?.[0];
  const rev = page?.revisions?.[0];
  const wikitext = rev?.slots?.main?.content;
  if (!page || page.missing || !page.pageid || !rev || typeof wikitext !== "string") return null;
  return { wiki, pageId: page.pageid, title: page.title, revId: rev.revid, wikitext };
}

interface SearchResponse {
  query?: { search?: { title: string }[] };
  continue?: { sroffset?: number };
}

/** Article titles for a CirrusSearch query (e.g. `incategory:… articletopic:…`). */
export async function searchTitles(wiki: string, query: string, limit: number, random = false): Promise<string[]> {
  const titles: string[] = [];
  let offset = 0;
  while (titles.length < limit) {
    const data = await mwApi<SearchResponse>(wiki, {
      action: "query",
      list: "search",
      srsearch: query,
      srnamespace: "0",
      srlimit: String(Math.min(500, limit - titles.length)),
      srinfo: "",
      srprop: "",
      ...(random ? { srsort: "random" } : { sroffset: String(offset) }),
    });
    const found = data.query?.search?.map((r) => r.title) ?? [];
    for (const t of found) if (!titles.includes(t)) titles.push(t);
    if (random || !found.length || data.continue?.sroffset === undefined) break;
    offset = data.continue.sroffset;
  }
  return titles.slice(0, limit);
}

/** Whether a stored page can be kept as it is. */
export function upToDate(stored: PageHints | null, page: PageInput): boolean {
  return (
    !!stored &&
    stored.version === PIPELINE_VERSION &&
    stored.revId === page.revId &&
    stored.claims.every((c) => c.status !== "error")
  );
}

/**
 * Records, on each claim, the ids of Citation Hunt's snippets that show it.
 * Returns whether anything changed.
 */
export function linkSnippets(hints: PageHints, snippets: ChSnippet[]): boolean {
  const texts = snippets.map((s) => ({ id: s.id, text: htmlToText(s.snippet) }));
  let changed = false;
  for (const c of hints.claims) {
    const ids = texts.filter((t) => textShowsClaim(t.text, c.claim)).map((t) => t.id);
    if (JSON.stringify(ids) !== JSON.stringify(c.snippets)) changed = true;
    c.snippets = ids;
  }
  return changed;
}

/** An article to compute: by title, or by page id with Citation Hunt's snippets for it. */
export interface Target {
  title?: string;
  pageId?: number;
  snippets?: ChSnippet[];
}

export async function runBatch(
  targets: Target[],
  opts: { wiki: string; store: HintStore; force?: boolean; log?: (line: string) => void },
): Promise<{ computed: number; skipped: number; missing: number; books: number; snippets: number }> {
  const log = opts.log ?? ((l: string) => console.log(l));
  const { client, via } = defaultChatClient();
  log(`${targets.length} article(s) on ${opts.wiki}; models through ${via}`);
  const totals = { computed: 0, skipped: 0, missing: 0, books: 0, snippets: 0 };
  for (const [i, t] of targets.entries()) {
    const name = t.title || t.snippets?.[0]?.title || `page ${t.pageId}`;
    const head = `[${i + 1}/${targets.length}] ${name}`;
    let page: PageInput | null;
    try {
      page = await fetchPage(opts.wiki, t.pageId ?? t.title!);
    } catch (err) {
      log(`${head}: could not fetch (${(err as Error).message})`);
      totals.missing++;
      continue;
    }
    if (!page) {
      log(`${head}: no such article`);
      totals.missing++;
      continue;
    }
    const stored = await opts.store.get(page.wiki, page.pageId);
    const texts = t.snippets?.map((sn) => htmlToText(sn.snippet));
    const started = Date.now();
    const { hints, computed } = await computePageHints(
      page,
      {
        chat: client,
        onClaim: (done, total, c) => {
          const what =
            c.status === "error"
              ? `failed: ${c.error}`
              : c.status === "no_leads"
                ? "no books to check"
                : c.books.length
                  ? `${c.books[0].verdict}: ${c.books[0].title} — "${c.books[0].quote}"`
                  : `${c.checked} checked, none states it`;
          log(`${head} claim ${done}/${total}: ${what}`);
        },
      },
      {
        ...(texts && { only: (prose: string) => texts.some((text) => textShowsClaim(text, prose)) }),
        reuse: opts.force ? null : stored,
      },
    );
    const linked = t.snippets ? linkSnippets(hints, t.snippets) : false;
    if (t.snippets) {
      const ids = new Set(hints.claims.flatMap((c) => c.snippets ?? []));
      const unmatched = t.snippets.filter((sn) => !ids.has(sn.id));
      totals.snippets += t.snippets.length - unmatched.length;
      if (unmatched.length) log(`${head}: ${unmatched.length} of ${t.snippets.length} snippet(s) match no claim`);
    }
    if (!computed && stored && hints.claims.length === stored.claims.length) {
      if (linked) await opts.store.put(hints);
      log(`${head}: up to date`);
      totals.skipped++;
      continue;
    }
    await opts.store.put(hints);
    const books = hints.claims.filter((c) => c.books.length).length;
    totals.computed++;
    totals.books += books;
    log(
      `${head}: ${hints.claims.length} claim(s), ${books} with a book, ` +
        `${Math.round((Date.now() - started) / 1000)} s`,
    );
  }
  log(
    `done: ${totals.computed} computed, ${totals.skipped} up to date, ${totals.missing} not found; ` +
      `${totals.books} claim(s) with a book` +
      (totals.snippets ? `; ${totals.snippets} Citation Hunt snippet(s) linked` : ""),
  );
  return totals;
}

/** Shuffled copy (Fisher–Yates). */
function shuffle<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      wiki: { type: "string", default: "en" },
      title: { type: "string", multiple: true },
      titles: { type: "string" },
      search: { type: "string" },
      snippets: { type: "string" },
      citationhunt: { type: "boolean", default: false },
      limit: { type: "string" },
      random: { type: "boolean", default: false },
      dir: { type: "string" },
      force: { type: "boolean", default: false },
    },
  });
  const wiki = values.wiki!;
  const limit = values.limit ? Number(values.limit) : undefined;
  const targets: Target[] = (values.title ?? []).map((title) => ({ title }));
  if (values.titles) {
    const lines = (await readFile(values.titles, "utf8")).split("\n").map((l) => l.trim());
    targets.push(...lines.filter((l) => l && !l.startsWith("#")).map((title) => ({ title })));
  }
  if (values.search) {
    const found = await searchTitles(wiki, values.search, limit ?? 20, values.random);
    console.log(`search ${JSON.stringify(values.search)}: ${found.length} article(s)`);
    targets.push(...found.map((title) => ({ title })));
  }
  const dump = values.snippets ?? (values.citationhunt ? CITATION_HUNT_DUMP(wiki) : undefined);
  if (dump) {
    // --limit counts snippets: that many, at random with --random, grouped by
    // article. The dump is streamed; only the chosen snippets are kept.
    const pick = sampler<ChSnippet>(limit, values.random!);
    console.log(`reading ${dump}`);
    const stats = await readSnippets(dump, (s) => pick.add(s));
    console.log(
      `${dump}: ${stats.read} snippet(s) in ${stats.articles} article(s)` +
        (stats.skipped ? `, ${stats.skipped} line(s) unreadable; the first: ${stats.firstSkipped}` : ""),
    );
    const chosen = values.random ? shuffle(pick.kept) : pick.kept;
    const picked = [...byPage(chosen)].map(([pageId, list]) => ({ pageId, snippets: list }));
    if (limit) console.log(`${chosen.length} snippet(s) chosen, in ${picked.length} article(s)`);
    targets.push(...picked);
  }
  if (!targets.length) {
    console.error(`arguments received: ${JSON.stringify(process.argv.slice(2))}`);
    console.error("Nothing to do: give --citationhunt, --snippets <file|url>, --title, --titles <file> or --search <query>.");
    process.exit(2);
  }
  const dir = values.dir ?? defaultHintsDir();
  console.log(`storing in ${dir}`);
  await runBatch(targets, { wiki, store: fileStore(dir), force: values.force });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
