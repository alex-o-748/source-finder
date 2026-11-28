/**
 * Citation Hunt's snippet dump: one JSON object per line, gzipped, rewritten
 * after each of its rebuilds (about every four days per language), at
 * https://tools-static.wmflabs.org/citationhunt/citationhunt_<lang>.jsonl.gz
 *
 * Each line: {"id", "page_id", "title", "section", "snippet",
 * "oldest_template_date"}. `snippet` is the paragraph's HTML as Citation Hunt
 * shows it; `id` is Citation Hunt's snippet id (a hash of title + HTML).
 */

import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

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

/** The dump's bytes from a URL or a local path, gunzipped when they are gzip. */
export async function readDump(source: string): Promise<string> {
  let bytes: Buffer;
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source, { headers: { "user-agent": "CNfirmed hints (cnfirmed.toolforge.org)" } });
    if (!res.ok) throw new Error(`${source}: HTTP ${res.status}`);
    bytes = Buffer.from(await res.arrayBuffer());
  } else {
    bytes = await readFile(source);
  }
  return (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString("utf8");
}

/** One line of the dump, or null when it is not a usable snippet. */
export function parseSnippet(line: string): ChSnippet | null {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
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

/** The dump's snippets, and how many lines could not be read. */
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
