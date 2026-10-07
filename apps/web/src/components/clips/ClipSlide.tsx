import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CommentsDock, FeedCommentsTeaser } from "./CommentsSheet";
import { Icon } from "../Icon";
import { formatCount } from "../../lib/api";
import { fetchGameDetail, recordPlay, shareGame, toggleCreatorFollow, toggleGameLike } from "../../lib/game-social";
import { useAuth } from "../../state/auth";
import type { Game, GameDetail } from "../../types";

const gradients = ["#673de6,#ff4fa7", "#107f7a,#65dda6", "#ee6c2f,#ffd041", "#3359c9,#54caff", "#7e3a98,#fbafdc"];

export function ClipSlide({
  game,
  active,
  prefetch,
  onOpenComments,
  onCloseComments,
  commentsOpen = false,
  hideCommentsTeaser = false,
  wideLayout = false,
}: {
  game: Game;
  active: boolean;
  prefetch: boolean;
  onOpenComments: () => void;
  onCloseComments: () => void;
  commentsOpen?: boolean;
  hideCommentsTeaser?: boolean;
  /** Wide viewport: side dock UX only — slide UI unchanged. */
  wideLayout?: boolean;
}) {
  const { session, showAuth } = useAuth();
  const [detail, setDetail] = useState<GameDetail | null>(null);
  const [playing, setPlaying] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!active) setPlaying(false);
  }, [active]);

  useEffect(() => {
    if (!active && !prefetch) return;
    let cancelled = false;
    void fetchGameDetail(game.id)
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [game.id, active, prefetch]);

  const gradient = gradients[game.id.charCodeAt(game.id.length - 1) % gradients.length];
  const coverStyle = game.thumbnailUrl
    ? { backgroundImage: `linear-gradient(#1116,#111a),url(${game.thumbnailUrl})` }
    : { background: `linear-gradient(135deg, ${gradient})` };

  const play = async () => {
    if (!detail?.playUrl) return;
    setPlaying(true);
    const result = await recordPlay(game.id).catch(() => null);
    if (result?.counted) {
      setDetail((current) => current ? { ...current, playCount: current.playCount + 1 } : current);
    }
  };

  const like = async () => {
    const state = detail ?? (await fetchGameDetail(game.id));
    if (!session) return showAuth(like);
    const result = await toggleGameLike(game.id, state.liked);
    const next = { ...state, liked: result.liked, likeCount: result.likeCount };
    setDetail(next);
  };

  const follow = async () => {
    const state = detail ?? (await fetchGameDetail(game.id));
    if (!session) return showAuth(follow);
    const result = await toggleCreatorFollow(state.creator.id, state.followingCreator);
    const next = { ...state, followingCreator: result.following };
    setDetail(next);
  };

  const share = () => {
    const url = `${window.location.origin}/games/${game.id}/${game.slug}`;
    void shareGame(game.title, url);
  };

  const liked = detail?.liked ?? false;
  const likeCount = detail?.likeCount ?? game.likeCount;
  const following = detail?.followingCreator ?? false;

  const slide = (
    <section className={`feed-slide ${active ? "feed-slide-active" : ""}`} data-game-id={game.id}>
      <div className="feed-stage">
        {active && playing && detail?.playUrl ? (
          <iframe
            src={detail.playUrl}
            title={game.title}
            sandbox="allow-scripts allow-pointer-lock"
            allow="fullscreen; gamepad"
          />
        ) : (
          <button type="button" className="feed-poster" style={coverStyle} onClick={play} disabled={!detail?.playUrl && prefetch}>
            <span className="giant-play">▶</span>
            <b>{detail?.playUrl ? "Play" : "…"}</b>
          </button>
        )}
      </div>

      <div className="feed-rail">
        <Link to={`/@${game.creator.handle}`} className="feed-rail-avatar">
          {game.creator.avatarUrl ? <img src={game.creator.avatarUrl} alt="" /> : game.creator.displayName.slice(0, 1)}
        </Link>
        <button type="button" className={`feed-rail-btn ${liked ? "liked" : ""}`} onClick={like} aria-label="Like">
          <Icon name="heart" />
          <span>{formatCount(likeCount)}</span>
        </button>
        <button
          type="button"
          className={`feed-rail-btn ${commentsOpen ? "comments-open" : ""}`}
          onClick={onOpenComments}
          aria-label="Comments"
          aria-pressed={commentsOpen}
        >
          <Icon name="message" />
          <span>{formatCount(game.commentCount)}</span>
        </button>
        <button type="button" className="feed-rail-btn" onClick={share} aria-label="Share">
          <Icon name="share" />
        </button>
        <Link to={`/games/${game.id}/${game.slug}`} className="feed-rail-btn feed-rail-link" aria-label="Game page">
          <Icon name="info" />
        </Link>
      </div>

      <div className="feed-meta">
        <div className="feed-meta-top">
          <Link to={`/@${game.creator.handle}`} className="feed-creator">
            @{game.creator.handle}
          </Link>
          <button type="button" className={following ? "feed-follow subscribed" : "feed-follow"} onClick={follow}>
            {following ? "Following" : "Follow"}
          </button>
        </div>
        <h2 className="feed-title">{game.title}</h2>
        <p className={`feed-desc ${expanded ? "expanded" : ""}`}>{game.description || "The creator has not added a description yet."}</p>
        {game.description && game.description.length > 80 && (
          <button type="button" className="feed-desc-toggle" onClick={() => setExpanded(!expanded)}>
            {expanded ? "Show less" : "More"}
          </button>
        )}
        <div className="feed-tags">
          {game.tags.slice(0, 4).map((tag) => (
            <span key={tag}>#{tag}</span>
          ))}
        </div>
        <FeedCommentsTeaser
          gameId={game.id}
          commentCount={game.commentCount}
          active={active}
          onOpen={onOpenComments}
          hidden={hideCommentsTeaser}
        />
      </div>
    </section>
  );

  if (!wideLayout || !commentsOpen || !active) return slide;

  return (
    <div className="feed-slide-cluster">
      {slide}
      <CommentsDock
        gameId={game.id}
        gameTitle={game.title}
        commentCount={game.commentCount}
        onClose={onCloseComments}
      />
    </div>
  );
}
