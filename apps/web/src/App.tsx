import { useEffect, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { CookieChoices } from "./components/CookieChoices";
import { AuthModal } from "./components/AuthModal";
import { Layout } from "./components/Layout";
import { NotificationsPage } from "./pages/NotificationsPage";
import { HomePage } from "./pages/HomePage";
import { WorldPage } from "./pages/WorldPage";
import { WorldsPage } from "./pages/WorldsPage";
import { ProfilePage } from "./pages/ProfilePage";
import { SearchPage } from "./pages/SearchPage";
import { DeviceApprovalPage } from "./pages/DeviceApprovalPage";
import { OAuthConsentPage } from "./pages/OAuthConsentPage";
import { SignInPage } from "./pages/SignInPage";
import { WorldDraftPage } from "./pages/studio/WorldDraftPage";
import { ConnectPage, StudioGamePage, StudioPage } from "./pages/studio";
import { useAuth } from "./state/auth";
import { InformationPage } from "./pages/InformationPage";
import { PrivacySettingsPage } from "./pages/PrivacySettingsPage";

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading, showAuth } = useAuth();

  useEffect(() => {
    if (!loading && !session) showAuth();
  }, [loading, session, showAuth]);

  if (loading) return <div className="world-page world-empty" role="status"><p>Loading your corner…</p></div>;
  return session ? children : <Navigate to="/" replace />;
}

function HandleRoute() {
  const { handle = "" } = useParams();
  return handle.startsWith("@") ? <ProfilePage /> : <Navigate to="/" replace />;
}

function WorkspaceRedirect() {
  const { gameId } = useParams();
  const { search } = useLocation();
  return <Navigate to={`${gameId ? `/workspace/worlds/${encodeURIComponent(gameId)}` : "/workspace"}${search}`} replace />;
}

function LegacyWorldRedirect() {
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  const worldId = params.get("game");
  if (worldId) {
    params.delete("game"); params.delete("tab");
    const query = params.toString();
    return <Navigate to={`/worlds/${encodeURIComponent(worldId)}${query ? "?" + query : ""}${hash}`} replace />;
  }
  const tab = params.get("tab");
  return <Navigate to={tab === "saved" ? "/saved" : tab === "following" ? "/subscriptions" : "/explore"} replace />;
}
function HomeRoute() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  return params.has("game") || params.has("tab") ? <LegacyWorldRedirect /> : <HomePage />;
}

export default function App() {
  return (
    <>
      <Layout>
        <Routes>
          <Route path="/" element={<HomeRoute />} />
          {(["about", "support", "privacy", "terms", "cookies", "acceptable-use", "security", "legal"] as const).map(kind => <Route key={kind} path={`/${kind}`} element={<InformationPage kind={kind} />} />)}
          <Route path="/settings/privacy" element={<PrivacySettingsPage />} />
          <Route path="/play" element={<LegacyWorldRedirect />} />
          <Route path="/friends" element={<Navigate to="/subscriptions" replace />} />
          <Route path="/subscriptions" element={<RequireAuth><HomePage subscriptions /></RequireAuth>} />
          <Route path="/explore" element={<WorldsPage view="explore" />} />
          <Route path="/saved" element={<WorldsPage view="saved" />} />
          <Route path="/worlds/:gameId/:slug?" element={<WorldPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/games/:gameId/:slug?" element={<WorldPage />} />
          <Route path="/:handle" element={<HandleRoute />} />
          <Route path="/workspace/publish" element={<ConnectPage />} />
          <Route path="/workspace" element={<RequireAuth><StudioPage /></RequireAuth>} />
          <Route path="/workspace/worlds/:gameId/draft" element={<RequireAuth><WorldDraftPage key={window.location.pathname} /></RequireAuth>} />
          <Route path="/workspace/worlds/:gameId" element={<RequireAuth><StudioGamePage /></RequireAuth>} />
          <Route path="/studio/publish" element={<Navigate to="/workspace/publish" replace />} />
          <Route path="/studio/connect" element={<Navigate to="/studio/publish" replace />} />
          <Route path="/connect" element={<ConnectPage />} />
          <Route path="/sign-in" element={<SignInPage />} />
          <Route path="/oauth/consent" element={<OAuthConsentPage />} />
          <Route path="/device" element={<DeviceApprovalPage />} />
          <Route path="/studio" element={<WorkspaceRedirect />} />
          <Route path="/studio/games/:gameId" element={<WorkspaceRedirect />} />
          <Route path="/notifications" element={<RequireAuth><NotificationsPage /></RequireAuth>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
      <CookieChoices />
      <AuthModal />
    </>
  );
}
