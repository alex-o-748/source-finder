/**
 * Citation Hunt's snippet dump: one JSON object per line, gzipped, rewritten
 * after each of its rebuilds (about every four days per language), at
 * https://tools-static.wmflabs.org/citationhunt/citationhunt_<lang>.jsonl.gz
 *
 * Each line: {"id", "page_id", "title", "section", "snippet",
 * "oldest_template_date"}. `snippet` is the paragraph's HTML as Citation Hunt
 * shows it; `id` is Citation Hunt's snippet id (a hash of title + HTML).
 *
 * The English dump is about 170 MB gzipped and 700 MB unzipped: more than one
 * JavaScript string can hold (512 MB), and more than a Toolforge job's
 * default memory. So it is read as a stream, a line at a time, never whole.
 */

import { createReadStream } from "node:fs";
import { Readable, pipeline } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { StringDecoder } from "node:string_decoder";
import { createGunzip } from "node:zlib";

export interface ChSnippet {
  id: string;
  pageId: number;
  title: string;
  section: string | null;
  /** The snippet's HTML. */
  snippet: string;
  oldestTemplateDate: string | null;
}

export const CITATION_HUNT_DUMP = (lang: string) =>
  `https://tools-static.wmflabs.org/citationhunt/citationhunt_${lang}.jsonl.gz`;

/** The dump's bytes from a URL or a local path, as they arrive. */
async function openBytes(source: string): Promise<Readable> {
  if (!/^https?:\/\//i.test(source)) return createReadStream(source);
  const res = await fetch(source, { headers: { "user-agent": "CNfirmed hints (cnfirmed.toolforge.org)" } });
  if (!res.ok || !res.body) throw new Error(`${source}: HTTP ${res.status}`);
  return Readable.fromWeb(res.body as WebReadableStream<Uint8Array>);
}

/** The bytes, gunzipped when they start with gzip's magic number. */
async function* maybeGunzip(bytes: Readable): AsyncGenerator<Buffer> {
  const it = bytes[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  const first = await it.next();
  if (first.done) return;
  async function* all(): AsyncGenerator<Buffer> {
    yield first.value;
    for (let n = await it.next(); !n.done; n = await it.next()) yield n.value;
  }
  if (first.value[0] !== 0x1f || first.value[1] !== 0x8b) {
    yield* all();
    return;
  }
  // pipeline() destroys the gunzip stream on a read or inflate error, so iterating it throws.
  yield* pipeline(Readable.from(all()), createGunzip(), () => {}) as AsyncIterable<Buffer>;
}

/** The dump's lines, one at a time, without its line breaks. */
export async function* dumpLines(source: string): AsyncGenerator<string> {
  const decoder = new StringDecoder("utf8");
  let rest = "";
  for await (const chunk of maybeGunzip(await openBytes(source))) {
    const lines = (rest + decoder.write(chunk)).split("\n");
    rest = lines.pop()!;
    yield* lines;
  }
  rest += decoder.end();
  if (rest) yield rest;
}

/** One line of the dump, or null when it is not a usable snippet. */
export function parseSnippet(line: string): ChSnippet | null {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  if (!o || typeof o !== "object") return null;
  const pageId = Number(o.page_id ?? o.article_id);
  const id = o.id;
  const snippet = o.snippet;
  if (typeof id !== "string" || !id || !Number.isSafeInteger(pageId) || pageId <= 0) return null;
  if (typeof snippet !== "string" || !snippet) return null;
  return {
    id,
    pageId,
    title: typeof o.title === "string" ? o.title : "",
    section: typeof o.section === "string" && o.section ? o.section : null,
    snippet,
    oldestTemplateDate: typeof o.oldest_template_date === "string" ? o.oldest_template_date : null,
  };
}

export interface DumpStats {
  /** Usable snippets. */
  read: number;
  /** Distinct articles among them. */
  articles: number;
  /** Non-blank lines that were not a usable snippet. */
  skipped: number;
  /** The first such line (cut to 300 characters), to see what went wrong. */
  firstSkipped?: string;
}

/** Reads the dump a line at a time, handing each usable snippet to `onSnippet`. */
export async function readSnippets(source: string, onSnippet: (s: ChSnippet) => void): Promise<DumpStats> {
  return countSnippets(dumpLines(source), onSnippet);
}

/** The same, over lines already in hand (a string's, in tests). */
export async function countSnippets(
  lines: AsyncIterable<string> | Iterable<string>,
  onSnippet: (s: ChSnippet) => void,
): Promise<DumpStats> {
  const pages = new Set<number>();
  const stats: DumpStats = { read: 0, articles: 0, skipped: 0 };
  for await (const line of lines) {
    if (!line.trim()) continue;
    const s = parseSnippet(line);
    if (!s) {
      stats.skipped++;
      stats.firstSkipped ??= line.slice(0, 300);
      continue;
    }
    stats.read++;
    pages.add(s.pageId);
    onSnippet(s);
  }
  stats.articles = pages.size;
  return stats;
}

/** The snippets in a dump's text, and how many lines could not be read. For small dumps and tests. */
export function parseDump(text: string): { snippets: ChSnippet[]; skipped: number } {
  const snippets: ChSnippet[] = [];
  let skipped = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const s = parseSnippet(line);
    if (s) snippets.push(s);
    else skipped++;
  }
  return { snippets, skipped };
}

/**
 * Keeps `n` items chosen uniformly at random from a stream of unknown length
 * (reservoir sampling), or the first `n` when `random` is false, or all of
 * them when `n` is undefined.
 */
export function sampler<T>(n: number | undefined, random: boolean, rand: () => number = Math.random) {
  const kept: T[] = [];
  let seen = 0;
  return {
    add(x: T): void {
      seen++;
      if (n === undefined || kept.length < n) kept.push(x);
      else if (random) {
        const j = Math.floor(rand() * seen);
        if (j < n) kept[j] = x;
      }
    },
    kept,
  };
}

/** Snippets grouped by article, in the dump's order. */
export function byPage(snippets: ChSnippet[]): Map<number, ChSnippet[]> {
  const pages = new Map<number, ChSnippet[]>();
  for (const s of snippets) {
    const list = pages.get(s.pageId);
    if (list) list.push(s);
    else pages.set(s.pageId, [s]);
  }
  return pages;
}
