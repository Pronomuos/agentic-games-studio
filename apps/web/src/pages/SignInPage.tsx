import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { extractOAuthQuery, continueOAuthAfterLogin, followOAuthRedirect } from "../lib/oauth-flow";
import { useAuth } from "../state/auth";

/** OAuth loginPage target — opens auth modal, then resumes authorize/consent via oauth2/continue. */
export function SignInPage() {
  const [params] = useSearchParams();
  const oauthQuery = extractOAuthQuery(params);
  const { session, showAuth, loading } = useAuth();
  const resumeStarted = useRef(false);

  useEffect(() => {
    if (!loading && !session) showAuth();
  }, [loading, session, showAuth]);

  useEffect(() => {
    if (loading || !session || !oauthQuery || resumeStarted.current) return;
    resumeStarted.current = true;
    void (async () => {
      try {
        followOAuthRedirect(await continueOAuthAfterLogin(oauthQuery));
      } catch {
        resumeStarted.current = false;
      }
    })();
  }, [loading, oauthQuery, session]);

  return (
    <div className="page connect-page">
      <section className="connect-card">
        <h1>Sign in to Flumen</h1>
        <p>
          {session && oauthQuery
            ? "Finishing authorization…"
            : session
              ? "Signed in. You can close this tab or continue in the app that sent you here."
              : "Use the sign-in dialog to continue."}
        </p>
      </section>
    </div>
  );
}
