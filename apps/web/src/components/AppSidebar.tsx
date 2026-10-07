import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Icon } from "./Icon";
import { useAuth } from "../state/auth";
import { PRODUCT_NAME, PRODUCT_WORDMARK } from "../lib/brand";
import { isMockDataEnabled } from "../lib/mock-mode";

const feedItems = [
  { tab: "trending", href: "/", label: "For You", icon: "home" as const },
  { tab: "new", href: "/?tab=new", label: "Explore", icon: "spark" as const },
  { tab: "following", href: "/?tab=following", label: "Following", icon: "users" as const },
] as const;

export function AppSidebar() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const { session, profile, showAuth } = useAuth();
  const feedTab = params.get("tab") ?? "trending";
  const onFeed = location.pathname === "/";

  const guarded = (path: string) => (session ? navigate(path) : showAuth(() => navigate(path)));

  return (
    <aside className="sidebar sidebar-clips">
      <nav className="sidebar-primary">
        {feedItems.map((item) => {
          const active = onFeed && feedTab === item.tab;
          return (
            <Link
              key={item.tab}
              to={item.href}
              className={active ? "active" : ""}
              onClick={(e) => {
                if (item.tab === "following" && !session) {
                  e.preventDefault();
                  showAuth(() => navigate("/?tab=following"));
                }
              }}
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
      <div className="side-rule" />
      <nav className="sidebar-secondary">
        <button type="button" onClick={() => guarded("/studio/connect")}>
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
        <b>{PRODUCT_WORDMARK}</b>
        <p>Play. Comment. Publish.</p>
        <small>© 2026 {PRODUCT_NAME}</small>
      </div>
    </aside>
  );
}
