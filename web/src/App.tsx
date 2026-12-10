import { useEffect } from "react";
import { Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useMopaoWallet } from "./lib/mopao-wallet";
import { appUrl, isDocsHost, isLandingHost, STAKING_PREVIEW, STOCKS_ENABLED } from "./lib/site";
import { Shell } from "./components/Shell";
import Home from "./pages/Home";
import Landing from "./pages/LandingCream";
import Docs from "./pages/Docs";
import Explore from "./pages/Explore";
import TokenTrade from "./pages/TokenTrade";
import Markets from "./pages/Markets";
import RobinhoodPoolPage from "./pages/RobinhoodPool";
import CoinPage from "./pages/Coin";
import MopaoPortfolio from "./pages/MopaoPortfolio";
import Analyst from "./pages/Analyst";
import Status from "./pages/Status";
import Shared from "./pages/Shared";
import Keys from "./pages/Keys";
import Learn from "./pages/Learn";
import MopaoListings from "./pages/MopaoListings";
import Staking from "./pages/Staking";
import AutoRules from "./pages/AutoRules";
import ListingApply from "./pages/ListingApply";

/** On the landing host, any app route continues on the app host (same path and query). */
function ToApp() {
  const { pathname, search } = useLocation();
  useEffect(() => { window.location.replace(appUrl(pathname + search)); }, [pathname, search]);
  return null;
}

/** On a docs subdomain, old /docs/<slug> links drop the /docs prefix. */
function DocsRedirect() {
  const { pathname, hash } = useLocation();
  return <Navigate to={pathname.replace(/^\/docs/, "") + hash} replace />;
}

/** Links from the docs and landing site add ?signin=1: the app then opens the Privy sign-in first, like the rest of the entry flow. */
function SignInFromLink() {
  const wallet = useMopaoWallet();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get("signin") !== "1" || !wallet.ready) return;
    params.delete("signin");
    const rest = params.toString();
    navigate(pathname + (rest ? `?${rest}` : ""), { replace: true });
    if (wallet.configured && !wallet.authenticated) wallet.login().catch(() => {});
  }, [search, pathname, wallet, navigate]);
  return null;
}

export default function App() {
  if (isDocsHost()) return (
    <Routes>
      <Route index element={<Docs />} />
      <Route path="docs" element={<Navigate to="/" replace />} />
      <Route path="docs/:slug" element={<DocsRedirect />} />
      <Route path=":slug" element={<Docs />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
  if (isLandingHost()) return (
    <Routes>
      <Route index element={<Landing />} />
      <Route path="docs" element={<Docs />} />
      <Route path="docs/:slug" element={<Docs />} />
      <Route path="welcome" element={<Navigate to="/" replace />} />
      <Route path="*" element={<ToApp />} />
    </Routes>
  );
  return (
    <Routes>
      {/* Preview of the landing page (mopao.xyz) on the app host; the old variant paths point here too. */}
      <Route path="welcome" element={<Landing />} />
      <Route path="docs" element={<Docs />} />
      <Route path="docs/:slug" element={<Docs />} />
      <Route path="welcome-2" element={<Navigate to="/welcome" replace />} />
      <Route path="welcome-3" element={<Navigate to="/welcome" replace />} />
      <Route element={<><SignInFromLink /><Shell /></>}>
        <Route index element={<Home />} />
        <Route path="trenches" element={<Explore />} />
        <Route path="explore" element={<Explore />} />
        <Route path="trade/:chain/:address" element={<TokenTrade key="trenches" />} />
        <Route path="trade/spot/:chain/:address" element={<TokenTrade key="spot" mode="spot" />} />
        <Route path="stock" element={<Navigate to="/" replace />} />
        <Route path="spot" element={<Markets />} />
        <Route path="stocks" element={STOCKS_ENABLED ? <Markets /> : <Navigate to="/spot" replace />} />
        <Route path="bridge" element={<Markets />} />
        <Route path="markets" element={<Markets />} />
        <Route path="robinhood" element={<Navigate to="/spot" replace />} />
        <Route path="admin/listings" element={<MopaoListings />} />
        <Route path="mopao-listing" element={<Navigate to="/listing" replace />} />
        <Route path="robinhood/pool/:address" element={<RobinhoodPoolPage />} />
        <Route path="coin/:id" element={<CoinPage />} />
        <Route path="portfolio" element={<MopaoPortfolio />} />
        <Route path="analyst" element={<Analyst />} />
        <Route path="auto" element={<AutoRules />} />
        {STAKING_PREVIEW && <Route path="staking" element={<Staking />} />}
        <Route path="listing" element={<ListingApply />} />
        <Route path="status" element={<Status />} />
        <Route path="s/:id" element={<Shared />} />
        <Route path="badge" element={<Keys />} />
        <Route path="keys" element={<Navigate to="/badge" replace />} />
        <Route path="learn" element={<Learn />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
