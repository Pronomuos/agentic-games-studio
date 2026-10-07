import { useCallback, useEffect, useRef, useState } from "react";
import { fetchGameDetail, recordPlay, saveGame, shareGame, toggleCreatorFollow, toggleGameLike } from "../../lib/game-social";
import { useAuth } from "../../state/auth";
import type { Game, GameDetail } from "../../types";

const gradients = ["#673de6,#ff4fa7", "#107f7a,#65dda6", "#ee6c2f,#ffd041", "#3359c9,#54caff", "#7e3a98,#fbafdc"];
export function useClipSlideCore({
  game,
  active,
  prefetch,
  volume: _volume,
  muted: _muted,
}: {
  game: Game;
  active: boolean;
  prefetch: boolean;
  volume: number;
  muted: boolean;
}) {
  const { session, showAuth } = useAuth();
  const [detail, setDetail] = useState<GameDetail | null>(null);
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [iframeSrc, setIframeSrc] = useState<string | null>(null);
  const slideRef = useRef<HTMLElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    setIframeSrc(null);
  }, [game.id]);

  useEffect(() => {
    if (!active) {
      setIframeSrc(null);
      return;
    }
    if (!detail?.playUrl) return;
    setIframeSrc((current) => current ?? detail.playUrl);
  }, [active, detail?.playUrl]);

  // TEMP: feed master volume + pause sync disabled — re-enable when games use flumen:audio / flumen:playback.
  // const syncAudio = useCallback(() => {
  //   iframeRef.current?.contentWindow?.postMessage({ type: "flumen:audio", muted, volume }, "*");
  // }, [muted, volume]);
  // const syncPlayback = useCallback(() => {
  //   iframeRef.current?.contentWindow?.postMessage({ type: "flumen:playback", paused }, "*");
  // }, [paused]);
  // useEffect(() => {
  //   if (playing) syncAudio();
  // }, [playing, syncAudio]);
  // useEffect(() => {
  //   if (playing) syncPlayback();
  // }, [playing, syncPlayback]);
  const syncAudio = useCallback(() => {}, []);
  const syncPlayback = useCallback(() => {}, []);

  useEffect(() => {
    if (!active) {
      setPlaying(false);
      setPaused(false);
      setFullscreen(false);
      return;
    }
    if (!detail?.playUrl || playing) return;
    void (async () => {
      setPlaying(true);
      setPaused(false);
      const result = await recordPlay(game.id).catch(() => null);
      if (result?.counted) {
        setDetail((current) => (current ? { ...current, playCount: current.playCount + 1 } : current));
      }
    })();
  }, [active, detail?.playUrl, game.id, playing]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && fullscreen) setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  useEffect(() => {
    if (!fullscreen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [fullscreen]);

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
    setPaused(false);
    const result = await recordPlay(game.id).catch(() => null);
    if (result?.counted) {
      setDetail((current) => current ? { ...current, playCount: current.playCount + 1 } : current);
    }
  };

  const like = async () => {
    const state = detail ?? (await fetchGameDetail(game.id));
    if (!session) return showAuth(like);
    const result = await toggleGameLike(game.id, state.liked);
    setDetail({ ...state, liked: result.liked, likeCount: result.likeCount });
  };

  const follow = async () => {
    const state = detail ?? (await fetchGameDetail(game.id));
    if (!session) return showAuth(follow);
    const result = await toggleCreatorFollow(state.creator.id, state.followingCreator);
    setDetail({ ...state, followingCreator: result.following });
  };

  const share = () => {
    const url = `${window.location.origin}/games/${game.id}/${game.slug}`;
    void shareGame(game.title, url);
  };

  const save = () => {
    saveGame(game.id);
  };

  const toggleFullscreen = () => setFullscreen((current) => !current);
  // TEMP: pause toggle disabled
  const togglePaused = () => {};

  const liked = detail?.liked ?? false;
  const likeCount = detail?.likeCount ?? game.likeCount;
  const following = detail?.followingCreator ?? false;

  return {
    slideRef,
    iframeRef,
    detail,
    iframeSrc,
    playing,
    paused,
    fullscreen,
    coverStyle,
    play,
    like,
    follow,
    share,
    save,
    toggleFullscreen,
    togglePaused,
    syncAudio,
    syncPlayback,
    liked,
    likeCount,
    following,
  };
}
