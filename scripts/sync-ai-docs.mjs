import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../web/src/docs/content");
const output = resolve(dirname(fileURLToPath(import.meta.url)), "../src/agent/mopao-docs.generated.ts");
const files = (await readdir(root, { withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
  .map((entry) => entry.name)
  .sort();

const docs = await Promise.all(files.map(async (file) => {
  const content = await readFile(resolve(root, file), "utf8");
  const title = content.match(/^#\s+(.+)$/m)?.[1] ?? file.replace(/\.md$/, "");
  return { slug: file.replace(/\.md$/, ""), title, content: content.trim() };
}));

const source = `// Generated from web/src/docs/content/*.md by scripts/sync-ai-docs.mjs. Do not edit by hand.\nexport const MOPAO_DOCS: readonly { slug: string; title: string; content: string }[] = ${JSON.stringify(docs, null, 2)};\n`;
await writeFile(output, source, "utf8");
console.log(`Synced ${docs.length} Mopao Docs pages for Mopao AI.`);
