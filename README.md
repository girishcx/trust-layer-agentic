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

## Run
1. `node bridge.js` (needs the `claude` CLI logged in).
2. Load this folder at `chrome://extensions` (Developer mode, Load unpacked).
3. Open a page and click the Trust Layer icon, then Scan. The panel shows each think / call / result step live, then the verdict.

## Eval
`node eval.js haiku sonnet` runs the baseline tasks.
