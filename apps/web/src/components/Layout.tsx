import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AppSidebar } from "./AppSidebar";
import { Icon } from "./Icon";
import { useAuth } from "../state/auth";
import { useNotifications } from "../state/notifications";
export { Icon };

export function Layout({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { session, profile, loading, showAuth, signOut } = useAuth();
  const { unread } = useNotifications();
  const [query, setQuery] = useState(new URLSearchParams(location.search).get("q") ?? "");
  const [menu, setMenu] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const account = useRef<HTMLDivElement>(null);
  useEffect(() => { setMenu(false); setQuery(new URLSearchParams(location.search).get("q") ?? ""); }, [location]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key === "k") { event.preventDefault(); search.current?.focus(); } if (event.key === "Escape") setMenu(false); };
    const outside = (event: PointerEvent) => { if (!account.current?.contains(event.target as Node)) setMenu(false); };
    document.addEventListener("keydown", keydown); document.addEventListener("pointerdown", outside);
    return () => { document.removeEventListener("keydown", keydown); document.removeEventListener("pointerdown", outside); };
  }, []);
  const submit = (event: FormEvent) => { event.preventDefault(); if (query.trim()) navigate(`/search?q=${encodeURIComponent(query.trim())}`); };
  const create = () => session ? navigate("/workspace/publish") : showAuth(() => navigate("/workspace/publish"));
  return <div className={`app-shell world-shell${location.pathname === "/search" ? " is-search-page" : ""}`}>
    <a className="world-skip-link" href="#world-main">Skip to content</a>
    <header className="world-topbar">
      <Link to="/" className="world-wordmark" aria-label="Flumen home">flumen</Link>
      <form className="world-search" role="search" onSubmit={submit}><Icon name="search" /><input ref={search} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a person or creation" aria-label="Find a person or creation" maxLength={100} />{query && <button type="button" className="world-search-clear" aria-label="Clear search" onPointerDown={(event) => event.preventDefault()} onClick={() => { setQuery(""); search.current?.focus(); if (location.pathname === "/search") navigate("/search"); }}><Icon name="close" /></button>}<kbd>⌘ K</kbd></form>
      <div className="world-top-actions"><button type="button" className="world-button primary-world" onClick={create} aria-label="Publish"><Icon name="plus" /><span>Publish</span></button>{!loading && (session ? <div className="world-account" ref={account}><button type="button" className="world-account-button" aria-label="Account menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>{session.user.image ? <img src={session.user.image} alt="" /> : session.user.name.slice(0, 1)}</button>{menu && <div className="world-account-menu"><strong>{profile?.displayName ?? session.user.name}</strong><small>@{profile?.handle}</small><Link to={`/@${profile?.handle ?? ""}`}>My profile</Link><Link to="/workspace">Workspace</Link><Link to="/settings/privacy">Privacy & account</Link><Link to="/notifications">Notifications{unread > 0 && <span className="world-account-unread">{unread > 99 ? "99+" : unread}</span>}</Link><button type="button" onClick={() => { void signOut(); setMenu(false); }}>Sign out</button></div>}</div> : <button type="button" className="world-button" onClick={() => showAuth()}>Sign in</button>)}</div>
    </header>
    <AppSidebar />
    <main id="world-main">{children}</main>
    <div id="app-toast-host" aria-live="polite" aria-atomic="true" />
  </div>;
}
