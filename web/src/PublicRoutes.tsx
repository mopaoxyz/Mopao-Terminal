import { useEffect } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { appUrl, isDocsHost } from "./lib/site";
import Landing from "./pages/LandingCream";
import Docs from "./pages/Docs";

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

/** The routes of mopao.xyz and the docs subdomain. */
export default function PublicRoutes() {
  if (isDocsHost()) return (
    <Routes>
      <Route index element={<Docs />} />
      <Route path="docs" element={<Navigate to="/" replace />} />
      <Route path="docs/:slug" element={<DocsRedirect />} />
      <Route path=":slug" element={<Docs />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
  return (
    <Routes>
      <Route index element={<Landing />} />
      <Route path="docs" element={<Docs />} />
      <Route path="docs/:slug" element={<Docs />} />
      <Route path="welcome" element={<Navigate to="/" replace />} />
      <Route path="*" element={<ToApp />} />
    </Routes>
  );
}
