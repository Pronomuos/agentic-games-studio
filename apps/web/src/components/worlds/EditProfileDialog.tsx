import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Profile } from "../../types";
import { api } from "../../lib/api";
import { Icon } from "../Icon";
import { showToast } from "../../lib/toast";

export function EditProfileDialog({ profile, onClose, onSave }: { profile: Profile; onClose: () => void; onSave: (value: Profile) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(profile.displayName);
  const [bio, setBio] = useState(profile.bio);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { const el = dialog.current; el?.showModal(); return () => el?.close(); }, []);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const value = await api<Profile>("/api/studio/profile", { method: "PATCH", body: JSON.stringify({ displayName: name.trim(), bio: bio.trim() }) });
      onSave({ ...profile, ...value }); showToast("Your profile feels a little more like you."); onClose();
    } catch { setError("Couldn't save your profile. Please try again."); } finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="world-dialog" onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form onSubmit={submit}>
      <div className="world-dialog-heading"><h2>A little about you</h2><button type="button" className="world-icon-button" onClick={onClose} aria-label="Close edit profile"><Icon name="close" /></button></div>
      <p>Make this little corner of the internet yours.</p>
      <label>Your name<input autoFocus required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label>About you<textarea maxLength={500} rows={4} value={bio} onChange={(event) => setBio(event.target.value)} /></label>
      {error && <p role="alert" className="world-form-error">{error}</p>}
      <div className="world-dialog-actions"><button type="button" className="world-button" onClick={onClose}>Cancel</button><button className="world-button primary-world" disabled={busy || !name.trim()}>{busy ? "Saving…" : "Save changes"}</button></div>
    </form>
  </dialog>;
}
