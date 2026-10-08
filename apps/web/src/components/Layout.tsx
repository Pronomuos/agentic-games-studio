import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AppSidebar } from "./AppSidebar";
import { Icon } from "./Icon";
import { useAuth } from "../state/auth";
import { PRODUCT_MARK, PRODUCT_WORDMARK } from "../lib/brand";
import { isMockDataEnabled } from "../lib/mock-mode";
import { MOCK_CREATOR_HANDLES } from "@flumen/mock-data/platform";
export { Icon };

export function Layout({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { session, profile, loading, showAuth, signOut } = useAuth();
  const [query, setQuery] = useState(new URLSearchParams(location.search).get("q") ?? "");
  const [menu, setMenu] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (query.trim()) navigate(`/search?q=${encodeURIComponent(query.trim())}`);
  };

  const guarded = (path: string) => (session ? navigate(path) : showAuth(() => navigate(path)));

  const shell = (
    <>
      <header className="topbar">
        <Link to="/" className="logo">
          <span className="brand-cube">{PRODUCT_MARK}</span>
          <b>{PRODUCT_WORDMARK}</b>
        </Link>

        <form className="search-box search-box-top" onSubmit={submit}>
          <Icon name="search" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a game or creator" aria-label="Search" />
          <kbd>⌘ K</kbd>
        </form>

        <div className="top-actions">
          <button className="create-button" onClick={() => guarded("/studio/connect")}>
            <Icon name="plus" /> Add game
          </button>
          {!loading &&
            (session ? (
              <div className="account-wrap">
                <button className="avatar-button" onClick={() => setMenu(!menu)}>
                  {session.user.image ? <img src={session.user.image} alt="" /> : session.user.name.slice(0, 1).toUpperCase()}
                </button>
                {menu && (
                  <div className="account-menu">
                    <strong>{session.user.name}</strong>
                    <small>{session.user.email}</small>
                    {isMockDataEnabled() ? (
                      <>
                        <Link to={`/@${profile?.handle ?? "demo-player"}`} onClick={() => setMenu(false)}>
                          My profile
                        </Link>
                        <small>Other creators (mock)</small>
                        {MOCK_CREATOR_HANDLES.filter((h) => h !== "demo-player").map((handle) => (
                          <Link key={handle} to={`/@${handle}`} onClick={() => setMenu(false)}>
                            @{handle}
                          </Link>
                        ))}
                      </>
                    ) : null}
                    <Link to="/studio" onClick={() => setMenu(false)}>
                      Creator Studio
                    </Link>
                    <Link to="/notifications" onClick={() => setMenu(false)}>
                      Notifications
                    </Link>
                    <button onClick={() => void signOut()}>Sign out</button>
                  </div>
                )}
              </div>
            ) : (
              <button className="signin-button" onClick={() => showAuth()}>
                Sign in
              </button>
            ))}
        </div>
      </header>

      <AppSidebar />
      <main>{children}</main>
      <div id="app-toast-host" aria-live="polite" aria-atomic="true" />
    </>
  );

  return <div className="app-shell layout-clips">{shell}</div>;
}
