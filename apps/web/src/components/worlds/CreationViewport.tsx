export function CreationViewport({ src, title, isolated, allowForms = false }: { src: string; title: string; isolated: boolean; allowForms?: boolean }) {
  return <div className="world-game-viewport">
    {/* Resize the existing iframe with its stage; fullscreen never replaces the game document. */}
    <iframe src={src} title={title} sandbox={`allow-scripts allow-pointer-lock${allowForms ? " allow-forms" : ""}${isolated ? " allow-same-origin" : ""}`} allow="autoplay; fullscreen; gamepad" allowFullScreen />
  </div>;
}
