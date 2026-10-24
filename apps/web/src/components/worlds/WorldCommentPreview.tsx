import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchComments } from "../../lib/game-social";
import { worldPath } from "../../lib/worlds";
import type { Comment, Game } from "../../types";
import { Icon } from "../Icon";

export function WorldCommentPreview({ world }: { world: Game }) {
  const [comment, setComment] = useState<Comment | null>(null);
  useEffect(() => {
    let active = true;
    fetchComments(world.id, "top").then((rows) => { if (active) setComment(rows.find((row) => row.body && !row.deletedAt) ?? null); }).catch(() => {});
    return () => { active = false; };
  }, [world.id]);
  return <div className="world-feed-conversation">
    {comment && <><Link className="world-feed-comment-avatar" to={`/@${comment.author.handle}`} aria-label={comment.author.displayName}>{comment.author.avatarUrl ? <img src={comment.author.avatarUrl} alt="" /> : comment.author.displayName.slice(0, 1)}</Link><p><Link to={`/@${comment.author.handle}`}>{comment.author.displayName}</Link> {comment.body}</p></>}
    <Link className="world-conversation-link" to={worldPath(world) + "#comments"}>{comment ? "View conversation" : "Join the conversation"}<Icon name="arrow" /></Link>
  </div>;
}
