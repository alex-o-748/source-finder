/**
 * The user script's interface text, for translators.
 *
 *   npm run messages -- pl
 *
 * prints a `pl` table to paste into MESSAGES in userscript/cnfirmed.js: every
 * string the panel shows, keyed by its English text, with the translation the
 * table already has, or '' where it has none. Counted strings get one form per
 * plural category of the language (Polish: one, few, many, other).
 *
 * The keys are read from the script's tr() and trn() calls, so a string only
 * shows up here once it goes through one of them.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export interface Message {
  /** The English text, and the table key. */
  key: string;
  /** For trn(): the English plural, beside the singular in `key`. */
  plural?: string;
}

const LITERAL = String.raw`'(?:[^'\\\n]|\\.)*'`;
const JOINED = String.raw`${LITERAL}(?:\s*\+\s*${LITERAL})*`;
// tr(<text>) and trn(<one>, <other>, …): the text is string literals, joined
// with + where a line would be too long.
const CALL = new RegExp(String.raw`(?<![\w.$])(trn?)\(\s*(${JOINED})(?:\s*,\s*(${JOINED}))?`, "g");

function unquote(joined: string): string {
  const parts = joined.match(new RegExp(LITERAL, "g")) ?? [];
  return parts
    .map((p) => p.slice(1, -1).replace(/\\(.)/g, (_m, c: string) => (c === "n" ? "\n" : c)))
    .join("");
}

// The script without its whole-line comments, which show tr() in examples.
function code(src: string): string {
  return src.replace(/^\s*\/\/.*$/gm, "");
}

/** Every tr()/trn() call with literal text, in order of appearance, repeats included. */
function calls(src: string): RegExpMatchArray[] {
  return [...code(src).matchAll(CALL)];
}

/** Every tr()/trn() key in the script, once each, in order of appearance. */
export function extractMessages(src: string): Message[] {
  const out = new Map<string, Message>();
  for (const m of calls(src)) {
    const key = unquote(m[2]);
    if (out.has(key)) continue;
    if (m[1] === "trn") {
      if (!m[3]) throw new Error(`trn() without a literal plural: ${key}`);
      out.set(key, { key, plural: unquote(m[3]) });
    } else {
      out.set(key, { key });
    }
  }
  return [...out.values()];
}

/**
 * Calls whose text is not a literal: a translator never sees those, so the
 * script should have none. Each is the start of the line it is on.
 */
export function callsWithoutLiteral(src: string): string[] {
  const body = code(src);
  const literal = new Set(calls(src).map((m) => m.index));
  const out: string[] = [];
  for (const m of body.matchAll(/(?<![\w.$])trn?\(/g)) {
    if (literal.has(m.index)) continue;
    if (/function\s+$/.test(body.slice(Math.max(0, m.index! - 12), m.index))) continue;
    const lineStart = body.lastIndexOf("\n", m.index) + 1;
    out.push(body.slice(lineStart, body.indexOf("\n", m.index)).trim());
  }
  return out;
}

/** The {names} in a message. */
export function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
}

export function scriptSource(): string {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  return readFileSync(join(root, "userscript/cnfirmed.js"), "utf8");
}

function quote(text: string): string {
  return "'" + text.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n") + "'";
}

/** A table for `lang`, as JavaScript to paste into MESSAGES. */
export function tableFor(
  lang: string,
  messages: Message[],
  existing: Record<string, string | Record<string, string>> = {},
): string {
  const order = ["zero", "one", "two", "few", "many", "other"];
  const categories = [...new Intl.PluralRules(lang).resolvedOptions().pluralCategories]
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const lines = messages.map((m) => {
    const have = existing[m.key];
    if (!m.plural) {
      return `    ${quote(m.key)}: ${quote(typeof have === "string" ? have : "")},`;
    }
    const forms = categories.map((c) => {
      const v = typeof have === "object" && have ? have[c] ?? "" : typeof have === "string" ? have : "";
      return `${c}: ${quote(v)}`;
    });
    return `    // English: ${quote(m.key)} / ${quote(m.plural)}\n    ${quote(m.key)}: { ${forms.join(", ")} },`;
  });
  return `  ${lang}: {\n${lines.join("\n")}\n  }`;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const lang = process.argv[2];
  if (!lang) {
    console.error("usage: npm run messages -- <language code>   (e.g. pl)");
    process.exit(2);
  }
  const { loadUserScript } = await import("../test/userscriptLoader.js");
  const existing = loadUserScript().messages[lang] ?? {};
  const messages = extractMessages(scriptSource());
  const missing = messages.filter((m) => !existing[m.key]).length;
  console.log(tableFor(lang, messages, existing));
  console.error(`${messages.length} strings, ${missing} without a ${lang} translation`);
}
