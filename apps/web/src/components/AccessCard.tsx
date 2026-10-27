import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { scopePermissions } from "../lib/access";
import { LegalLinks } from "./LegalLinks";
export function AccessCard({ children }: { children: ReactNode }) {
  return <div className="access-page"><section className="access-card"><span className="access-wordmark">flumen</span>{children}<LegalLinks /></section></div>;
}
export function AccessPermissions({ scope }: { scope: string }) {
  return <ul className="access-permissions">{scopePermissions(scope).map((permission) => <li key={permission.scope}><span><Icon name={permission.icon === "profile" ? "users" : permission.icon} /></span><div><strong>{permission.title}</strong><p>{permission.description}</p></div></li>)}</ul>;
}
