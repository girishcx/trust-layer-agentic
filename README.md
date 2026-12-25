# Trust Layer (Agentic)

Chrome extension that checks whether a page can be trusted and is a good buy. Unlike the one-shot version, an agent loop (ported from `code5.py`) calls the LLM repeatedly: each query carries the whole history (query, LLM reply, tool call, tool result, ...) until the LLM returns a final answer. It uses your Claude Code login through a local bridge, so no API key is needed.

## Why an agent
An LLM alone would guess at prices, claims and domains. These tools give it facts:

| Tool | Args | Does |
|---|---|---|
| `calculate` | `expression` | Exact math: discounts, price gaps, percentages |
| `fetch_url` | `url` | Downloads a page so claims and competitor prices are checked at the source |
| `check_domain` | `url` | https, DNS, punycode, risky TLD, brand-on-wrong-domain red flags |

Every tool returns JSON; failures return `{"error": "..."}` with a message the LLM can act on (unknown tool, bad arguments, unreachable site). The final answer must match `SCAN_SCHEMA`; if not, the errors go back to the LLM and the loop continues (max 12 iterations).

## Assignment requirements (Chrome Agentic AI Plugin)
| Requirement | Where |
|---|---|
| Call the LLM in a loop; each query carries all past interaction | `core.js` `runScan`: history rebuilt into the prompt every iteration |
| Show the reasoning chain (each tool call and result) | `core.js` `step()` lines, streamed by `bridge.js` into the panel (`content.js`) |
| At least 3 custom tools | `tools.js`: `calculate`, `fetch_url`, `check_domain` |
| Clear name, described schema, helpful error message per tool | `tools.js` `SCHEMAS` and `runTool` |
| Keep it very simple | One loop, one tools file, no dependencies |

## What happens when you click Scan
1. `content.js` extracts the page text and any product (name, price) and sends it to `background.js`.
2. `background.js` builds the prompt (`prompts.js`) and POSTs it to the local bridge (`bridge.js`, port 8787).
3. `core.js` runs the agent loop. Each iteration sends the whole history to `claude -p` and the model replies with one JSON object:
   - a tool call, `{"thought", "tool_name", "tool_arguments"}`: `tools.js` runs it and the result is appended to the history, or
   - a final `{"answer": {...}}`: it is checked against `SCAN_SCHEMA`. If invalid, the errors are appended and the loop continues.
4. Every think / call / result line streams back through the bridge into the panel, so you watch the reasoning live.
5. The valid answer is rendered: trust score, highlighted claims (green verified, red contradicted, yellow unsourced), mismatch warning, and the deal verdict with offers.

The loop stops after 12 iterations. On the last two, the agent is told to answer with what it has and to say what it could not verify.

### Example log (real run, Sony WH-1000XM5 product page)
```
[1] think: Start by checking the domain trust signals of the page's URL.
    call: check_domain({"url":"https://electronics.sony.com/audio/headphones/headband/p/wh1000xm5-b"})
    result: {"host":"electronics.sony.com","resolves":true,"flags":[],"verdict":"no red flags"}
[2] think: Compute the claimed discount from the listed prices ($399.99 original, $198.00 sale).
    call: calculate({"expression":"(399.99-198.00)/399.99*100"})
    result: {"result":50.49876246906173}
[3] think: Best Buy first, to compare prices.
    call: fetch_url({"url":"https://www.bestbuy.com/..."})
    result: {"error":"Could not fetch www.bestbuy.com: The operation was aborted due to timeout. ... try another source."}
[4] think: Best Buy timed out, so try another store.
    call: fetch_url({"url":"https://www.walmart.com/search?q=sony+wh-1000xm5"})
    result: {"url":"...","text":"... $298.00 ..."}
[5] final answer  -> deal: buy-now, Sony $198 is 33.6% below Walmart's $298; Amazon, Best Buy and B&H prices could not be fetched
```
Tool errors (404, 403, timeout, bad arguments) are returned to the model as `{"error": ...}`, and it picks another source instead of failing. Typical cost is about $0.20 and 1 to 2 minutes per scan on Sonnet. Sites that block bots or render with JavaScript return little text.

## Run
1. `node bridge.js` (needs the `claude` CLI logged in).
2. Load this folder at `chrome://extensions` (Developer mode, Load unpacked).
3. Open a page and click the Trust Layer icon, then Scan. The panel shows each think / call / result step live, then the verdict.

## Live logs
`node bridge.js` prints each scan's think / call / result steps to its terminal and saves the full conversation (query, LLM replies, tool calls and results, final answer) to `logs/live/<time>-<host>.md`.

## Example logs
Full LLM conversations (replies, tool calls, tool results) for four examples, with the tools used in each, are in [logs/](logs/README.md). Regenerate with `node demo.js sonnet`.

## Eval
`node eval.js haiku sonnet` runs the baseline tasks.

## Examples and the tools the agent used
Full conversations are in [logs/](logs/README.md) (model `claude-sonnet-5-5`; page text fixed in `demo.js`, tools fetch live sites).

| Example | Tools used | Outcome |
|---|---|---|
| Sony product page ($198, was $399.99) | `check_domain` x1, `calculate` x1, `fetch_url` x6 | Score 68, deal `wait`. `calculate` confirmed the 50.5% discount; Best Buy, B&H and Walmart blocked or timed out, so the price stayed unconfirmed |
| Blog repeating science myths | `check_domain` x1, `fetch_url` x2 | Score 4, four claims `contradicted`, domain does not resolve |
| Fake $19.99 "Sony" listing (brand Soundmaxx, wired-only) | `check_domain` x1, `fetch_url` x4, `calculate` x1 | Score 3, deal `buy-elsewhere`, mismatch flagged. The 95% discount was computed against a list price the model recalled, not fetched |
| Wikipedia article on Python | `check_domain` x1, `fetch_url` x6 | Score 78, four facts `verified`, `deal: null` |

`check_domain` and `fetch_url` were used in every example; `calculate` only where prices were involved. A rerun can choose different tools or score differently.
