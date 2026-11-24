import { runAgent } from "../src/agent/agent.ts";
import { writeFileSync } from "node:fs";

const question = process.argv.slice(2).join(" ") || "Analisis PONS di Robinhood Chain: kondisi market, risiko, dan skenario entry serta exit yang masuk akal. Ringkas dan gunakan data pool serta candle.";
try {
  const result = await runAgent({ messages: [{ role: "user", content: question }], maxIterations: 6,
    onEvent(event) {
      if (event.type === "tool_call") console.log(`Tool: ${event.name}`);
      if (event.type === "tool_result") console.log(`Result: ${event.name} ${event.ok ? "OK" : "failed"}`);
    },
  });
  writeFileSync("audit-ai-style.log", result.text);
  console.log(result.text);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
