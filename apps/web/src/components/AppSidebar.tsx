import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Icon } from "./Icon";
import { useAuth } from "../state/auth";
import { PRODUCT_NAME, PRODUCT_WORDMARK } from "../lib/brand";
import { isMockDataEnabled } from "../lib/mock-mode";

const feedItems = [
  { id: "home", href: "/", label: "Home", icon: "home" as const },
  { id: "play", tab: "trending", href: "/play", label: "Play", icon: "play" as const },
  { id: "new", tab: "new", href: "/play?tab=new", label: "Explore", icon: "spark" as const },
  { id: "saved", tab: "saved", href: "/play?tab=saved", label: "Saved", icon: "bookmark" as const },
] as const;

export function AppSidebar() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const { session, profile, showAuth } = useAuth();
  const feedTab = params.get("tab") ?? "trending";
  const guarded = (path: string) => (session ? navigate(path) : showAuth(() => navigate(path)));

  return (
    <aside className="sidebar sidebar-clips">
      <nav className="sidebar-primary">
        {feedItems.map((item) => {
          const active = item.id === "home"
            ? location.pathname === "/" && !params.get("game") && !params.get("tab")
            : location.pathname === "/play" && feedTab === item.tab;
          return (
            <Link
              key={item.id}
              to={item.href}
              className={[active ? "active" : "", item.id === "saved" ? "mobile-nav-hidden" : ""]
                .filter(Boolean)
                .join(" ")}
            >
              <Icon name={item.icon} />
              {item.label}
            </Link>
          );
        })}
        <Link to="/search" className={location.pathname === "/search" ? "active" : ""}>
          <Icon name="search" />
          Search
        </Link>
      </nav>
      <nav className="sidebar-secondary">
        <button type="button" onClick={() => guarded("/studio/publish")}>
          <Icon name="plus" />
          Add game
        </button>
        <button type="button" onClick={() => guarded("/notifications")}>
          <Icon name="bell" />
          Inbox
        </button>
        <button type="button" onClick={() => guarded("/studio")}>
          <Icon name="studio" />
          Studio
        </button>
        {isMockDataEnabled() ? (
          <Link to={`/@${profile?.handle ?? "demo-player"}`} className={location.pathname.startsWith("/@") ? "active" : ""}>
            <span className="sidebar-profile-dot">{session?.user.name.slice(0, 1) ?? "?"}</span>
            Profile
          </Link>
        ) : session ? (
          <Link to={`/@${profile?.handle ?? "demo-player"}`} className={location.pathname.startsWith("/@") ? "active" : ""}>
            <span className="sidebar-profile-dot">{session.user.name.slice(0, 1)}</span>
            Profile
          </Link>
        ) : (
          <button type="button" onClick={() => showAuth()}>
            <span className="sidebar-profile-dot">?</span>
            Profile
          </button>
        )}
      </nav>
      <div className="side-footer">
        <span className="side-footer-brand">{PRODUCT_WORDMARK}</span>
        <p>Play. Publish. Share.</p>
        <small>© 2026 {PRODUCT_NAME}</small>
      </div>
    </aside>
  );
}
