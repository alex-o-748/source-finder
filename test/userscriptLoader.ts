/**
 * Loads the shipped user script with browser globals stubbed, and hands back
 * its pure internals for the parity tests.
 *
 * The user script is standalone by design — it re-implements the pipeline in
 * the browser rather than importing `src/` — so the only thing keeping the two
 * in step is a test that runs the shipped file against the same fixtures the
 * TypeScript core is tested on. It is an IIFE guarded for a live MediaWiki
 * page, so it is loaded with just enough of `mw`, `window` and `document`
 * stubbed to get past the boot guards.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Every internal the parity tests call, by name. */
const EXPOSED = [
  "indexWikiArticle",
  "findWikiCandidates",
  "citationNeededOffsets",
  "findCitationTags",
  "stripWikitext",
  "refToSource",
  "iaClaimTerms",
  "buildArchiveQueries",
  "buildPhraseQueries",
  "iaKeyPhrases",
  "rankArchiveByUnits",
  "mergeArchiveRankings",
  "iaStreamText",
  "iaBestWindow",
  "parseArchiveHits",
  "rankArchiveHits",
  "toArchiveCandidate",
  "withRefUrl",
  "archiveDetailsOf",
  "iaSearchPhrase",
  "iaCollapseCopies",
  "iaSearchUrl",
  "findArchiveCandidates",
  "runBooks",
  "maybeAutoWeb",
  "hydrateArchiveCache",
  "persistArchive",
  "stageStates",
  "claimStatus",
  "drawSearched",
  "drawClaimView",
  "archivePassageSummary",
  "anchorsOf",
  "anchorScoreOf",
  "extractAllClaims",
  "loadWikiCorpus",
  "taggedSentenceRange",
  "callClaude",
  "callTavilyGptOss",
  "getProvider",
  "canSearchWeb",
  "checkArchiveCandidates",
  "archiveSourceContent",
  "toArchiveVerdict",
  "checkArchiveLeads",
  "workerReplyText",
  "workerRequestBody",
  "workerShouldRetry",
  "workerReplyContent",
  "callWorkerModel",
  "libSafeTerm",
  "libSafeQuery",
  "iaPhrase",
  "iaSearch",
  "archiveQueriesFor",
  "archiveNothingToSearch",
  "libJsonObjectIn",
  "libPlanPrompt",
  "libParsePlan",
  "libTellingTerms",
  "libPlanCoverage",
  "libPlanMatched",
  "libNameConcepts",
  "libBooksPrompt",
  "libParseBooks",
  "libCatalogueQuery",
  "iaCatalogueUrl",
  "parseCatalogueHits",
  "libShelfSearchable",
  "libShelfQueries",
  "rankPlannedHits",
  "libJudgePrompt",
  "libQuoteKey",
  "libQuoteInPassages",
  "libParseJudgement",
  "normaliseIsbn",
  "doiIn",
  "citoidQuery",
  "citoidParams",
  "citoidTemplate",
  "mergeParams",
  "completeCitation",
  "completeFromCitoid",
  "citoidHolder",
  "completeHeldCitation",
  "webItem",
  "writeStagedInsert",
  "takeStagedInsert",
  "taggedSentenceSpan",
  "removeTaggedSentence",
  "locateClaimText",
  "citationPointAfter",
  "replaceNthCitationNeeded",
  "wikiSamePrompt",
  "wikiParseSame",
  "checkSisterLeads",
  "wikiItem",
  "sisterOutcome",
  "wikiSourceText",
  "wikiParseSource",
  "checkSisterSource",
  "checkSisterSources",
  "tr",
  "trn",
  "trList",
  "wikiContent",
  "citationNeededTag",
  "lastSentenceOf",
  "splitSentences",
  "localRef",
  "refFor",
  "formatCitation",
  "formatArchiveCitation",
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type UserScriptModule = Record<string, (...args: any[]) => any> & {
  prompts: { plan: string; books: string; judge: string; wikiSame: string; wikiSource: string };
  /** The librarian's models with Hugging Face chosen in Settings, and with Lift Wing. */
  models: { planner: string | null; books: string | null; judge: string | null };
  liftWingModels: { planner: string | null; books: string | null; judge: string | null };
  citoidMaps: Record<string, Record<string, unknown>>;
  citoidTypeMap: Record<string, string>;
  limits: { plan: number; books: number; judge: number; booksEffort: string };
  setClaimContexts(value: unknown[]): void;
  setCnSups(value: unknown[]): void;
  /** What each search holds, by claim: the live objects. */
  getStates(): Record<"web" | "wiki" | "archive", Record<number, any>>;
  getClaimContexts(): { claim: string; context: string; section: string | null; links: string[] }[];
  storage: { getItem(k: string): string | null; setItem(k: string, v: string): void; length: number; key(n: number): string | null };
  /** The built-in message tables, by language. */
  messages: Record<string, Record<string, string | Record<string, string>>>;
  /** The panel's language, as the script chose it. */
  uiLang: string;
};

/**
 * A real page to run against, for the evaluation: a parsed DOM (the rendered
 * article) and the `fetch` the script's requests go through.
 */
export interface UserScriptEnv {
  document?: unknown;
  /** Globals on `window`, such as the script's model overrides or `cnfirmedArchiveFullText`. */
  window?: Record<string, unknown>;
  /** What localStorage holds when the script loads, such as `cnfirmed-open-model`. */
  storage?: Record<string, string>;
}

export function loadUserScript(
  overrides: Record<string, unknown> = {},
  env: UserScriptEnv = {},
): UserScriptModule {
  const src = readFileSync(join(root, "userscript/cnfirmed.js"), "utf8");
  const open = "(function () {";
  const body = src.slice(src.indexOf(open) + open.length, src.lastIndexOf("})();"));
  const exposed = `
    return {
      ${EXPOSED.map((name) => `${name}: ${name},`).join("\n      ")}
      prompts: { plan: LIB_PLAN_SYSTEM, books: LIB_BOOKS_SYSTEM, judge: LIB_JUDGE_SYSTEM, wikiSame: WIKI_SAME_SYSTEM, wikiSource: WIKI_SOURCE_SYSTEM },
      models: libModelsFor("hf"),
      liftWingModels: libModelsFor("liftwing"),
      citoidMaps: BUILTIN_CITOID_MAPS,
      citoidTypeMap: CITOID_TYPE_MAP,
      limits: { plan: LIB_PLAN_MAX_TOKENS, books: LIB_BOOKS_MAX_TOKENS, judge: LIB_JUDGE_MAX_TOKENS, booksEffort: LIB_BOOKS_EFFORT },
      setClaimContexts: function (v) { claimContexts = v; },
      setCnSups: function (v) { cnSups = v; },
      getStates: function () { return { web: state, wiki: wikiState, archive: archiveState }; },
      getClaimContexts: function () { return claimContexts; },
      storage: localStorage,
      messages: MESSAGES,
      uiLang: UI_LANG
    };`;

  const config: Record<string, unknown> = {
    wgNamespaceNumber: 0,
    wgAction: "view",
    wgServer: "//en.wikipedia.org",
    wgContentLanguage: "en",
    wgPageName: "Karsten_Point_Lighthouse",
    wgCurRevisionId: 1,
    wgArticlePath: "/wiki/$1",
    ...overrides,
  };
  const mw = {
    config: { get: (key: string) => config[key] },
    util: { addCSS() {}, addPortletLink() {}, addPortlet() {}, getUrl: (t: string) => `/wiki/${t}` },
    loader: { using: () => ({ then: () => ({ catch() {} }) }), getScript: () => Promise.resolve() },
  };
  const store = new Map<string, string>(Object.entries(env.storage ?? {}));
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    get length() { return store.size; },
    key: (n: number) => [...store.keys()][n] ?? null,
  };
  // The boot sequence is a jQuery ready callback; swallowing it leaves the
  // module's pure functions defined and nothing else running.
  const jquery = () => ({ appendTo() {}, on() {}, text() {}, css() {}, append() {} });
  const factory = new Function(
    "mw",
    "window",
    "document",
    "localStorage",
    "$",
    "OO",
    body + exposed,
  ) as (...args: unknown[]) => UserScriptModule;

  return factory(
    mw,
    { ...env.window },
    env.document ?? { addEventListener() {}, querySelectorAll: () => [] },
    localStorage,
    jquery,
    {},
  );
}
