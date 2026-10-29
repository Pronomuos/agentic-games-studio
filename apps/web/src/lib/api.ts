import type { Session, ViewerProfile } from "../types";

export class ApiError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

const mockEnabled = import.meta.env.VITE_USE_MOCK_DATA === "true";

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  if (mockEnabled) {
    try {
      const { mockPlatformApi } = await import("@flumen/mock-data/platform");
      const mocked = await mockPlatformApi<T>(path, init);
      if (mocked !== undefined) return mocked;
      throw new ApiError(404, "not_found");
    } catch (cause) {
      if (cause instanceof ApiError) throw cause;
      const code = cause instanceof Error ? cause.message : "not_found";
      if (code === "unauthorized") throw new ApiError(401, "unauthorized");
      throw new ApiError(code === "draft_conflict" || code === "draft_already_published" || code === "draft_incomplete" ? 409 : code.startsWith("invalid_") ? 400 : 404, code);
    }
  }
  const response = await fetch(path, {
    credentials: "include",
    ...init,
    headers: { ...(init?.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...init?.headers },
  });
  const contentType = response.headers.get("content-type") ?? "";
  if (response.status !== 204 && !contentType.includes("application/json")) throw new ApiError(502, "invalid_api_response");
  const data = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new ApiError(response.status, data?.code ?? data?.error ?? `http_${response.status}`);
  return data as T;
}

export const authApi = {
  requestSignInCode: (email: string) => api<{ success: boolean }>("/api/auth/email-otp/send-verification-otp", { method: "POST", body: JSON.stringify({ email, type: "sign-in" }) }),
  signInCode: (email: string, otp: string) => api("/api/auth/sign-in/email-otp", { method: "POST", body: JSON.stringify({ email, otp }) }),
  session: () => api<Session>("/api/auth/get-session"),
  profile: () => api<ViewerProfile>("/api/studio/profile"),
  signIn: (email: string, password: string, oauthQuery?: string) => api("/api/auth/sign-in/email", {
    method: "POST",
    body: JSON.stringify({ email, password, ...(oauthQuery ? { oauth_query: oauthQuery } : {}) }),
  }),
  signUp: (name: string, email: string, password: string, oauthQuery?: string) => api("/api/auth/sign-up/email", {
    method: "POST",
    body: JSON.stringify({ name, email, password, ...(oauthQuery ? { oauth_query: oauthQuery } : {}) }),
  }),
  sendOtp: (email: string, type: "email-verification" | "forget-password" = "email-verification", oauthQuery?: string) => api("/api/auth/email-otp/send-verification-otp", {
    method: "POST",
    body: JSON.stringify({ email, type, ...(oauthQuery ? { oauth_query: oauthQuery } : {}) }),
  }),
  verifyEmail: (email: string, otp: string, password: string, oauthQuery?: string) => api("/api/auth/email-otp/verify-email", {
    method: "POST",
    body: JSON.stringify({ email, otp, password, ...(oauthQuery ? { oauth_query: oauthQuery } : {}) }),
  }),
  resetPassword: (email: string, otp: string, password: string) => api("/api/auth/email-otp/reset-password", { method: "POST", body: JSON.stringify({ email, otp, password }) }),
  requestPasswordReset: (email: string) => api("/api/auth/email-otp/request-password-reset", { method: "POST", body: JSON.stringify({ email }) }),
  google: () => api<{ url?: string }>("/api/auth/sign-in/social", { method: "POST", body: JSON.stringify({ provider: "google", callbackURL: window.location.href }) }),
  signOut: () => api("/api/auth/sign-out", { method: "POST", body: "{}" }),
};

export function formatCount(value: number) {
  return new Intl.NumberFormat("en", { notation: value >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(value);
}

export function timeAgo(value: string | null) {
  if (!value) return "Draft";
  const seconds = Math.max(1, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31_536_000], ["month", 2_592_000], ["day", 86_400], ["hour", 3_600], ["minute", 60]];
  const [unit, size] = units.find(([, size]) => seconds >= size) ?? ["second", 1];
  return new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(-Math.floor(seconds / size), unit);
}
