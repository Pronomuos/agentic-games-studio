import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchComments } from "../../lib/game-social";
import { timeAgo } from "../../lib/api";
import { workspacePath, type WorkspaceWorld } from "../../lib/workspace";
import type { Comment } from "../../types";
import { Icon } from "../Icon";

type Note = { comment: Comment; world: WorkspaceWorld };
export function WorkspaceNotes({ worlds, onDiscuss }: { worlds: WorkspaceWorld[]; onDiscuss?: () => void }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const ids = worlds.filter((world) => world.publishedAt && world.visibility !== "private").slice(0, 5).map((world) => world.id).join(",");
  useEffect(() => {
    let active = true; setLoading(true); setFailed(false);
    const selected = ids ? ids.split(",").map((id) => worlds.find((world) => world.id === id)!) : [];
    void Promise.allSettled(selected.map(async (world) => ({ world, comments: await fetchComments(world.id, "new") }))).then((results) => {
      if (!active) return;
      const all = results.flatMap((result) => result.status === "fulfilled" ? result.value.comments.filter((comment) => !comment.deletedAt).map((comment) => ({ comment, world: result.value.world })) : []);
      setNotes(all.sort((a, b) => b.comment.createdAt.localeCompare(a.comment.createdAt)).slice(0, 2));
      setFailed(results.length > 0 && results.every((result) => result.status === "rejected")); setLoading(false);
    });
    return () => { active = false; };
    // World IDs identify this preview query. Metadata updates don't require reloading discussion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, attempt]);
  return <section className="workspace-panel workspace-notes">
    <div className="workspace-panel-heading"><h2>{onDiscuss ? "Recent comments" : "A few new notes"}</h2>{onDiscuss && <button type="button" onClick={onDiscuss}>View all<Icon name="arrow" /></button>}</div>
    {loading ? <p className="workspace-muted" role="status">Loading notes…</p> : failed ? <div className="workspace-muted" role="alert"><p>Couldn't load notes.</p><button type="button" className="world-text-button" onClick={() => setAttempt(attempt + 1)}>Try again</button></div> : notes.length ? notes.map(({ comment, world }) => <div className="workspace-note" key={comment.id}>
      <div className="workspace-note-person"><span className="world-avatar">{comment.author.avatarUrl ? <img src={comment.author.avatarUrl} alt="" /> : comment.author.displayName.slice(0, 1)}</span><strong>{comment.author.displayName}</strong><small>{timeAgo(comment.createdAt)}</small></div>
      <p>{comment.body}</p>
      <div className="workspace-note-footer">{!onDiscuss && <Link to={workspacePath(world.id)}>{world.title}</Link>}{onDiscuss ? <button type="button" onClick={onDiscuss}>Reply</button> : <Link className="workspace-note-reply" to={`${workspacePath(world.id)}?tab=comments`}>Reply</Link>}</div>
    </div>) : <p className="workspace-muted">A little quiet here. Notes from visitors will appear as people explore your worlds.</p>}
  </section>;
}
