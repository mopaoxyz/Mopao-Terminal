/** Start-up for mopao.xyz and the docs: no wallet, no charts, so it opens fast. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "./lib/theme";
import { queryClient } from "./lib/query-client";
import PublicRoutes from "./PublicRoutes";
import "./index.css";
import "./terminal.css";
import "./portfolio.css";
import "./styles/theme-mopao.css";
import "./styles/mobile-polish.css";
import "./styles/dark-terminal.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <BrowserRouter><PublicRoutes /></BrowserRouter>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
