import './lib/browser-buffer';
import {MopaoWalletProvider} from './lib/mopao-wallet';
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { startAutoTranslate } from "./lib/auto-translate";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import { walletConfig } from "./lib/wallet";
import { ThemeProvider } from "./lib/theme";
import { isDocsHost, isLandingHost } from "./lib/site";
import App from "./App";
import "./index.css";
import "./terminal.css";
import "./portfolio.css";
import "./styles/theme-mopao.css";
import "./styles/mobile-polish.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, refetchOnWindowFocus: false, retry: 1 },
  },
});

const publicSite = isLandingHost() || isDocsHost() || /^\/(?:docs|welcome)(?:\/|$)/.test(window.location.pathname);
const app = <BrowserRouter><App /></BrowserRouter>;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <WagmiProvider config={walletConfig}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          {publicSite ? app : <MopaoWalletProvider>{app}</MopaoWalletProvider>}
        </ThemeProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
);

// Every UI string follows the chosen language (dictionary in lib/i18n-dict.ts).
startAutoTranslate();
