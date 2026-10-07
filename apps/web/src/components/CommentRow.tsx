import { useState, type FormEvent } from "react";
import { timeAgo } from "../lib/api";
import { postComment, toggleCommentLike } from "../lib/game-social";
import { useAuth } from "../state/auth";
import type { Comment } from "../types";

export function CommentRow({
  comment,
  gameId,
  reload,
  reply = false,
  variant = "default",
}: {
  comment: Comment;
  gameId: string;
  reload: () => Promise<void>;
  reply?: boolean;
  variant?: "default" | "clip";
}) {
  const { session, showAuth } = useAuth();
  const [answering, setAnswering] = useState(false);
  const [text, setText] = useState("");

  const like = async () => {
    if (!session) return showAuth();
    await toggleCommentLike(comment.id, comment.liked);
    await reload();
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return showAuth();
    const body = text.trim();
    if (!body) return;
    await postComment(gameId, body, comment.id);
    setText("");
    setAnswering(false);
    await reload();
  };

  return (
    <div className={`comment ${reply ? "reply" : ""} ${variant === "clip" ? "comment-clip" : ""}`}>
      <span className="mini-avatar">
        {comment.author.avatarUrl ? <img src={comment.author.avatarUrl} alt="" /> : comment.author.displayName.slice(0, 1)}
      </span>
      <div className="comment-body">
        <div>
          <b>@{comment.author.handle}</b>
          <small>{timeAgo(comment.createdAt)}</small>
        </div>
        <p>{comment.body ?? <i>Comment removed</i>}</p>
        {comment.body && (
          <div className="comment-actions">
            <button className={comment.liked ? "active" : ""} onClick={like}>
              ♥ {comment.likeCount || ""}
            </button>
            {!reply && (
              <button onClick={() => (session ? setAnswering(!answering) : showAuth())}>Reply</button>
            )}
          </div>
        )}
        {answering && (
          <form className="reply-form" onSubmit={send}>
            <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Your reply" />
            <button disabled={!text.trim()}>Reply</button>
          </form>
        )}
        {comment.replies?.map((item) => (
          <CommentRow comment={item} gameId={gameId} reload={reload} reply variant={variant} key={item.id} />
        ))}
      </div>
    </div>
  );
}
