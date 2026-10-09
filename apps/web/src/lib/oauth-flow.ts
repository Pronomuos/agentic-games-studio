/** Signed OAuth authorize query from Better Auth login/consent redirects. */
export function extractOAuthQuery(searchParams: URLSearchParams): string {
  const explicit = searchParams.get("oauth_query") ?? searchParams.get("oauthQuery");
  if (explicit) return explicit;
  if (!searchParams.get("client_id") || !searchParams.get("sig")) return "";
  return searchParams.toString();
}

type OAuthRedirectPayload = { url?: string; redirect_uri?: string; error?: string; error_description?: string };

function redirectUrl(payload: OAuthRedirectPayload): string | null {
  return payload.url ?? payload.redirect_uri ?? null;
}

export async function continueOAuthAfterLogin(oauthQuery: string): Promise<string | null> {
  const response = await fetch("/api/auth/oauth2/continue", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ postLogin: true, oauth_query: oauthQuery }),
  });
  const payload = await response.json() as OAuthRedirectPayload;
  if (!response.ok) {
    throw new Error(payload.error_description ?? payload.error ?? "oauth_continue_failed");
  }
  return redirectUrl(payload);
}

export async function submitOAuthConsent(oauthQuery: string, accept: boolean): Promise<string | null> {
  const response = await fetch("/api/auth/oauth2/consent", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accept, oauth_query: oauthQuery }),
  });
  const payload = await response.json() as OAuthRedirectPayload;
  if (!response.ok) {
    throw new Error(payload.error_description ?? payload.error ?? "consent_failed");
  }
  return redirectUrl(payload);
}

export function followOAuthRedirect(url: string | null) {
  if (url) window.location.assign(url);
}
