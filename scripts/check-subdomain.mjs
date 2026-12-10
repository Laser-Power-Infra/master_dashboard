// Run: node scripts/check-subdomain.mjs   (Node 22+ strips the TypeScript types itself)
import assert from "node:assert/strict";
import { normalizeSubdomain, subdomainUrl } from "../lib/subdomain.ts";

const ok = {
  "exim.gmdalui.co.in": "exim.gmdalui.co.in",
  "  EXIM.GmDalui.co.in  ": "exim.gmdalui.co.in",
  "https://exim.gmdalui.co.in/": "exim.gmdalui.co.in",
  "http://a-b.example.com": "a-b.example.com",
  "exim.gmdalui.co.in.": "exim.gmdalui.co.in",
  "xn--bcher-kva.example.com": "xn--bcher-kva.example.com",
};
for (const [input, want] of Object.entries(ok)) assert.equal(normalizeSubdomain(input), want, input);

for (const empty of [undefined, null, "", "   ", "null", "NULL"]) assert.equal(normalizeSubdomain(empty), null, String(empty));

const bad = [
  "localhost", "exim", "192.168.1.190", "1.2.3.4", "exim.example.com:8080", "exim.example.com/path",
  "https://exim.example.com/a/b", "user@exim.example.com", "-bad.example.com", "bad-.example.com",
  "exim..example.com", ".example.com", "exim example.com", "exim.example.c", "exim.example.123",
  "javascript:alert(1)", "exim.example.com?x=1", "ex_im.example.com", "bücher.example.com",
  `${"a".repeat(64)}.example.com`, `${"a.".repeat(130)}com`,
];
for (const input of bad) assert.equal(normalizeSubdomain(input), null, input);

assert.equal(subdomainUrl("EXIM.gmdalui.co.in"), "https://exim.gmdalui.co.in");
assert.equal(subdomainUrl("nope"), null);
console.log(`ok: ${Object.keys(ok).length} valid, ${bad.length} rejected`);
