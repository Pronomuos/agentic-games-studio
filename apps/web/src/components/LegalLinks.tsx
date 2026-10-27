import { Link } from "react-router-dom";

export function LegalLinks() {
  return <div className="legal-links" role="navigation" aria-label="Flumen information"><Link to="/about">About</Link><Link to="/support">Support</Link><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><Link to="/cookies">Cookies</Link><Link to="/legal">All policies</Link></div>;
}
