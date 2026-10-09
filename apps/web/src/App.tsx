import { useEffect, type ReactNode } from "react";
import { Navigate, Route, Routes, useParams } from "react-router-dom";
import { AuthModal } from "./components/AuthModal";
import { Layout } from "./components/Layout";
import { NotificationsPage } from "./pages/NotificationsPage";
import { FeedPage } from "./pages/FeedPage";
import { HomePage } from "./pages/HomePage";
import { ProfilePage } from "./pages/ProfilePage";
import { SearchPage } from "./pages/SearchPage";
import { DeviceApprovalPage } from "./pages/DeviceApprovalPage";
import { OAuthConsentPage } from "./pages/OAuthConsentPage";
import { SignInPage } from "./pages/SignInPage";
import { ConnectPage, StudioGamePage, StudioPage } from "./pages/studio";
import { feedGamePath } from "./lib/feed-path";
import { useAuth } from "./state/auth";

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading, showAuth } = useAuth();

  useEffect(() => {
    if (!loading && !session) showAuth();
  }, [loading, session, showAuth]);

  if (loading) return <div className="page"><div className="empty-state">Loading…</div></div>;
  return session ? children : <Navigate to="/" replace />;
}

function HandleRoute() {
  const { handle = "" } = useParams();
  return handle.startsWith("@") ? <ProfilePage /> : <Navigate to="/" replace />;
}

function GameFeedRedirect() {
  const { gameId = "" } = useParams();
  return <Navigate to={feedGamePath(gameId, "new")} replace />;
}

function HomeRoute() {
  const params = new URLSearchParams(window.location.search);
  if (params.has("game") || params.has("tab")) {
    return <Navigate to={`/play?${params.toString()}`} replace />;
  }
  return <HomePage />;
}

export default function App() {
  return (
    <>
      <Layout>
        <Routes>
          <Route path="/" element={<HomeRoute />} />
          <Route path="/play" element={<FeedPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/games/:gameId/:slug?" element={<GameFeedRedirect />} />
          <Route path="/:handle" element={<HandleRoute />} />
          <Route path="/studio/publish" element={<ConnectPage />} />
          <Route path="/studio/connect" element={<Navigate to="/studio/publish" replace />} />
          <Route path="/connect" element={<ConnectPage />} />
          <Route path="/sign-in" element={<SignInPage />} />
          <Route path="/oauth/consent" element={<OAuthConsentPage />} />
          <Route path="/device" element={<DeviceApprovalPage />} />
          <Route path="/studio" element={<RequireAuth><StudioPage /></RequireAuth>} />
          <Route path="/studio/games/:gameId" element={<RequireAuth><StudioGamePage /></RequireAuth>} />
          <Route path="/notifications" element={<RequireAuth><NotificationsPage /></RequireAuth>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
      <AuthModal />
    </>
  );
}
