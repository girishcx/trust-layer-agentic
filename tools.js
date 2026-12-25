// Requirements 3 and 4 (see core.js): at least 3 custom tools, each with a clear name, a described schema and a helpful error message.
// Three tools the LLM cannot do alone. Each returns a JSON string: {result...} or {error: "helpful message"}.
const dns = require("dns").promises;

const ok = (o) => JSON.stringify(o);
const fail = (m) => JSON.stringify({ error: m });
const strip = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&amp;|&#x27;|&quot;/g, " ").replace(/\s+/g, " ").trim();

// Schemas are shown to the LLM in the system prompt and used to check arguments before running a tool.
const SCHEMAS = {
  calculate: { description: 'Evaluate a math expression (discounts, price gaps, percentages). Example: calculate("(999-799)/999*100"). math.* is available.', args: { expression: "string" } },
  fetch_url: { description: 'Download a web page and return its first 3000 characters of text. Use it to verify a claim at its source or to read a competitor\'s product page. Example: fetch_url("https://en.wikipedia.org/wiki/Great_Wall_of_China")', args: { url: "string" } },
  check_domain: { description: 'Check a site\'s domain for trust signals: https, DNS resolves, punycode/lookalike tricks, risky TLD, brand name used on a different domain. Example: check_domain("https://cheap-deals-shop.test/sony-xm5")', args: { url: "string" } },
};

async function calculate({ expression }) {
  try {
    const math = Math; // exposed as `math`, matching code5.py
    const result = new Function("math", `"use strict"; return (${expression});`)(math);
    if (typeof result !== "number" || !Number.isFinite(result)) return fail(`"${expression}" did not produce a number (got ${result}). Use plain arithmetic, e.g. "(999-799)/999*100".`);
    return ok({ result });
  } catch (e) {
    return fail(`Could not evaluate "${expression}": ${e.message}. Use only numbers, + - * / ** and math.sqrt/exp/log.`);
  }
}

async function fetch_url({ url }) {
  let u;
  try { u = new URL(url); } catch { return fail(`"${url}" is not a valid URL. Include the scheme, e.g. https://example.com/page.`); }
  if (!/^https?:$/.test(u.protocol)) return fail(`Only http(s) URLs are supported, got ${u.protocol}`);
  try {
    const res = await fetch(u, { signal: AbortSignal.timeout(10000), headers: { "user-agent": "Mozilla/5.0 TrustLayer" } });
    if (!res.ok) return fail(`${u.host} answered HTTP ${res.status}. Try a different URL or source.`);
    return ok({ url: res.url, text: strip(await res.text()).slice(0, 3000) });
  } catch (e) {
    return fail(`Could not fetch ${u.host}: ${e.cause?.code || e.message}. The site may be down or blocking bots; try another source.`);
  }
}

const RISKY_TLD = /\.(tk|ml|ga|cf|gq|xyz|top|click|work|zip|test)$/i;
const BRANDS = ["apple", "sony", "samsung", "amazon", "google", "microsoft", "nike", "paypal", "flipkart"];

async function check_domain({ url }) {
  let u;
  try { u = new URL(url); } catch { return fail(`"${url}" is not a valid URL. Include the scheme, e.g. https://example.com.`); }
  const host = u.hostname.toLowerCase(), flags = [];
  if (u.protocol !== "https:") flags.push("not served over https");
  if (host.includes("xn--")) flags.push("punycode hostname (possible lookalike characters)");
  if (RISKY_TLD.test(host)) flags.push(`risky or throwaway TLD (${host.split(".").pop()})`);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) flags.push("raw IP address instead of a domain");
  if (host.split(".").length > 4) flags.push("unusually many subdomains");
  const root = host.split(".").slice(-2)[0];
  for (const b of BRANDS) if (host.includes(b) && root !== b) flags.push(`contains brand "${b}" but is not the official ${b} domain`);
  let resolves = true;
  try { await dns.lookup(host); } catch { resolves = false; flags.push("domain does not resolve in DNS"); }
  return ok({ host, resolves, flags, verdict: flags.length === 0 ? "no red flags" : `${flags.length} red flag(s)` });
}

const tools = { calculate, fetch_url, check_domain };

// Runs one tool call; never throws. Unknown tool or bad arguments come back as an error the LLM can read and fix.
async function runTool(name, args) {
  if (!tools[name]) return fail(`Unknown tool: ${name}. Available: ${Object.keys(tools).join(", ")}`);
  const want = SCHEMAS[name].args;
  for (const [k, t] of Object.entries(want)) {
    if (typeof (args || {})[k] !== t) return fail(`Bad arguments for ${name}: "${k}" must be a ${t}. Expected ${JSON.stringify(want)}, got ${JSON.stringify(args)}`);
  }
  try { return await tools[name](args); } catch (e) { return fail(`${name} crashed: ${e.message}`); }
}

module.exports = { SCHEMAS, runTool };
