const TOAST_MS = 3200;

function getHost() {
  return document.getElementById("app-toast-host");
}

export function showToast(message: string, variant: "success" | "error" = "success") {
  const host = getHost();
  if (!host) return;

  const el = document.createElement("div");
  el.className = `app-toast app-toast-${variant}`;
  el.setAttribute("role", "status");
  el.textContent = message;
  host.appendChild(el);

  requestAnimationFrame(() => el.classList.add("visible"));

  const dismiss = () => {
    el.classList.remove("visible");
    window.setTimeout(() => el.remove(), 220);
  };

  const timer = window.setTimeout(dismiss, TOAST_MS);
  el.addEventListener("click", () => {
    window.clearTimeout(timer);
    dismiss();
  });
}
