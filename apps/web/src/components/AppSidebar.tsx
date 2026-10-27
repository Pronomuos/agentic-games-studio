import { Link, useLocation, useNavigate } from "react-router-dom";
import { Icon } from "./Icon";
import { useAuth } from "../state/auth";
import { useNotifications } from "../state/notifications";
import { LegalLinks } from "./LegalLinks";

export function AppSidebar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { session, profile, showAuth } = useAuth();
  const { unread } = useNotifications();
  const handle = profile?.handle;
  const items = [
    { href: "/", label: "Home", icon: "home" },
    { href: "/explore", label: "Explore", icon: "compass" },
    { href: "/subscriptions", label: "Subscriptions", icon: "users" },
    { href: "/saved", label: "Saved", icon: "bookmark" },
    { href: handle ? `/@${handle}` : "#profile", label: "My profile", icon: "profile" },
  ];
  const guarded = (path: string) => session ? navigate(path) : showAuth(() => navigate(path));
  return <aside className="world-sidebar">
    <nav aria-label="Main navigation">{items.map((item) => <Link key={item.label} className={pathname === item.href ? "is-active" : ""} to={item.href} aria-label={item.label} aria-current={pathname === item.href ? "page" : undefined} onClick={(event) => { if (item.href === "/subscriptions" && !session) { event.preventDefault(); guarded(item.href); } else if (item.icon === "profile" && !handle) { event.preventDefault(); showAuth(); } }}>
      {item.icon === "profile" ? <span className="world-nav-avatar">{session?.user.image ? <img src={session.user.image} alt="" /> : session?.user.name.slice(0, 1) ?? <Icon name="users" />}</span> : <Icon name={item.icon} />}<span>{item.label}</span>
    </Link>)}</nav>
    <div className="world-sidebar-secondary"><button type="button" className={pathname.startsWith("/workspace") ? "is-active" : ""} aria-current={pathname.startsWith("/workspace") ? "page" : undefined} onClick={() => guarded("/workspace")}><Icon name="studio" />Workspace</button><button type="button" className={pathname === "/notifications" ? "is-active" : ""} aria-current={pathname === "/notifications" ? "page" : undefined} onClick={() => guarded("/notifications")}><Icon name="bell" /><span>Notifications</span>{session && unread > 0 && <span className="notification-nav-count" aria-label={`${unread} unread`}>{unread > 99 ? "99+" : unread}</span>}</button></div>
    <div className="world-sidebar-bottom"><p>Explore. Publish. Share.</p><small>© 2026 Flumen</small><LegalLinks /><Link to="/settings/privacy">Privacy & connections</Link></div>
  </aside>;
}
