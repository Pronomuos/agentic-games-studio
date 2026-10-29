import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { feedGameShareUrl } from "../lib/feed-path";
import { shareGame } from "../lib/game-social";
import "./share-game.css";

export function ShareGameDialog({ gameId, title, onClose }: { gameId: string; title: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const url = feedGameShareUrl(gameId);
  const tweetUrl = `https://twitter.com/intent/tweet?${new URLSearchParams({ text: `Play ${title} on Flumen`, url })}`;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return createPortal(
    <dialog ref={dialog} aria-label="Share creation" className="share-game-dialog" onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="share-game-content">
        <button type="button" className="modal-close" aria-label="Close sharing" onClick={onClose}>×</button>
        <h2>Share creation</h2>
        <p>{title}</p>
        <a className="share-game-x" href={tweetUrl} target="_blank" rel="noopener noreferrer">Post on X ↗</a>
        <div className="share-game-link"><input aria-label="Creation link" readOnly value={url} onFocus={(event) => event.target.select()} /><button type="button" onClick={() => { void shareGame(title, url); }}>Copy link</button></div>
      </div>
    </dialog>,
    document.body,
  );
}
