import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { GameCard } from "../components/GameCard";
import { CommentRow } from "../components/CommentRow";
import { formatCount, timeAgo } from "../lib/api";
import {
  fetchComments,
  fetchGameDetail,
  postComment,
  recordPlay,
  shareGame,
  toggleCreatorFollow,
  toggleGameLike,
} from "../lib/game-social";
import { useAuth } from "../state/auth";
import type { Comment, GameDetail } from "../types";

export function GamePage() {
  const { gameId = "" } = useParams();
  const { session, showAuth } = useAuth();
  const [game, setGame] = useState<GameDetail | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [playing, setPlaying] = useState(false);
  const [sort, setSort] = useState("top");
  const [comment, setComment] = useState("");

  const loadComments = () => fetchComments(gameId, sort).then(setComments);

  useEffect(() => {
    setPlaying(false);
    void fetchGameDetail(gameId).then(setGame);
  }, [gameId]);

  useEffect(() => {
    void loadComments();
  }, [gameId, sort]);

  if (!game) return <div className="page"><div className="player-shell skeleton-player" /></div>;

  const play = async () => {
    setPlaying(true);
    const result = await recordPlay(game.id).catch(() => null);
    if (result?.counted) setGame((current) => current ? { ...current, playCount: current.playCount + 1 } : current);
  };

  const like = async () => {
    if (!session) return showAuth(like);
    const result = await toggleGameLike(game.id, game.liked);
    setGame({ ...game, liked: result.liked, likeCount: result.likeCount });
  };

  const follow = async () => {
    if (!session) return showAuth(follow);
    const result = await toggleCreatorFollow(game.creator.id, game.followingCreator);
    setGame({ ...game, followingCreator: result.following });
  };

  const sendComment = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return showAuth();
    if (!comment.trim()) return;
    await postComment(game.id, comment.trim());
    setComment("");
    await loadComments();
  };

  const share = () => void shareGame(game.title, location.href);

  return (
    <div className="page game-page">
      <div className="watch-layout">
        <div>
          <Link to={`/?game=${game.id}`} className="back-link feed-back-link">
            ← Watch in feed
          </Link>
          <section className="player-shell">
            {playing ? (
              <iframe
                src={game.playUrl}
                title={game.title}
                sandbox="allow-scripts allow-pointer-lock"
                allow="fullscreen; gamepad"
              />
            ) : (
              <button
                className="player-cover"
                onClick={play}
                style={game.thumbnailUrl ? { backgroundImage: `linear-gradient(#1113,#1118),url(${game.thumbnailUrl})` } : undefined}
              >
                <span className="giant-play">▶</span>
                <b>Play {game.title}</b>
                <small>The game opens right here</small>
              </button>
            )}
          </section>
          <h1 className="watch-title">{game.title}</h1>
          <div className="watch-actions">
            <Link to={`/@${game.creator.handle}`} className="creator-chip">
              <span className="mini-avatar">
                {game.creator.avatarUrl ? <img src={game.creator.avatarUrl} alt="" /> : game.creator.displayName.slice(0, 1)}
              </span>
              <span>
                <b>{game.creator.displayName}</b>
                <small>@{game.creator.handle}</small>
              </span>
            </Link>
            <button className={game.followingCreator ? "subscribed" : "subscribe"} onClick={follow}>
              {game.followingCreator ? "Following" : "Follow"}
            </button>
            <div className="action-spacer" />
            <button className={`pill-action ${game.liked ? "active" : ""}`} onClick={like}>
              ♥ {formatCount(game.likeCount)}
            </button>
            <button className="pill-action" onClick={share}>
              ↗ Share
            </button>
          </div>
          <div className="description-box">
            <b>
              {formatCount(game.playCount)} plays · {timeAgo(game.publishedAt)}
            </b>
            <p>{game.description || "The creator has not added a description yet."}</p>
            <div className="tag-list">
              {game.tags.map((tag) => (
                <span key={tag}>#{tag}</span>
              ))}
            </div>
          </div>
          <section className="comments">
            <div className="comments-head">
              <h2>{formatCount(game.commentCount)} comments</h2>
              <select value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="top">Top comments</option>
                <option value="new">Newest</option>
              </select>
            </div>
            <form className="comment-form" onSubmit={sendComment}>
              <div className="mini-avatar">{session?.user.name.slice(0, 1) ?? "?"}</div>
              <input
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder={session ? "Add a comment" : "Sign in to comment"}
                onFocus={() => !session && showAuth()}
              />
              <button disabled={!comment.trim()}>Post</button>
            </form>
            <div className="comment-list">
              {comments.map((item) => (
                <CommentRow comment={item} gameId={game.id} reload={loadComments} key={item.id} />
              ))}
            </div>
          </section>
        </div>
        <aside className="related-panel">
          <h3>Related games</h3>
          {game.related.map((item) => (
            <GameCard game={item} compact key={item.id} />
          ))}
        </aside>
      </div>
    </div>
  );
}
