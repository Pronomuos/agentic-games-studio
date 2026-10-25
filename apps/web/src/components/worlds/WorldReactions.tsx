import { SubscribeButton } from "./SubscribeButton";
import { Link } from "react-router-dom";
import { Icon } from "../Icon";
import { formatCount } from "../../lib/worlds";
import { copyLink, worldPath } from "../../lib/worlds";
import { useWorldEngagement } from "../../state/world-engagement";
import { useWorldLibrary } from "../../state/world-library";
import type { Game } from "../../types";

export function WorldReactions({ world, onComments, commentsOpen, share = true, save = true, commentCount }: { world: Game; onComments?: () => void; commentsOpen?: boolean; share?: boolean; save?: boolean; commentCount?: number }) {
  const engagement = useWorldEngagement(world);
  const library = useWorldLibrary();
  const saved = library.has(world.id);
  const comments = <><Icon name="message" /><span>{formatCount(commentCount ?? engagement.commentCount)}</span></>;
  return <div className="world-reactions">
    {world.visibility !== "private" && <><button type="button" className={`world-icon-button${engagement.liked ? " is-liked" : ""}`} disabled={engagement.busy} aria-pressed={engagement.liked} aria-label={`${engagement.liked ? "Unlike" : "Like"} ${world.title}`} onClick={() => void engagement.toggleLike()}><Icon name="heart" /><span>{formatCount(engagement.likeCount)}</span></button>
    {onComments ? <button type="button" className="world-icon-button" aria-label={`Comments on ${world.title}`} aria-expanded={commentsOpen} onClick={onComments}>{comments}</button> : <Link className="world-icon-button" to={worldPath(world) + "#comments"} aria-label={`Comments on ${world.title}`}>{comments}</Link>}</>}
    {world.visibility !== "private" && <span className="world-reactions-subscription"><SubscribeButton creator={world.creator} /></span>}
    {share && <button type="button" className="world-icon-button world-reactions-share" aria-label={`Share ${world.title}`} disabled={world.visibility === "private"} onClick={() => void copyLink(worldPath(world))}><Icon name="share" /></button>}
    {save && <button type="button" className="world-icon-button world-reactions-save" aria-label={`${saved ? "Unsave" : "Save"} ${world.title}`} aria-pressed={saved} onClick={() => library.toggle(world)}><Icon name="bookmark" /></button>}
  </div>;
}
