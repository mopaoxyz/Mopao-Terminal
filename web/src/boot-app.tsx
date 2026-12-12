import "./lib/browser-buffer";
import { MopaoWalletProvider } from "./lib/mopao-wallet";
import { StrictMode, Suspense } from "react";
import { CrashGuard } from "./components/CrashGuard";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import { walletConfig } from "./lib/wallet";
import { ThemeProvider } from "./lib/theme";
import { queryClient } from "./lib/query-client";
import App from "./App";
import "./index.css";
import "./terminal.css";
import "./portfolio.css";
import "./styles/theme-mopao.css";
import "./styles/mobile-polish.css";
import "./styles/dark-terminal.css";

const publicPage = /^\/(?:docs|welcome)(?:\/|$)/.test(window.location.pathname);
const app = <CrashGuard><BrowserRouter><Suspense fallback={<div className="page-loading" role="status" aria-label="Loading page" />}><App /></Suspense></BrowserRouter></CrashGuard>;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <WagmiProvider config={walletConfig}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          {publicPage ? app : <MopaoWalletProvider>{app}</MopaoWalletProvider>}
        </ThemeProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
);
