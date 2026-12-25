// The agent loop (ported from code5.py): LLM decides -> tool runs -> result feeds back -> LLM decides again.
// Each LLM call is `claude -p` with the full history, so it uses your Claude Code login (no API key).
// The final answer must match SCAN_SCHEMA; if it does not, the errors are fed back and the loop continues.
//
// Assignment requirements (Chrome Agentic AI Plugin) and where they are met:
//  1. Call the LLM multiple times in a loop; each query carries all past interaction
//     (query, LLM response, tool call, tool result, query, ...)  -> runScan(): `messages` is rebuilt into `prompt` every iteration.
//  2. Show the agent's reasoning chain: every tool call and result, not only the final answer
//     -> runScan(): step() emits "think / call / result" lines; bridge.js streams them to the panel in content.js.
//  3. At least 3 custom tool functions that fit the use case -> tools.js: calculate, fetch_url, check_domain.
//  4. Each tool has a clear name, a described schema and a helpful error message -> tools.js: SCHEMAS + runTool().
//  5. Keep things very simple -> one loop, one file of tools, no dependencies.
const { spawn } = require("child_process");
const { SCAN_SCHEMA, validate } = require("./schema");
const { SCHEMAS, runTool } = require("./tools");

const MAX_ITERATIONS = 12;

const SYSTEM_PROMPT = `You are Trust Layer, an AI agent that checks whether a web page can be trusted and is a good buy. You use tools for anything you cannot know or compute reliably yourself.

You have access to the following tools:
${Object.entries(SCHEMAS).map(([n, s], i) => `${i + 1}. ${n}(${Object.entries(s.args).map(([k, t]) => `${k}: ${t}`).join(", ")})\n   ${s.description}`).join("\n\n")}

You must respond in ONE of these two JSON formats:

If you need to use a tool:
{"thought": "<why you need it>", "tool_name": "<name>", "tool_arguments": {"<arg_name>": "<value>"}}

If you have the final answer:
{"answer": <JSON object matching this schema>}
${JSON.stringify(SCAN_SCHEMA)}

IMPORTANT:
- Respond with ONLY the JSON. No other text.
- Make one tool call at a time. Verify claims with fetch_url, compute discounts and price gaps with calculate, check the site with check_domain.
- After receiving a tool result, either use another tool or provide your final answer.`;

// --- One LLM call ---
function callLLM(prompt, model) {
  return new Promise((resolve, reject) => {
    const args = ["-p", "--output-format", "json", "--system-prompt", SYSTEM_PROMPT, "--tools", ""];
    if (model) args.push("--model", model);
    const p = spawn("claude", args, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (c) => (out += c));
    p.stderr.on("data", (c) => (err += c));
    p.on("error", reject);
    p.on("close", (code) => {
      try {
        const j = JSON.parse(out);
        if (j.is_error) return reject(new Error(`claude error: ${j.result}`));
        resolve(j);
      } catch { reject(new Error(err || `claude exited ${code}`)); }
    });
    p.stdin.end(prompt);
  });
}

// --- Response parser: tolerates ```json fences and surrounding text ---
function parseLLMResponse(text) {
  const t = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  try { return JSON.parse(t.slice(a, b + 1)); } catch { throw new Error(`Could not parse: ${text.slice(0, 200)}`); }
}

// Resolves { result, meta }. onDelta gets one line per reasoning step, onRetry(errors) fires when an answer fails validation.
async function runScan(userQuery, { model, onDelta = () => {}, onRetry, log = () => {} } = {}) {
  const t0 = Date.now();
  const meta = { firstTryValid: false, retried: false, tokensIn: 0, tokensOut: 0, cost: 0, steps: 0, toolCalls: 0 };
  const messages = [{ role: "user", content: userQuery }]; // the history is the agent's working memory
  const step = (s) => onDelta(s + "\n");

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    let prompt = messages.map((m) => ({ user: "User", assistant: "Assistant", tool: "Tool Result" }[m.role] + ": " + m.content)).join("\n\n");
    if (i >= MAX_ITERATIONS - 2) prompt += "\n\nUser: You are almost out of steps. Give your final {\"answer\"} now with what you have, and say in the headline what you could not verify.";
    log("prompt", { attempt: i + 1, mode: "agent loop", text: prompt });
    const final = await callLLM(prompt, model);
    const u = final.usage || {};
    meta.tokensIn += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    meta.tokensOut += u.output_tokens || 0;
    meta.cost += final.total_cost_usd || 0;
    meta.steps++;
    const text = String(final.result || "");
    log("llm", { iteration: i + 1, text });
    messages.push({ role: "assistant", content: text });

    let parsed;
    try { parsed = parseLLMResponse(text); } catch (e) {
      step(`[${i + 1}] parse error: ${e.message}`);
      messages.push({ role: "user", content: "Please respond with valid JSON only." });
      continue;
    }

    if ("answer" in parsed) {
      const errors = validate(parsed.answer, SCAN_SCHEMA);
      log("reply", { attempt: i + 1, source: "answer", value: parsed.answer, errors });
      if (!errors.length) {
        step(`[${i + 1}] final answer`);
        meta.firstTryValid = !meta.retried;
        meta.ms = Date.now() - t0;
        return { result: parsed.answer, meta };
      }
      meta.retried = true;
      onRetry?.(errors);
      step(`[${i + 1}] answer failed validation: ${errors.join("; ")}`);
      messages.push({ role: "tool", content: JSON.stringify({ error: `Your answer failed schema validation: ${errors.join("; ")}. Return a corrected {"answer": ...}.` }) });
      continue;
    }

    if ("tool_name" in parsed) {
      const args = parsed.tool_arguments || {};
      step(`[${i + 1}] think: ${parsed.thought || "(no thought given)"}`);
      step(`    call: ${parsed.tool_name}(${JSON.stringify(args)})`);
      const result = await runTool(parsed.tool_name, args);
      meta.toolCalls++;
      log("tool", { iteration: i + 1, name: parsed.tool_name, args, result });
      step(`    result: ${result.length > 300 ? result.slice(0, 300) + "…" : result}`);
      messages.push({ role: "tool", content: result });
      continue;
    }

    messages.push({ role: "user", content: 'Respond with either {"tool_name": ..., "tool_arguments": ...} or {"answer": ...}.' });
  }
  meta.ms = Date.now() - t0;
  throw Object.assign(new Error(`Agent did not finish within ${MAX_ITERATIONS} iterations`), { meta });
}

module.exports = { runScan };
