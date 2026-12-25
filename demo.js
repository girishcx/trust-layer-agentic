// Runs example pages through the agent and writes the full conversation (LLM replies, tool calls, tool results)
// to logs/<name>.md. Usage: node demo.js [model]
const fs = require("fs");
const { PROMPTS } = require("./prompts");
const { runScan } = require("./core");

const filler = " Independent labs and reviewers have commented on it at length since launch.";
const EXAMPLES = [
  { name: "1-sony-product-page", page: { url: "https://electronics.sony.com/audio/headphones/headband/p/wh1000xm5-b", title: "Sony WH-1000XM5 Wireless Noise Cancelling Headphones", product: { name: "Sony WH-1000XM5", price: "198.00", currency: "USD" },
      text: "Sony WH-1000XM5 Premium Wireless Noise Cancelling Headphones. Holiday Sale: $198.00, was $399.99, Save $201.99. 2 processors control 8 microphones for unprecedented noise cancellation. Up to 30 hours of battery life. Add to cart." + filler } },
  { name: "2-false-claims-article", page: { url: "https://example-health-blog.test/post", title: "Why the Great Wall is visible from space", product: null,
      text: "The Great Wall of China is the only man-made structure visible from the Moon with the naked eye. Humans use only 10% of their brains. Lightning never strikes the same place twice. Water boils at 50 degrees Celsius at sea level." + filler.repeat(3) } },
  { name: "3-mismatched-listing", page: { url: "https://cheap-deals-shop.test/sony-wh-1000xm5", title: "Sony WH-1000XM5 Wireless Headphones", product: { name: "Sony WH-1000XM5", price: "19.99", currency: "USD" },
      text: "Genuine Sony WH-1000XM5 noise cancelling headphones only $19.99! Specs: 40mm drivers, 2-hour battery, wired only, no Bluetooth, brand: Soundmaxx. Ships from unknown seller in 6-8 weeks. Buy now. 100% genuine guaranteed." + filler.repeat(3) } },
  { name: "4-neutral-article", page: { url: "https://en.wikipedia.org/wiki/Python_(programming_language)", title: "Python (programming language) - Wikipedia", product: null,
      text: "Python is a high-level, general-purpose programming language. Python was conceived in the late 1980s by Guido van Rossum and first released in 1991. Python 3.0 was released in 2008." + filler.repeat(3) } },
];

(async () => {
  const model = process.argv[2] || "sonnet";
  fs.mkdirSync("logs", { recursive: true });
  await Promise.all(EXAMPLES.map(async ({ name, page }) => {
    const out = [`# ${name}`, `Model: ${model}`, `\n## User query (sent to the LLM)\n\n\`\`\`\n${PROMPTS.scan(page)}\n\`\`\``];
    const used = new Set();
    const log = (kind, d) => {
      if (kind === "llm") out.push(`\n## Iteration ${d.iteration}: LLM response\n\n\`\`\`json\n${d.text}\n\`\`\``);
      if (kind === "tool") { used.add(d.name); out.push(`\n### Tool call: ${d.name}(${JSON.stringify(d.args)})\n\nTool result:\n\n\`\`\`json\n${d.result}\n\`\`\``); }
    };
    let tail;
    try {
      const { result, meta } = await runScan(PROMPTS.scan(page), { model, log });
      tail = `\n## Final answer (validated against SCAN_SCHEMA)\n\n\`\`\`json\n${JSON.stringify(result, null, 2)}\n\`\`\`\n\nLLM calls: ${meta.steps}, tool calls: ${meta.toolCalls}, ${(meta.ms / 1000).toFixed(0)}s, $${meta.cost.toFixed(3)}`;
    } catch (e) { tail = `\n## Failed\n\n${e.message}`; }
    out.push(tail, `\nTools used: ${[...used].join(", ") || "none"}`);
    fs.writeFileSync(`logs/${name}.md`, out.join("\n") + "\n");
    console.error(`${name}: tools used = ${[...used].join(", ") || "none"}`);
  }));
})();
