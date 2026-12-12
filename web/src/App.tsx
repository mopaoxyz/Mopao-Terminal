import { lazy } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { PERPS_PREVIEW, STAKING_PREVIEW, STOCKS_ENABLED } from "./lib/site";
import { Shell } from "./components/Shell";

// Pages download when they are opened, so the first screen does not wait for all of them.
const Home = lazy(() => import("./pages/Home"));
const Landing = lazy(() => import("./pages/LandingCream"));
const Docs = lazy(() => import("./pages/Docs"));
const Explore = lazy(() => import("./pages/Explore"));
const TokenTrade = lazy(() => import("./pages/TokenTrade"));
const Markets = lazy(() => import("./pages/Markets"));
const RobinhoodPoolPage = lazy(() => import("./pages/RobinhoodPool"));
const CoinPage = lazy(() => import("./pages/Coin"));
const MopaoPortfolio = lazy(() => import("./pages/MopaoPortfolio"));
const Analyst = lazy(() => import("./pages/Analyst"));
const Status = lazy(() => import("./pages/Status"));
const Shared = lazy(() => import("./pages/Shared"));
const Keys = lazy(() => import("./pages/Keys"));
const Learn = lazy(() => import("./pages/Learn"));
const MopaoListings = lazy(() => import("./pages/MopaoListings"));
const Staking = lazy(() => import("./pages/Staking"));
const Perps = lazy(() => import("./pages/Perps"));
const AutoRules = lazy(() => import("./pages/AutoRules"));
const ListingApply = lazy(() => import("./pages/ListingApply"));

/** The old Bridge address keeps working and keeps its query, such as ?to=usdg. */
function BridgeRedirect() { const { search } = useLocation(); return <Navigate to={"/swap" + search} replace />; }

export default function App() {
  return (
    <Routes>
      {/* Preview of the landing page (mopao.xyz) on the app host; the old variant paths point here too. */}
      <Route path="welcome" element={<Landing />} />
      <Route path="docs" element={<Docs />} />
      <Route path="docs/:slug" element={<Docs />} />
      <Route path="welcome-2" element={<Navigate to="/welcome" replace />} />
      <Route path="welcome-3" element={<Navigate to="/welcome" replace />} />
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="trenches" element={<Explore />} />
        <Route path="explore" element={<Explore />} />
        <Route path="trade/:chain/:address" element={<TokenTrade key="trenches" />} />
        <Route path="trade/spot/:chain/:address" element={<TokenTrade key="spot" mode="spot" />} />
        <Route path="stock" element={<Navigate to="/" replace />} />
        <Route path="spot" element={<Markets />} />
        <Route path="stocks" element={STOCKS_ENABLED ? <Markets /> : <Navigate to="/spot" replace />} />
        <Route path="swap" element={<Markets />} />
        <Route path="bridge" element={<BridgeRedirect />} />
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
        {PERPS_PREVIEW && <Route path="perps" element={<Perps />} />}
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
