import { spawnSync } from "node:child_process";

if (process.env.NODE_ENV !== "production") {
  const result = spawnSync("corepack", ["pnpm", "--dir", "web", "install", "--frozen-lockfile"], {
    stdio: "inherit",
    shell: process.platform === "win32",
    windowsHide: true,
  });
  process.exit(result.status ?? 1);
}
