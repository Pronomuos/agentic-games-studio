import { useEffect, useRef, useState } from "react";

type Game = {
  gameId: string;
  title: string;
  published: boolean;
  draftPlayUrl: string | null;
  deployment?: { id: string; status: string; errorCode: string | null; errorMessage: string | null } | null;
};
type Pairing = { id: string; code: string; status?: string; deviceName?: string | null; expiresAt: string };
type Device = { id: string; name: string; revokedAt: string | null };

export function CreatorStudio({
  apiUrl, initData, onBack, onBuildWithFlumen,
}: {
  apiUrl: string; initData: string; onBack: () => void; onBuildWithFlumen: () => void;
}) {
  const [choice, setChoice] = useState<"choose" | "external">("choose");
  const [title, setTitle] = useState("");
  const [games, setGames] = useState<Game[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const pendingCreation = useRef<{ title: string; key: string } | null>(null);

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${apiUrl}${path}`, {
      ...init,
      headers: {
        "x-telegram-init-data": initData,
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
    const body = await response.json() as T & { error?: string };
    if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
    return body;
  }

  async function refresh() {
    if (!initData) return;
    const [nextGames, nextDevices] = await Promise.all([
      request<Game[]>("/creator/games"),
      request<Device[]>("/creator/devices"),
    ]);
    setGames((current) => nextGames.map((game) => ({
      ...game, deployment: current.find((item) => item.gameId === game.gameId)?.deployment,
    })));
    setDevices(nextDevices.filter((device) => !device.revokedAt));
  }

  useEffect(() => {
    if (choice !== "external" || !initData) return;
    void refresh().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)));
    const timer = window.setInterval(() => {
      void refresh().catch(() => undefined);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [choice, initData]);

  useEffect(() => {
    if (!pairing || !initData || pairing.status === "consumed") return;
    const timer = window.setInterval(() => {
      void request<Pairing>(`/creator/link-codes/${pairing.id}`).then((next) => {
        setPairing((current) => current?.id === next.id ? { ...current, ...next } : current);
      }).catch(() => undefined);
    }, 2_000);
    return () => window.clearInterval(timer);
  }, [pairing?.id, pairing?.status, initData]);

  useEffect(() => {
    if (!selected || !initData || choice !== "external") return;
    const load = () => void request<Game>(`/creator/games/${selected}`).then((next) => {
      setGames((current) => current.map((game) => game.gameId === selected ? next : game));
    }).catch(() => undefined);
    load();
    const timer = window.setInterval(load, 3_000);
    return () => window.clearInterval(timer);
  }, [selected, initData, choice]);

  async function createGame() {
    const normalized = title.trim();
    if (!normalized || busy) return;
    setBusy(true); setError(null);
    try {
      if (pendingCreation.current?.title !== normalized) {
        pendingCreation.current = { title: normalized, key: crypto.randomUUID() };
      }
      const game = await request<Game>("/creator/games", {
        method: "POST",
        body: JSON.stringify({ title: normalized, idempotencyKey: pendingCreation.current.key }),
      });
      pendingCreation.current = null;
      setGames((current) => [game, ...current]);
      setSelected(game.gameId);
      setTitle("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }

  async function createCode() {
    setBusy(true); setError(null);
    try { setPairing(await request<Pairing>("/creator/link-codes", { method: "POST", body: "{}" })); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }

  async function approve() {
    if (!pairing || busy) return;
    setBusy(true); setError(null);
    try {
      await request(`/creator/link-codes/${pairing.id}/approve`, { method: "POST", body: "{}" });
      setPairing({ ...pairing, status: "approved" });
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }

  async function publish(game: Game) {
    setBusy(true); setError(null);
    try {
      await request(`/games/${game.gameId}/publish`, {
        method: "POST", body: JSON.stringify({ title: game.title }),
      });
      await refresh();
      setGames((current) => current.map((item) => item.gameId === game.gameId ? { ...item, published: true } : item));
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }

  const game = games.find((item) => item.gameId === selected);
  const instructions = selected
    ? `Подключи Flumen MCP: npx -y @flumen/creator-tools mcp. В Mini App получи код привязки, вызови connect_flumen с этим кодом и дождись моего подтверждения. Игра уже создана; её game_id: ${selected}. Собери готовый WebGL/HTML5 экспорт с index.html в корне, вызови deploy_preview с game_id и build_dir, затем deployment_status. Если проверка вернёт ошибку — исправь проект и повтори. Публиковать игру буду я в Mini App.`
    : "";

  async function copyInstructions() {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(instructions);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setError("Не удалось скопировать автоматически — открой инструкцию ниже.");
    }
  }

  return (
    <main className="creator-studio">
      <header className="creator-header">
        <button type="button" className="creator-back" onClick={onBack}>← Каталог</button>
        <strong>flumen · create</strong>
      </header>
      {choice === "choose" ? (
        <section className="creator-panel">
          <span className="creator-kicker">MAKE SOMETHING PLAYABLE</span>
          <h1>Создай игру<br />по-своему.</h1>
          <button type="button" className="creator-option" onClick={onBuildWithFlumen}>
            <strong>Создать с Flumen →</strong>
            <span>Опиши идею в Telegram — мы соберём игру вместе.</span>
          </button>
          <button type="button" className="creator-option" onClick={() => setChoice("external")}>
            <strong>Опубликовать из своего агента →</strong>
            <span>Codex, Claude и другие агенты загружают готовую Web-игру в черновик.</span>
          </button>
        </section>
      ) : !initData ? (
        <section className="creator-panel"><h1>Открой Flumen в Telegram</h1><p>Для привязки агента и публикации нужна проверенная Telegram-сессия Mini App.</p></section>
      ) : (
        <section className="creator-panel">
          <span className="creator-kicker">PUBLISH FROM YOUR AGENT</span>
          <h1>Твои игры</h1>
          {error && <p className="creator-error" role="alert">{error}</p>}
          <form className="creator-new" onSubmit={(event) => { event.preventDefault(); void createGame(); }}>
            <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} placeholder="Название новой игры" aria-label="Название новой игры" />
            <button type="submit" disabled={busy || !title.trim()}>Создать черновик</button>
          </form>
          {games.length > 0 && <div className="creator-games">
            {games.map((item) => <button type="button" className={selected === item.gameId ? "selected" : ""} key={item.gameId} onClick={() => setSelected(item.gameId)}>
              <strong>{item.title}</strong><small>{item.published ? "Опубликована" : "Черновик"}</small>
            </button>)}
          </div>}
          {game && <div className="creator-steps">
            <h2>{game.title}</h2>
            <p>1. Подключи своего агента через MCP или CLI.</p>
            {pairing && pairing.status !== "consumed" && pairing.status !== "expired" ? <div className="creator-code">
              <span>Одноразовый код</span><strong>{pairing.code}</strong>
              <small>Действует до {new Date(pairing.expiresAt).toLocaleTimeString()}</small>
              {pairing.status === "claimed" && <><p>Устройство «{pairing.deviceName}» запрашивает доступ ко всем твоим черновикам.</p><button type="button" onClick={() => void approve()} disabled={busy}>Подтвердить устройство</button></>}
              {pairing.status === "approved" && <p>Подтверждено. Агент может завершить подключение.</p>}
            </div> : <button type="button" onClick={() => void createCode()} disabled={busy}>Получить код привязки</button>}
            <p>2. Скопируй инструкцию в Codex, Claude или другой агент.</p>
            <button type="button" onClick={() => void copyInstructions()}>{copied ? "Скопировано" : "Скопировать инструкцию"}</button>
            <details><summary>Инструкция</summary><p className="creator-instructions">{instructions}</p></details>
            <p>CLI: <code>npx -y @flumen/creator-tools connect КОД</code>, затем <code>npx -y @flumen/creator-tools deploy --game {game.gameId} --dir dist</code>.</p>
            <p>3. Проверь загрузку и опубликуй.</p>
            <p>Статус: <strong>{game.deployment?.status ?? "Ожидаем загрузку"}</strong></p>
            {game.deployment?.status === "failed" && <p className="creator-error">{game.deployment.errorCode}: {game.deployment.errorMessage}</p>}
            {game.draftPlayUrl && <><a href={game.draftPlayUrl} target="_blank" rel="noopener noreferrer">Открыть предпросмотр ↗</a><button type="button" onClick={() => void publish(game)} disabled={busy}>Опубликовать игру</button></>}
          </div>}
          {devices.length > 0 && <details className="creator-devices"><summary>Подключённые устройства ({devices.length})</summary>{devices.map((device) => <div key={device.id}><span>{device.name}</span><button type="button" onClick={() => void request(`/creator/devices/${device.id}`, { method: "DELETE" }).then(refresh).catch((cause: unknown) => setError(String(cause)))}>Отключить</button></div>)}</details>}
        </section>
      )}
    </main>
  );
}
