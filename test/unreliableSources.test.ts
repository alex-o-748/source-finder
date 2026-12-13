import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { UNRELIABLE_DOMAINS, isUnreliableSource } from "../src/policy/unreliable_sources.ts";

test("Wikipedia mirrors are blocked, including subdomains", () => {
  assert.ok(isUnreliableSource("https://en.numista.com/catalogue/ruler.php?id=6391"));
  assert.ok(isUnreliableSource("https://numista.com/"));
  assert.ok(!isUnreliableSource("https://notnumista.com/"));
});

test("user script blocklist mirrors the CLI blocklist", () => {
  const src = readFileSync(new URL("../userscript/cnfirmed.js", import.meta.url), "utf8");
  const m = src.match(/var UNRELIABLE_DOMAINS = \[([\s\S]*?)\];/);
  assert.ok(m, "UNRELIABLE_DOMAINS not found in user script");
  const script = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
  const cli = UNRELIABLE_DOMAINS.map((d) => d.toLowerCase()).sort();
  assert.deepEqual(script, cli);
});
