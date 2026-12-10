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
    // One stylesheet in a fixed order: later files override earlier ones.
    cssCodeSplit: false,
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      output: {
        // A higher priority claims its modules (and what they import) first, so nothing the first screen needs ends up in the sign-in file.
        codeSplitting: {
          groups: [
            // The loader for lazy chunks must not live inside a heavy one, or every page downloads it.
            { name: "react", priority: 50, test: /vite[\/]preload-helper|node_modules[\/](react|react-dom|react-router|react-router-dom|@tanstack|scheduler)[\/]/ },
            { name: "motion", priority: 40, test: /node_modules[\/](motion|motion-dom|motion-utils|framer-motion)[\/]/ },
            { name: "echarts", priority: 40, test: /node_modules[\/](echarts|zrender)[\/]/ },
            { name: "shared", priority: 35, test: /node_modules[\/](buffer|base64-js|ieee754|bs58|base-x)[\/]/ },
            { name: "web3", priority: 30, test: /node_modules[\/](@wagmi|wagmi|viem|ox|abitype|@noble|@scure)[\/]/ },
            // Sign-in (Privy, Solana, WalletConnect) loads after the page. Those three import each other in cycles, so they stay in one file;
            // split apart they run out of order ("Fr is not a function" = a Solana codec called before its chunk finished).
            { name: "signin", priority: 10, test: /node_modules[\/](@solana|@privy-io|@walletconnect)[\/]/ },
          ],
        },
      },
    },
  },
});
