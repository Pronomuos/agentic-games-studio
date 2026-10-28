export function scopePermissions(scope: string) {
  const labels: Record<string, { title: string; description: string; icon: string }> = {
    "games:read": { title: "View your creations and drafts", description: "Read your published creations and saved drafts.", icon: "eye" },
    "games:write": { title: "Create and edit your creations", description: "Change creation details and covers for you.", icon: "edit" },
    "games:publish": { title: "Publish and update your creations", description: "Upload new creations and publish updates for you.", icon: "upload" },
    offline_access: { title: "Stay connected until you revoke access", description: "Keep access until you remove this connection.", icon: "link" },
    openid: { title: "Identify your account", description: "Confirm which Flumen account is connected.", icon: "profile" },
    profile: { title: "Read your profile", description: "View your name and public profile information.", icon: "users" },
    email: { title: "View your email address", description: "Read the email address on your account.", icon: "info" },
  };
  return [...new Set(scope.split(/\s+/).filter(Boolean))].map((name) => ({ scope: name, ...(labels[name] ?? { title: name, description: "Additional access requested by this tool.", icon: "info" }) }));
}
