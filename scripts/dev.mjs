import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const node = process.execPath;
let stopping = false;

const children = [
  ["API", root, ["node_modules/tsx/dist/cli.mjs", "watch", "--env-file-if-exists=.env", "src/server.ts"]],
  ["WEB", resolve(root, "web"), ["node_modules/vite/bin/vite.js"]],
].map(([name, cwd, args]) => {
  const child = spawn(node, args, { cwd, stdio: "inherit", windowsHide: true });
  child.on("exit", (code, signal) => {
    if (!stopping) {
      console.error(`${name} stopped${signal ? ` (${signal})` : ` with exit code ${code ?? 1}`}.`);
      shutdown(code ?? 1);
    }
  });
  return child;
});

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  process.exit(code);
}

process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());
