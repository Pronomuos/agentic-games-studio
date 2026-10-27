import { Link } from "react-router-dom";

export function TermsNotice({ connection = false, onNavigate }: { connection?: boolean; onNavigate?: () => void }) {
  return <p className="access-terms">
    {connection ? "By allowing access" : "By continuing"}, you agree to Flumen’s <Link to="/terms" onClick={onNavigate}>Terms of use</Link> and acknowledge the <Link to="/privacy" onClick={onNavigate}>Privacy policy</Link>. You must be at least 16 to use Flumen.
  </p>;
}
