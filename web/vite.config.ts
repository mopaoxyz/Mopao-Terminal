import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    watch: { awaitWriteFinish: { stabilityThreshold: 500, pollInterval: 100 } },
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    proxy: { "/api/markets": { target: "http://127.0.0.1:3104", changeOrigin: true }, "/api/trenches": { target: "http://127.0.0.1:3102", changeOrigin: true }, "/api": { target: "http://127.0.0.1:3100", changeOrigin: true } },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes("node_modules/echarts") || id.includes("node_modules/zrender")) return "echarts";
          if (id.includes("node_modules/motion") || id.includes("node_modules/framer-motion")) return "motion";
          // Solana kit, Privy, WalletConnect and the EVM stack import each other (and lazy sub-chunks) in cycles; split apart they run
          // out of order in the production bundle ("Fr is not a function" = a Solana codec called before its chunk finished). One chunk fixes the order.
          if (/node_modules[\/](@solana|@privy-io|@walletconnect|@wagmi|wagmi|viem|ox|abitype|@noble|@scure)[\/]/.test(id)) return "web3";
          if (id.includes("node_modules/react") || id.includes("node_modules/@tanstack") || id.includes("node_modules/scheduler")) return "react";
          return undefined;
        },
      },
    },
  },
});
