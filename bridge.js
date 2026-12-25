// Local bridge: extension -> localhost -> `claude -p` (uses your Claude Code login, no API key).
// Replies as NDJSON: {type:"delta",text} ... {type:"retry",errors} ... {type:"done",result,meta} | {type:"error",error}
const http = require("http");
const fs = require("fs");
const { runScan } = require("./core");

http.createServer((req, res) => {
  if (req.method !== "POST") return res.writeHead(405).end();
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    const send = (o) => res.write(JSON.stringify(o) + "\n");
    res.writeHead(200, { "content-type": "application/x-ndjson" });
    try {
      const { prompt, model } = JSON.parse(body);
      // Live log: steps print to this terminal; the full conversation is saved to logs/live/<time>-<host>.md
      const url = (prompt.match(/^URL: (.*)$/m) || [])[1] || "unknown";
      const md = [`# Live scan: ${url}`, `\n## User query\n\n\`\`\`\n${prompt}\n\`\`\``];
      console.log(`\n=== scan ${url}`);
      const log = (kind, d) => {
        if (kind === "llm") md.push(`\n## Iteration ${d.iteration}: LLM response\n\n\`\`\`json\n${d.text}\n\`\`\``);
        if (kind === "tool") md.push(`\n### Tool call: ${d.name}(${JSON.stringify(d.args)})\n\nTool result:\n\n\`\`\`json\n${d.result}\n\`\`\``);
      };
      const save = (tail) => {
        let host = "unknown";
        try { host = new URL(url).hostname; } catch {}
        fs.mkdirSync("logs/live", { recursive: true });
        const file = `logs/live/${new Date().toISOString().replace(/[:.]/g, "-")}-${host}.md`;
        fs.writeFileSync(file, md.concat(tail).join("\n") + "\n");
        console.log(`saved ${file}`);
      };
      try {
        const { result, meta } = await runScan(prompt, {
          model, log,
          onDelta: (text) => { process.stdout.write(text); send({ type: "delta", text }); },
          onRetry: (errors) => { console.log("retry:", errors.join("; ")); send({ type: "retry", errors }); },
        });
        console.log(`done: score ${result.trustScore}, ${meta.steps} LLM calls, ${meta.toolCalls} tool calls, ${(meta.ms / 1000).toFixed(0)}s, $${meta.cost.toFixed(3)}`);
        save([`\n## Final answer (validated against SCAN_SCHEMA)\n\n\`\`\`json\n${JSON.stringify(result, null, 2)}\n\`\`\`\n\nLLM calls: ${meta.steps}, tool calls: ${meta.toolCalls}, ${(meta.ms / 1000).toFixed(0)}s, $${meta.cost.toFixed(3)}`]);
        send({ type: "done", result, meta });
      } catch (e) {
        save([`\n## Failed\n\n${e.message}`]);
        throw e;
      }
    } catch (e) {
      send({ type: "error", error: e.message });
    }
    res.end();
  });
}).listen(8787, "127.0.0.1", () => console.log("Trust Layer bridge on http://127.0.0.1:8787"));
