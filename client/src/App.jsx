import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, Bot, Crown, Dices, DoorOpen, LogIn, LogOut, Play, Plus, RotateCcw, Search, Send, Swords, Volume2, VolumeX, X } from "lucide-react";
import { api } from "./api";
import { socket } from "./socket";
import { suitColor, suitSymbol, teamClass } from "./cards";
import { isSoundMuted, playSound, setSoundMuted } from "./sounds";

const stored = {
  get gameId() {
    return localStorage.getItem("pinki.gameId");
  },
  get playerId() {
    return localStorage.getItem("pinki.playerId");
  },
  get code() {
    return localStorage.getItem("pinki.code") || "";
  },
  get playerName() {
    return localStorage.getItem("pinki.playerName") || "";
  },
  setPlayer(player) {
    localStorage.setItem("pinki.playerId", player.id);
    localStorage.setItem("pinki.playerName", player.name);
  },
  setGame(game) {
    localStorage.setItem("pinki.gameId", game.id);
    localStorage.setItem("pinki.code", game.code);
  },
  clearSession() {
    localStorage.removeItem("pinki.gameId");
    localStorage.removeItem("pinki.code");
    localStorage.removeItem("pinki.playerId");
  }
};

export default function App() {
  const [game, setGame] = useState(null);
  const [player, setPlayer] = useState(null);
  const [name, setName] = useState(localStorage.getItem("pinki.playerName") || "");
  const [code, setCode] = useState(stored.code);
  const [selected, setSelected] = useState([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(Boolean(stored.gameId && stored.playerId));
  const [savedSession, setSavedSession] = useState(() => getSavedSession());
  const [soundMuted, setSoundMutedState] = useState(() => isSoundMuted());
  const [toasts, setToasts] = useState([]);
  const [lobbyView, setLobbyView] = useState("modes");
  const [matchmaking, setMatchmaking] = useState({ searching: false, position: 0, playersSearching: 0 });

  const myHand = useMemo(() => game?.round?.hands?.[player?.id] || [], [game, player]);
  const selectedCards = useMemo(() => myHand.filter((card) => selected.includes(card.id)), [myHand, selected]);
  const selectedPreview = useMemo(() => previewCombination(selectedCards), [selectedCards]);
  const currentPlayer = game?.players?.find((item) => item.seat === game?.round?.currentSeat);
  const isMyTurn = currentPlayer?.id === player?.id && game?.round?.status === "active";
  const hasDrawn = game?.round?.pendingDrawPlayerId === player?.id;
  const viewport = useViewportSize();
  const compactTable = viewport.width < 760 || viewport.height < 760;
  const mobileTable = viewport.width < 640;

  useEffect(() => {
    localStorage.setItem("pinki.playerName", name);
    setSavedSession(getSavedSession());
  }, [name]);

  useEffect(() => {
    let cancelled = false;
    async function restoreSession() {
      if (!stored.gameId || !stored.playerId) {
        setRestoring(false);
        return;
      }
      try {
        const data = await api(`/api/games/${stored.gameId}?playerId=${stored.playerId}`);
        if (!data.viewer) throw new Error("Saved player was not found in that room.");
        if (cancelled) return;
        setPlayer(data.viewer);
        setGame(data);
        setCode(data.code);
        setSavedSession(getSavedSession());
      } catch {
        stored.clearSession();
        setSavedSession(getSavedSession());
        if (!cancelled) setMessage("Saved room could not be restored. Join with a room code to continue.");
      } finally {
        if (!cancelled) setRestoring(false);
      }
    }
    restoreSession();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleMatched = ({ game: matchedGame, player: matchedPlayer }) => {
      stored.setPlayer(matchedPlayer);
      stored.setGame(matchedGame);
      setSavedSession(getSavedSession());
      setPlayer(matchedPlayer);
      setGame(matchedGame);
      setCode(matchedGame.code);
      setMatchmaking({ searching: false, position: 0, playersSearching: 0 });
      playSound("shuffle");
    };
    const handleStatus = (status) => {
      setMatchmaking({
        searching: Boolean(status.searching),
        position: status.position || 0,
        playersSearching: status.playersSearching || 0
      });
    };
    socket.on("matchmaking:matched", handleMatched);
    socket.on("matchmaking:status", handleStatus);
    return () => {
      socket.off("matchmaking:matched", handleMatched);
      socket.off("matchmaking:status", handleStatus);
    };
  }, []);

  useEffect(() => {
    if (!game || !player) return;
    socket.connect();
    socket.emit("room:join", { gameId: game.id, playerId: player.id });
    const refresh = async ({ gameId }) => {
      if (gameId !== game.id) return;
      const data = await api(`/api/games/${game.id}?playerId=${player.id}`);
      setGame(data);
      if (data.viewer) setPlayer(data.viewer);
    };
    socket.on("game:update", refresh);
    const soundEvents = {
      "game:started": "shuffle",
      "card:drawn": "draw",
      "card:discarded": "discard",
      "combination:laid": "combo",
      "combination:merged": "merge",
      "round:ended": "finish",
      "game:ended": "finish"
    };
    const listeners = Object.entries(soundEvents).map(([event, sound]) => {
      const listener = (payload) => {
        const { gameId } = payload || {};
        if (gameId === game.id) playSound(sound);
        if (gameId === game.id) pushActionToast(formatActionToast(event, payload));
      };
      socket.on(event, listener);
      return [event, listener];
    });
    return () => {
      socket.off("game:update", refresh);
      listeners.forEach(([event, listener]) => socket.off(event, listener));
    };
  }, [game?.id, player?.id]);

  async function submit(fn) {
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch (error) {
      setMessage(error.message);
      playSound("error");
    } finally {
      setBusy(false);
    }
  }

  function pushActionToast(toast) {
    if (!toast) return;
    const id = `toast_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    setToasts((current) => [{ id, ...toast }, ...current].slice(0, 3));
    window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id));
    }, 2800);
  }

  async function createRoom() {
    await submit(async () => {
      const data = await api("/api/games/create", { method: "POST", body: { name } });
      stored.setPlayer(data.player);
      stored.setGame(data.game);
      setSavedSession(getSavedSession());
      setPlayer(data.player);
      setGame(data.game);
      setCode(data.game.code);
    });
  }

  async function createAiRoom() {
    await submit(async () => {
      const data = await api("/api/games/create-ai", { method: "POST", body: { name } });
      stored.setPlayer(data.player);
      stored.setGame(data.game);
      setSavedSession(getSavedSession());
      setPlayer(data.player);
      setGame(data.game);
      setCode(data.game.code);
    });
  }

  async function createOneVsOneRoom() {
    await submit(async () => {
      const data = await api("/api/games/create-1v1", { method: "POST", body: { name } });
      enterRoom(data);
    });
  }

  function enterRoom(data) {
    stored.setPlayer(data.player);
    stored.setGame(data.game);
    setSavedSession(getSavedSession());
    setPlayer(data.player);
    setGame(data.game);
    setCode(data.game.code);
    setMatchmaking({ searching: false, position: 0, playersSearching: 0 });
  }

  function startMatchmaking() {
    setMessage("");
    if (!name.trim()) {
      setMessage("Enter your name before searching.");
      return;
    }
    socket.connect();
    socket.emit("matchmaking:join", { name }, (result) => {
      if (!result?.ok) {
        setMessage(result?.error || "Could not start matchmaking.");
        return;
      }
      setMatchmaking({ searching: true, position: result.position || 1, playersSearching: result.position || 1 });
    });
  }

  function cancelMatchmaking() {
    socket.emit("matchmaking:cancel", {}, () => {
      setMatchmaking({ searching: false, position: 0, playersSearching: 0 });
    });
  }

  async function joinRoom() {
    await submit(async () => {
      const normalizedCode = code.replace(/\D/g, "").slice(0, 6);
      if (normalizedCode.length !== 6) throw new Error("Room code must be exactly 6 digits.");
      const shouldResumeSameRoom = stored.code === normalizedCode && stored.playerId;
      const data = await api("/api/games/join", {
        method: "POST",
        body: { code: normalizedCode, name, playerId: shouldResumeSameRoom ? stored.playerId : undefined }
      });
      stored.setPlayer(data.player);
      stored.setGame(data.game);
      setSavedSession(getSavedSession());
      setPlayer(data.player);
      setGame(data.game);
      setCode(data.game.code);
    });
  }

  async function resumeSavedRoom() {
    if (!stored.gameId || !stored.playerId) return;
    await submit(async () => {
      const data = await api(`/api/games/${stored.gameId}?playerId=${stored.playerId}`);
      if (!data.viewer) throw new Error("Saved player was not found in that room.");
      setPlayer(data.viewer);
      setGame(data);
      setCode(data.code);
      setSavedSession(getSavedSession());
    });
  }

  function leaveRoom() {
    stored.clearSession();
    setSavedSession(getSavedSession());
    setPlayer(null);
    setGame(null);
    setSelected([]);
    setCode("");
    socket.disconnect();
  }

  async function action(path, body) {
    const data = await api(`/api/games/${game.id}/${path}`, { method: "POST", body: { playerId: player.id, ...body } });
    setGame(data.game);
    setSelected([]);
  }

  async function mergeSelected(targetPlayerId, comboId) {
    await submit(() => action("merge", { targetPlayerId, comboId, cardIds: selected }));
  }

  function toggleCard(cardId) {
    setSelected((value) => value.includes(cardId) ? value.filter((id) => id !== cardId) : [...value, cardId]);
  }

  async function reorder(fromId, toId) {
    if (fromId === toId) return;
    const next = [...myHand];
    const from = next.findIndex((card) => card.id === fromId);
    const to = next.findIndex((card) => card.id === toId);
    if (from < 0 || to < 0) return;
    const [card] = next.splice(from, 1);
    next.splice(to, 0, card);
    setGame((current) => ({
      ...current,
      round: {
        ...current.round,
        hands: { ...current.round.hands, [player.id]: next }
      }
    }));
    try {
      const data = await api(`/api/games/${game.id}/reorder`, {
        method: "POST",
        body: { playerId: player.id, orderedCardIds: next.map((card) => card.id) }
      });
      setGame(data.game);
    } catch (error) {
      setMessage(error.message);
      const data = await api(`/api/games/${game.id}?playerId=${player.id}`);
      setGame(data);
    }
  }

  if (!game || !player) {
    return (
      <Shell>
        <Lobby
          name={name}
          setName={setName}
          code={code}
          setCode={setCode}
          onCreate={createRoom}
          onCreateAi={createAiRoom}
          onCreateOneVsOne={createOneVsOneRoom}
          onFindMatch={startMatchmaking}
          onCancelMatch={cancelMatchmaking}
          matchmaking={matchmaking}
          onJoin={joinRoom}
          view={lobbyView}
          setView={setLobbyView}
          message={message}
          busy={busy}
          restoring={restoring}
          savedSession={savedSession}
          onResume={resumeSavedRoom}
          onForget={() => {
            stored.clearSession();
            setSavedSession(getSavedSession());
            setCode("");
          }}
        />
      </Shell>
    );
  }

  return (
    <Shell game={game} player={player} onLeave={leaveRoom} activeGame>
      <main className="relative h-[100dvh] min-h-[640px] overflow-hidden bg-emerald-950 sm:min-h-[720px]">
        <Table
          game={game}
          player={player}
          selected={selected}
          onToggle={toggleCard}
          onReorder={reorder}
          onMerge={mergeSelected}
          canMerge={isMyTurn && hasDrawn && selected.length > 0}
          compactTable={compactTable}
          mobileTable={mobileTable}
        />
        <GameHud
          game={game}
          player={player}
          currentPlayer={currentPlayer}
          onLeave={leaveRoom}
          soundMuted={soundMuted}
          compact={compactTable}
          mobile={mobileTable}
          onToggleSound={() => {
            const next = !soundMuted;
            setSoundMuted(next);
            setSoundMutedState(next);
            if (!next) playSound("merge");
          }}
        />
        <TurnHint game={game} player={player} currentPlayer={currentPlayer} hasDrawn={hasDrawn} selectedCount={selected.length} compact={compactTable} mobile={mobileTable} />
        <ActionToasts toasts={toasts} compact={compactTable} mobile={mobileTable} />
        <div className="pointer-events-none absolute inset-x-2 bottom-2 z-30 mx-auto flex max-w-5xl flex-col sm:inset-x-4 sm:bottom-3">
          <div className="pointer-events-auto overflow-hidden rounded-lg border border-white/60 shadow-2xl backdrop-blur">
            <Controls
              busy={busy}
              isMyTurn={isMyTurn}
              hasDrawn={hasDrawn}
              selected={selected}
              canLaydown={selectedPreview.valid}
              canFinish={game.canFinish}
              onStart={() => submit(() => action("start", {}))}
              onDraw={(source) => submit(() => action("draw", { source }))}
              onLaydown={() => submit(() => action("laydown", { cardIds: selected }))}
              onDiscard={() => submit(() => action("discard", { cardId: selected[0] }))}
              onFinish={() => submit(() => action("finish", {}))}
              status={game.status}
              playerCount={game.players.length}
            />
          </div>
        </div>
        <AnimatePresence>
          {message && (
            <motion.div
              initial={{ y: -20, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -20, opacity: 0 }}
              className="absolute left-1/2 top-24 z-40 -translate-x-1/2 rounded-full bg-slate-950 px-5 py-3 text-sm text-white shadow-lg"
            >
              {message}
            </motion.div>
          )}
        </AnimatePresence>
      </main>
      {(game.status === "round_over" || game.status === "game_over") && <RoundOverlay game={game} onNext={() => submit(() => action("start", {}))} />}
    </Shell>
  );
}

function Shell({ children, game, player, onLeave, activeGame = false }) {
  if (activeGame) {
    return <div className="h-screen overflow-hidden bg-emerald-950 text-slate-900">{children}</div>;
  }

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top_left,#ffe4e6,transparent_30%),linear-gradient(135deg,#f8fafc,#e0f2fe_52%,#fff1f2)] px-3 py-4 text-slate-900 sm:px-5">
      <header className="mx-auto mb-4 flex max-w-7xl items-center justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-rose-600">Multiplayer cards</p>
          <h1 className="text-3xl font-black leading-tight sm:text-4xl">
            <span>Pinki</span>
            <span className="mx-3 text-rose-500">/</span>
            <span lang="fa" dir="rtl">پینکی</span>
          </h1>
        </div>
        {game && (
          <div className="flex items-center gap-2">
            <div className="rounded-lg border border-white/70 bg-white/75 px-4 py-2 text-right shadow-sm">
              <p className="text-xs text-slate-500">Room code</p>
              <p className="font-mono text-xl font-bold tracking-widest">{game.code}</p>
            </div>
            <button
              onClick={onLeave}
              className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 bg-white/80 px-3 py-2 text-sm font-bold text-slate-700 shadow-sm transition hover:bg-white"
              title={`Leave room as ${player?.name || "player"}`}
            >
              <LogOut size={17} />
              Leave
            </button>
          </div>
        )}
      </header>
      <div className="mx-auto max-w-7xl">{children}</div>
    </div>
  );
}

function Lobby({
  name,
  setName,
  code,
  setCode,
  onCreate,
  onCreateAi,
  onCreateOneVsOne,
  onFindMatch,
  onCancelMatch,
  matchmaking,
  onJoin,
  view,
  setView,
  message,
  busy,
  restoring,
  savedSession,
  onResume,
  onForget
}) {
  return (
    <section className="mx-auto mt-8 max-w-6xl">
      {restoring && (
        <div className="mb-4 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm font-semibold text-sky-800">
          Restoring your saved room...
        </div>
      )}
      {savedSession && !restoring && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-black text-emerald-900">Saved room found</p>
              <p className="text-sm text-emerald-800">
                Resume {savedSession.playerName || "your seat"} in room <span className="font-mono font-bold">{savedSession.code}</span>.
              </p>
            </div>
            <div className="flex gap-2">
              <button disabled={busy} onClick={onResume} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-800 disabled:opacity-60">
                Resume
              </button>
              <button disabled={busy} onClick={onForget} className="rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-bold text-emerald-800 shadow-sm transition hover:bg-emerald-100 disabled:opacity-60">
                Forget
              </button>
            </div>
          </div>
        </div>
      )}

      {view === "modes" ? (
        <>
          <div className="mb-5 max-w-md">
            <LobbyInput label="Your player name" value={name} onChange={setName} autoFocus />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <LobbyMode
              icon={Swords}
              accent="rose"
              title="Play 1 vs 1"
              description="Invite one human opponent. Each player gets a private AI teammate sitting opposite."
              action="Create 1 vs 1 room"
              disabled={busy || restoring || !name.trim()}
              onClick={onCreateOneVsOne}
            />
            <LobbyMode
              icon={Search}
              accent="sky"
              title="Find a player"
              description="Search the live queue and automatically start when another player is available."
              action="Find active player"
              disabled={busy || restoring || !name.trim() || matchmaking.searching}
              onClick={onFindMatch}
            />
            <LobbyMode
              icon={DoorOpen}
              accent="slate"
              title="Create or join game"
              description="Open a private four-player room or enter an existing six-digit room code."
              action="Private rooms"
              disabled={busy || restoring}
              onClick={() => setView("private")}
            />
            <LobbyMode
              icon={Bot}
              accent="emerald"
              title="Solo vs AI"
              description="Play immediately with one AI teammate against two independent AI opponents."
              action="Play vs AI"
              disabled={busy || restoring || !name.trim()}
              onClick={onCreateAi}
            />
          </div>
        </>
      ) : (
        <div>
          <button onClick={() => setView("modes")} className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-700 transition hover:text-slate-950">
            <ArrowLeft size={17} /> Back to game modes
          </button>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-white/80 bg-white/80 p-6 shadow-xl backdrop-blur">
              <div className="flex items-center gap-3">
                <Plus className="text-rose-600" />
                <h2 className="text-xl font-black">Create private game</h2>
              </div>
              <p className="mt-2 text-sm text-slate-600">Create a four-player room and share its six-digit code with three friends.</p>
              <LobbyInput label="Your name" value={name} onChange={setName} />
              <button disabled={busy || restoring || !name.trim()} onClick={onCreate} className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-3 font-bold text-white shadow-card transition hover:bg-rose-700 disabled:opacity-60">
                <Plus size={18} /> Create game
              </button>
            </div>
            <div className="rounded-lg border border-white/80 bg-white/80 p-6 shadow-xl backdrop-blur">
              <div className="flex items-center gap-3">
                <LogIn className="text-sky-600" />
                <h2 className="text-xl font-black">Join private game</h2>
              </div>
              <p className="mt-2 text-sm text-slate-600">Enter the exact six-digit code shown in your friend's room.</p>
              <LobbyInput label="Your name" value={name} onChange={setName} />
              <LobbyInput
                label="6-digit room code"
                value={code}
                onChange={(value) => setCode(value.replace(/\D/g, "").slice(0, 6))}
                mono
                inputMode="numeric"
                maxLength={6}
              />
              <button disabled={busy || restoring || code.length !== 6 || !name.trim()} onClick={onJoin} className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-3 font-bold text-white shadow-card transition hover:bg-sky-700 disabled:opacity-60">
                <LogIn size={18} /> Join game
              </button>
            </div>
          </div>
        </div>
      )}

      <AnimatePresence>
        {matchmaking.searching && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-sm"
          >
            <div className="w-full max-w-md rounded-lg border border-white/20 bg-white p-6 text-center shadow-2xl">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-sky-100 text-sky-700">
                <Search className="animate-pulse" size={28} />
              </div>
              <h2 className="mt-4 text-2xl font-black">Finding an opponent</h2>
              <p className="mt-2 text-sm text-slate-600">You are live in the Pinki matchmaking queue.</p>
              <div className="mt-5 flex justify-center gap-3 text-sm">
                <span className="rounded-full bg-slate-100 px-3 py-1.5 font-bold">Queue #{matchmaking.position || 1}</span>
                <span className="rounded-full bg-sky-100 px-3 py-1.5 font-bold text-sky-800">{matchmaking.playersSearching || 1} searching</span>
              </div>
              <button onClick={onCancelMatch} className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-3 font-bold text-slate-700 transition hover:bg-slate-100">
                <X size={18} /> Cancel search
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {message && <p className="mt-4 rounded-lg bg-slate-950 px-4 py-3 text-white">{message}</p>}
    </section>
  );
}

function LobbyMode({ icon: Icon, accent, title, description, action, disabled, onClick }) {
  const accents = {
    rose: "bg-rose-600 hover:bg-rose-700",
    sky: "bg-sky-600 hover:bg-sky-700",
    slate: "bg-slate-800 hover:bg-slate-900",
    emerald: "bg-emerald-600 hover:bg-emerald-700"
  };
  return (
    <div className="flex min-h-52 flex-col rounded-lg border border-white/80 bg-white/80 p-5 shadow-xl backdrop-blur">
      <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-800">
        <Icon size={22} />
      </div>
      <h2 className="mt-4 text-xl font-black">{title}</h2>
      <p className="mt-2 flex-1 text-sm leading-6 text-slate-600">{description}</p>
      <button disabled={disabled} onClick={onClick} className={`mt-5 flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 font-bold text-white shadow-card transition disabled:opacity-50 ${accents[accent]}`}>
        <Icon size={18} /> {action}
      </button>
    </div>
  );
}

function LobbyInput({ label, value, onChange, mono, inputMode, maxLength, autoFocus }) {
  return (
    <label className="mt-5 block">
      <span className="text-sm font-semibold text-slate-700">{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode={inputMode}
        maxLength={maxLength}
        autoFocus={autoFocus}
        className={`mt-2 w-full rounded-lg border border-slate-200 bg-white px-4 py-3 outline-none ring-rose-200 transition focus:ring-4 ${mono ? "font-mono tracking-widest" : ""}`}
      />
    </label>
  );
}

function GameHud({ game, player, currentPlayer, onLeave, soundMuted, onToggleSound, compact, mobile }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30 px-2 py-2 sm:px-5 sm:py-3">
      <div className="mx-auto flex max-w-7xl flex-wrap items-start justify-between gap-2 sm:gap-3">
        <div className="pointer-events-auto rounded-lg border border-white/20 bg-slate-950/95 px-2.5 py-2 text-white shadow-2xl sm:px-3">
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-rose-300">Pinki / <span lang="fa" dir="rtl">پینکی</span></p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs sm:gap-2 sm:text-sm">
            <span className="font-bold">{game.status.replace("_", " ")}</span>
            {currentPlayer && <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-slate-950 sm:text-xs">Turn: Seat {currentPlayer.seat} {compact ? "" : currentPlayer.name}</span>}
            <span className="rounded-full bg-white/15 px-2 py-0.5 text-xs font-bold text-white">You: Seat {player.seat}</span>
          </div>
        </div>
        <div className={`pointer-events-auto flex flex-wrap items-stretch gap-1.5 sm:gap-2 ${mobile ? "w-full justify-start" : "justify-end"}`}>
          <CompactScoreboard game={game} compact={compact} mobile={mobile} />
          <div className={`min-w-[68px] rounded-lg border border-slate-200 bg-white/95 ${mobile ? "px-2 py-1.5" : "px-2.5 py-2 sm:px-3"} text-center text-slate-950 shadow-2xl`}>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">Room</p>
            <p className={`${mobile ? "text-sm" : "text-base sm:text-lg"} font-mono font-black tracking-widest`}>{game.code}</p>
          </div>
          <button
            onClick={onToggleSound}
            className="flex min-h-11 w-11 items-center justify-center rounded-lg border border-white/20 bg-slate-950 text-white shadow-2xl transition hover:bg-slate-800"
            title={soundMuted ? "Turn sound on" : "Mute sound"}
          >
            {soundMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
          <button
            onClick={onLeave}
            className="flex min-h-11 items-center gap-2 rounded-lg border border-rose-400 bg-rose-600 px-3 py-2 text-sm font-bold text-white shadow-2xl transition hover:bg-rose-700"
            title={`Leave room as ${player?.name || "player"}`}
          >
            <LogOut size={17} />
            <span className={mobile ? "sr-only" : ""}>Leave</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function CompactScoreboard({ game, compact, mobile }) {
  return (
    <div className="flex overflow-hidden rounded-lg border border-slate-200 bg-white/95 text-slate-950 shadow-2xl">
      {game.teams.map((team) => (
        <div key={team.id} className={`${mobile ? "min-w-16 px-2 py-1.5" : compact ? "min-w-20 px-2 py-2" : "min-w-28 px-3 py-2"} ${teamClass(team.name)}`}>
          <p className="text-xs font-black">{team.name}</p>
          <div className="flex items-end justify-between gap-2 sm:gap-3">
            {!compact && <span className="text-[10px] font-semibold text-slate-500">to 102</span>}
            <span className={`${mobile ? "text-lg" : compact ? "text-xl" : "text-2xl"} font-black`}>{team.totalScore}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function TurnHint({ game, player, currentPlayer, hasDrawn, selectedCount, compact, mobile }) {
  if (game.status !== "active" || !currentPlayer) return null;
  const isMe = currentPlayer.id === player.id;
  const text = isMe
    ? hasDrawn
      ? selectedCount === 1 ? "Discard, lay, or add selected cards" : "Select cards to lay, add, or discard"
      : "Draw from the pile or pick up discards"
    : `Waiting for Seat ${currentPlayer.seat}`;
  return (
    <motion.div
      layout
      initial={{ x: "-50%", y: -8, opacity: 0 }}
      animate={{ x: "-50%", y: 0, opacity: 1 }}
      className={`absolute left-1/2 ${mobile ? "top-[138px]" : compact ? "top-[84px]" : "top-[116px]"} ${mobile ? "w-[min(320px,calc(100vw-24px))] px-3 py-1 text-[10px]" : compact ? "max-w-[calc(100vw-24px)] px-3 py-1.5 text-[11px]" : "px-4 py-2 text-xs"} z-20 rounded-full text-center font-black shadow-xl ring-1 backdrop-blur ${isMe ? "bg-amber-300/95 text-slate-950 ring-amber-100" : "bg-white/85 text-slate-700 ring-white/70"}`}
    >
      {text}
    </motion.div>
  );
}

function ActionToasts({ toasts, compact, mobile }) {
  return (
    <div className={`pointer-events-none absolute z-40 flex w-[min(330px,calc(100vw-24px))] flex-col gap-2 ${mobile ? "left-2 top-48" : compact ? "left-2 top-36" : "left-3 top-28 sm:left-5 sm:top-32"}`}>
      <AnimatePresence>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            layout
            initial={{ x: -24, opacity: 0, scale: 0.96 }}
            animate={{ x: 0, opacity: 1, scale: 1 }}
            exit={{ x: -24, opacity: 0, scale: 0.96 }}
            className="rounded-lg border border-white/60 bg-white/90 px-3 py-2 text-sm shadow-2xl backdrop-blur"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-black text-slate-900">{toast.title}</p>
                {toast.detail && <p className="text-xs font-semibold text-slate-500">{toast.detail}</p>}
              </div>
              <span className="rounded-full bg-emerald-950 px-2 py-0.5 text-[10px] font-black uppercase text-white">{toast.kind}</span>
            </div>
            {toast.cards?.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {toast.cards.slice(0, 6).map((card) => (
                  <span key={card.id} className={`rounded bg-slate-50 px-1.5 py-0.5 text-xs font-black shadow-sm ${suitColor[card.suit]}`}>
                    {card.rank}{suitSymbol[card.suit]}{card.wild ? " W" : ""}
                  </span>
                ))}
                {toast.cards.length > 6 && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-black text-slate-600">+{toast.cards.length - 6}</span>}
              </div>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

function formatActionToast(event, payload = {}) {
  const activity = payload.activity;
  const name = activity?.playerName || "A player";
  if (event === "card:drawn") {
    return {
      kind: "draw",
      title: `${name} ${payload.source === "discard" ? "picked up discards" : "drew a card"}`,
      detail: payload.source === "discard" ? `${payload.count || 1} face-up cards` : "",
      cards: activity?.detail?.cards || []
    };
  }
  if (event === "card:discarded") {
    return { kind: "discard", title: `${name} discarded`, cards: activity?.detail?.card ? [activity.detail.card] : [] };
  }
  if (event === "combination:laid") {
    return { kind: payload.validation?.type || "meld", title: `${name} laid a ${payload.validation?.type || "combination"}`, cards: activity?.detail?.cards || [] };
  }
  if (event === "combination:merged") {
    return { kind: "add", title: `${name} added to a ${payload.validation?.type || "combination"}`, cards: activity?.detail?.cards || [] };
  }
  if (event === "round:ended") {
    return { kind: "round", title: "Round ended", detail: activity?.message || "" };
  }
  if (event === "game:started") {
    return { kind: "start", title: "Round started", detail: "Cards shuffled and dealt" };
  }
  if (event === "game:ended") {
    return { kind: "game", title: "Game ended" };
  }
  return null;
}

function Table({ game, player, selected, onToggle, onReorder, onMerge, canMerge, compactTable, mobileTable }) {
  const seats = [1, 2, 3, 4].map((seat) => game.players.find((item) => item.seat === seat) || { seat });
  const playerAt = (offset) => {
    const seat = ((player.seat - 1 + offset) % 4) + 1;
    return seats.find((item) => item.seat === seat);
  };
  return (
    <div className="relative h-full min-h-[640px] overflow-hidden bg-[linear-gradient(135deg,#0f766e,#134e4a)] p-1.5 sm:min-h-[720px] sm:p-4">
      <div className="absolute inset-3 rounded-[34px] border-4 border-white/10 bg-emerald-950/40 shadow-inner sm:inset-7 sm:rounded-[52px]" />
      <div className={`${mobileTable ? "grid-rows-[100px_minmax(170px,1fr)_230px] pt-40 pb-28" : compactTable ? "grid-rows-[110px_minmax(180px,1fr)_230px] pt-24 pb-24" : "grid-rows-[130px_minmax(190px,1fr)_250px] pt-20 pb-24"} relative z-10 grid h-full min-h-0 gap-2`}>
        <TableSeat
          seatPlayer={playerAt(2)}
          position="top"
          game={game}
          viewer={player}
          selected={selected}
          onToggle={onToggle}
          onReorder={onReorder}
          onMerge={onMerge}
          canMerge={canMerge}
          compactTable={compactTable}
          mobileTable={mobileTable}
        />
        <div className={`${mobileTable ? "grid-cols-[70px_1fr_70px]" : compactTable ? "grid-cols-[96px_1fr_96px]" : "grid-cols-[140px_1fr_140px] sm:grid-cols-[220px_1fr_220px]"} grid min-h-0 items-center gap-1.5 sm:gap-2`}>
          <TableSeat
            seatPlayer={playerAt(3)}
            position="left"
            game={game}
            viewer={player}
            selected={selected}
            onToggle={onToggle}
            onReorder={onReorder}
            onMerge={onMerge}
            canMerge={canMerge}
            compactTable={compactTable}
            mobileTable={mobileTable}
          />
          <div className="relative z-10 flex min-h-0 items-center justify-center">
            {game.status === "waiting" ? (
              <div className="rounded-lg border border-white/20 bg-emerald-950/45 px-5 py-4 text-center text-white shadow-xl backdrop-blur">
                <strong className="block text-xl">{game.players.length}/4</strong>
                <span className="text-xs font-semibold text-white/70">players seated</span>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:gap-5">
                <Pile title="Draw" count={game.round?.drawPileCount || 0} compact={compactTable || mobileTable} />
                <Discard cards={game.round?.discardPile || []} compact={compactTable || mobileTable} />
              </div>
            )}
          </div>
          <TableSeat
            seatPlayer={playerAt(1)}
            position="right"
            game={game}
            viewer={player}
            selected={selected}
            onToggle={onToggle}
            onReorder={onReorder}
            onMerge={onMerge}
            canMerge={canMerge}
            compactTable={compactTable}
            mobileTable={mobileTable}
          />
        </div>
        <TableSeat
          seatPlayer={playerAt(0)}
          position="bottom"
          game={game}
          viewer={player}
          selected={selected}
          onToggle={onToggle}
          onReorder={onReorder}
          onMerge={onMerge}
          canMerge={canMerge}
          compactTable={compactTable}
          mobileTable={mobileTable}
        />
      </div>
    </div>
  );
}

function TableSeat({ seatPlayer, position, game, viewer, selected, onToggle, onReorder, onMerge, canMerge, compactTable, mobileTable }) {
  const sidePosition = position === "left" || position === "right";
  const sideMobile = mobileTable && sidePosition;
  if (!seatPlayer.id) {
    const team = game.teams[seatPlayer.seat % 2 === 1 ? 0 : 1];
    return (
      <div className={seatZoneClass(position, mobileTable)}>
        <OpenSeat seat={seatPlayer.seat} team={team} compact={(compactTable || mobileTable) && position !== "bottom"} sideMobile={sideMobile} />
      </div>
    );
  }
  const team = game.teams.find((item) => item.id === seatPlayer.teamId);
  if (game.status === "waiting") {
    return (
      <div className={seatZoneClass(position, mobileTable)}>
        <Seat
          player={seatPlayer}
          team={team}
          current={false}
          viewer={viewer}
          compact={(compactTable || mobileTable) && position !== "bottom"}
          sideMobile={sideMobile}
        />
      </div>
    );
  }
  const hand = game.round?.hands?.[seatPlayer.id] || [];
  const isMe = seatPlayer.id === viewer.id;
  const isCurrent = game.round?.currentSeat === seatPlayer.seat;
  const combinations = (
    <Combinations
      combos={game.round?.combinations?.[seatPlayer.id] || []}
      position={position}
      canMerge={canMerge && seatPlayer.teamId === viewer.teamId}
      selectedCount={selected.length}
      targetPlayerId={seatPlayer.id}
      onMerge={onMerge}
      compactTable={compactTable}
      mobileTable={mobileTable}
    />
  );
  const handNode = (
    <Hand
      cards={hand}
      position={position}
      isMe={isMe}
      selected={selected}
      onToggle={onToggle}
      onReorder={onReorder}
      compactTable={compactTable}
      mobileTable={mobileTable}
    />
  );
  return (
    <div className={seatZoneClass(position, mobileTable)}>
      <Seat player={seatPlayer} team={team} current={isCurrent} viewer={viewer} compact={(compactTable || mobileTable) && position !== "bottom"} sideMobile={sideMobile} />
      {position === "bottom" || position === "top" ? (
        <div className={`mx-auto mt-1 flex max-w-full min-w-0 items-start justify-center gap-2 ${mobileTable ? "px-1" : "px-2"}`}>
          {position === "bottom" && combinations}
          <div className={`min-w-0 shrink ${position === "bottom" ? mobileTable ? "w-[calc(100vw-128px)]" : compactTable ? "w-[620px]" : "w-[760px]" : mobileTable ? "w-[190px]" : compactTable ? "w-[270px]" : "w-[420px]"}`}>
            {handNode}
          </div>
          {position === "top" && combinations}
        </div>
      ) : (
        <>
          {handNode}
          {combinations}
        </>
      )}
    </div>
  );
}

function seatZoneClass(position, mobileTable) {
  if (position === "bottom") return `${mobileTable ? "max-w-[620px]" : "max-w-[1120px]"} mx-auto flex h-full w-full flex-col justify-start overflow-visible pt-2`;
  if (position === "top") return `${mobileTable ? "max-w-[390px]" : "max-w-[900px]"} mx-auto flex h-full w-full flex-col justify-start overflow-visible`;
  return "mx-auto flex h-full w-full flex-col justify-center overflow-visible";
}

function Hand({ cards, position, isMe, selected, onToggle, onReorder, compactTable, mobileTable }) {
  if (isMe) {
    const overlap = handOverlapClass(cards.length, compactTable, mobileTable);
    return (
      <div className={`${compactTable || mobileTable ? "min-h-20 max-w-[620px] px-3 pb-1.5 pt-3" : "min-h-36 max-w-[900px] px-6 pb-3 pt-6"} mx-auto mt-2 flex w-full items-end justify-center overflow-visible rounded-xl bg-emerald-950/28 shadow-inner ring-1 ring-white/10`}>
        {cards.map((card, index) => {
          const fanOffset = index - (cards.length - 1) / 2;
          return (
            <Card
              key={card.id || index}
              card={card}
              index={index}
              compact={false}
              selected={selected.includes(card.id)}
              selectable={!card.hidden}
              onClick={() => !card.hidden && onToggle(card.id)}
              onReorder={onReorder}
              fanOffset={fanOffset}
              overlapClass={index ? overlap : ""}
              tableCompact={compactTable || mobileTable}
            />
          );
        })}
      </div>
    );
  }

  const sideSeat = position === "left" || position === "right";
  if (sideSeat || mobileTable || compactTable) {
    return (
      <div className={`${sideSeat ? mobileTable ? "max-w-[66px]" : "max-w-[94px]" : mobileTable ? "max-w-[190px]" : "max-w-[270px]"} mx-auto mt-1 flex flex-col items-center rounded-lg bg-emerald-950/25 px-1.5 py-1.5 shadow-inner ring-1 ring-white/10`}>
        <div className={`grid justify-center ${sideSeat ? "grid-cols-3 gap-1" : "grid-cols-5 gap-1"}`}>
          {cards.map((card, index) => (
            <OpponentCardBack key={card.id || index} tiny={sideSeat && mobileTable} small={sideSeat || compactTable || mobileTable} />
          ))}
        </div>
        <span className="mt-1 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-black text-slate-700">{cards.length} cards</span>
      </div>
    );
  }

  const sideClass = `${compactTable ? "px-2 py-1" : "px-3 py-2"} mx-auto mt-2 flex justify-center rounded-xl bg-emerald-950/20`;
  return (
    <div className={sideClass}>
      {cards.map((card, index) => (
        <Card
          key={card.id || index}
          card={card}
          index={index}
          compact
          selected={false}
          selectable={false}
          onClick={() => {}}
          onReorder={onReorder}
          tableCompact={compactTable}
        />
      ))}
    </div>
  );
}

function OpponentCardBack({ small, tiny }) {
  const size = tiny ? "h-8 w-4" : small ? "h-10 w-6" : "h-[52px] w-8";
  return (
    <motion.div
      layout
      initial={{ y: 5, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      className={`${size} flex shrink-0 items-center justify-center rounded border border-rose-200/50 bg-[radial-gradient(circle_at_center,#fb7185_0_16%,transparent_17%),repeating-linear-gradient(45deg,#9f1239,#9f1239_5px,#e11d48_5px,#e11d48_10px)] shadow-sm ring-1 ring-white/15`}
    >
      {!tiny && <span className="text-[7px] font-black text-white/75">P</span>}
    </motion.div>
  );
}

function Seat({ player, team, current, viewer, compact, sideMobile }) {
  if (sideMobile) {
    return (
      <div className={`mx-auto flex w-[66px] flex-col items-center gap-0.5 rounded-lg border px-1 py-2 text-center text-[10px] shadow ${teamClass(team?.name)} ${current ? "ring-4 ring-amber-300" : ""}`}>
        <div className="flex items-center gap-1">
          <span className={`h-2 w-2 rounded-full ${player.connected ? "bg-emerald-500" : "bg-slate-300"}`} />
          <strong>S{player.seat}</strong>
        </div>
        <span className="w-full truncate font-semibold">{player.name}</span>
        <span className="text-[9px] text-slate-500">{team?.name?.replace("Team ", "")}</span>
      </div>
    );
  }
  return (
    <div className={`mx-auto flex w-fit items-center gap-2 rounded-full border shadow ${compact ? "px-2 py-1 text-[11px]" : "px-3 py-2 text-sm"} ${teamClass(team?.name)} ${current ? "ring-4 ring-amber-300" : ""}`}>
      <span className={`h-2.5 w-2.5 rounded-full ${player.connected ? "bg-emerald-500" : "bg-slate-300"}`} />
      <strong>Seat {player.seat}</strong>
      <span className={`${compact ? "max-w-20" : "max-w-36"} truncate font-semibold`}>{player.name}</span>
      <span className="text-xs text-slate-500">{compact ? team?.name?.replace("Team ", "") : aiRoleLabel(player, viewer) || team?.name}</span>
    </div>
  );
}

function OpenSeat({ seat, team, compact, sideMobile }) {
  if (sideMobile) {
    return (
      <div className={`mx-auto flex w-[66px] flex-col items-center gap-0.5 rounded-lg border border-dashed px-1 py-2 text-center text-[10px] opacity-80 shadow ${teamClass(team?.name)}`}>
        <strong>S{seat}</strong>
        <span className="font-semibold text-slate-500">Open</span>
        <span className="text-[9px] text-slate-500">{team?.name?.replace("Team ", "")}</span>
      </div>
    );
  }
  return (
    <div className={`mx-auto flex w-fit items-center gap-2 rounded-full border border-dashed opacity-80 shadow ${compact ? "px-2 py-1 text-[11px]" : "px-3 py-2 text-sm"} ${teamClass(team?.name)}`}>
      <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
      <strong>Seat {seat}</strong>
      <span className="font-semibold text-slate-500">Open seat</span>
      <span className="text-xs text-slate-500">{compact ? team?.name?.replace("Team ", "") : team?.name}</span>
    </div>
  );
}

function Card({ card, selected, selectable, onClick, onReorder, compact = false, fanOffset = 0, overlapClass, tableCompact = false }) {
  const sizeClass = compact
    ? tableCompact ? "h-[62px] w-[42px]" : "h-[76px] w-[52px]"
    : tableCompact ? "h-20 w-14" : "h-28 w-20";
  const cardOverlapClass = overlapClass ?? (compact ? "-ml-6 first:ml-0" : "-ml-3 first:ml-0");
  if (card.hidden) {
    return (
      <motion.div
        layout
        initial={{ rotateY: 12, opacity: 0 }}
        animate={{ rotateY: 0, opacity: 1 }}
        className={`${seatBackClass(compact)} ${overlapClass ? cardOverlapClass : compact ? "" : cardOverlapClass}`}
      >
        <span className="rounded-full border border-white/30 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-widest text-white/80">P</span>
      </motion.div>
    );
  }
  return (
    <motion.button
      layout
      draggable={!compact}
      onDragStart={(event) => {
        event.dataTransfer.setData("cardId", card.id);
        playSound("draw");
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => onReorder(event.dataTransfer.getData("cardId"), card.id)}
      onClick={onClick}
      whileHover={{ y: selectable ? -10 : 0, scale: selectable ? 1.035 : 1 }}
      whileDrag={{ y: -18, rotate: -3, scale: 1.08, zIndex: 50 }}
      animate={{ y: selected ? -24 : Math.abs(fanOffset), rotate: compact ? 0 : fanOffset * 0.8 }}
      transition={{ type: "spring", stiffness: 420, damping: 30 }}
      style={{ zIndex: selected ? 30 : Math.round(20 - Math.abs(fanOffset)) }}
      className={`group relative shrink-0 ${cardOverlapClass} ${sizeClass} overflow-hidden rounded-lg border p-2 text-left shadow-card transition ${selected ? "border-amber-400 ring-4 ring-amber-200" : "border-white/80"} ${selectable ? "cursor-grab active:cursor-grabbing" : "cursor-default"} bg-[radial-gradient(circle_at_50%_42%,rgba(255,255,255,0.96),rgba(248,250,252,0.98)_54%,rgba(226,232,240,0.95))]`}
    >
      <span className="absolute inset-1 rounded-md border border-slate-200/70" />
      <span className={`absolute left-1.5 top-1.5 text-center ${suitColor[card.suit]}`}>
        <span className={`${compact || tableCompact ? "text-sm" : "text-lg"} block font-black leading-none`}>{card.rank}</span>
        <span className={`${compact || tableCompact ? "text-base" : "text-xl"} block leading-none`}>{suitSymbol[card.suit]}</span>
      </span>
      <span className={`absolute inset-0 flex items-center justify-center ${compact || tableCompact ? "text-3xl" : "text-5xl"} opacity-10 ${suitColor[card.suit]}`}>{suitSymbol[card.suit]}</span>
      <span className={`absolute bottom-1.5 right-1.5 rotate-180 text-center ${suitColor[card.suit]}`}>
        <span className={`${compact || tableCompact ? "text-sm" : "text-lg"} block font-black leading-none`}>{card.rank}</span>
        <span className={`${compact || tableCompact ? "text-base" : "text-xl"} block leading-none`}>{suitSymbol[card.suit]}</span>
      </span>
      {card.wild && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-gradient-to-r from-amber-200 to-yellow-100 px-2 py-0.5 text-[9px] font-black uppercase text-amber-800 shadow-sm">
          {compact ? "W" : "Wild"}
        </div>
      )}
    </motion.button>
  );
}

function handOverlapClass(cardCount, compactTable, mobileTable) {
  if (mobileTable) {
    if (cardCount > 13) return "-ml-9";
    if (cardCount > 11) return "-ml-8";
    if (cardCount > 9) return "-ml-7";
    return "-ml-5";
  }
  if (compactTable) {
    if (cardCount > 13) return "-ml-6";
    if (cardCount > 11) return "-ml-4";
    if (cardCount > 9) return "-ml-2";
    return "";
  }
  if (cardCount > 13) return "-ml-7";
  if (cardCount > 11) return "-ml-4";
  if (cardCount > 9) return "-ml-2";
  return "";
}

function seatBackClass(compact) {
  return `${compact ? "h-[76px] w-[52px]" : "h-24 w-16"} flex shrink-0 items-center justify-center rounded-lg border border-rose-200/50 bg-[radial-gradient(circle_at_center,#fb7185_0_18%,transparent_19%),repeating-linear-gradient(45deg,#9f1239,#9f1239_7px,#e11d48_7px,#e11d48_14px)] shadow-card ring-1 ring-white/15`;
}

function Pile({ title, count, compact }) {
  return (
    <motion.div
      key={`${title}-${count}`}
      initial={{ scale: 0.96 }}
      animate={{ scale: 1 }}
      transition={{ type: "spring", stiffness: 360, damping: 18 }}
      className={`${compact ? "h-24 w-20" : "h-32 w-24"} flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-white/35 bg-white/10 text-white shadow-lg`}
    >
      <Dices />
      <p className="mt-2 text-sm font-bold">{title}</p>
      <p className="text-xs">{count} cards</p>
    </motion.div>
  );
}

function Discard({ cards, compact }) {
  const visibleCards = cards || [];
  return (
    <motion.div
      key={visibleCards.map((card) => card.id).join("|") || "empty"}
      initial={{ scale: 0.96 }}
      animate={{ scale: 1 }}
      transition={{ type: "spring", stiffness: 360, damping: 18 }}
      className={`${compact ? "min-h-24 min-w-20 px-2 py-2" : "min-h-32 min-w-28 px-3 py-3"} relative flex items-center justify-center rounded-lg border-2 border-white/35 bg-white/10 shadow-lg`}
    >
      {visibleCards.length ? (
        <div className="flex items-center justify-center">
          {visibleCards.slice(-5).map((card, index) => (
            <MiniCard key={card.id} card={card} compact={compact} className={index ? (compact ? "-ml-7" : "-ml-8") : ""} />
          ))}
          {visibleCards.length > 5 && (
            <span className="ml-2 rounded-full bg-white/90 px-2 py-1 text-xs font-black text-slate-800">
              +{visibleCards.length - 5}
            </span>
          )}
        </div>
      ) : (
        <div className="text-center text-sm font-semibold text-white">
          <p>Discard</p>
          <p className="text-xs font-normal text-white/70">empty</p>
        </div>
      )}
      {visibleCards.length > 0 && (
        <div className="absolute bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-slate-950/85 px-2 py-1 text-[10px] font-bold text-white shadow">
          Pick up all {visibleCards.length}, discard 1
        </div>
      )}
    </motion.div>
  );
}

function Combinations({ combos, position, canMerge, selectedCount, targetPlayerId, onMerge, compactTable, mobileTable }) {
  if (!combos.length) return null;
  const sideSeat = position === "left" || position === "right";
  const laneClass = sideSeat
    ? `${mobileTable ? "max-w-[68px]" : compactTable ? "max-w-[96px]" : "max-w-[180px]"} w-full px-1 py-1`
    : `${mobileTable ? "max-w-[150px]" : compactTable ? "max-w-[250px]" : "max-w-[340px]"} shrink-0 px-2 py-1.5`;
  return (
    <div className={`mx-auto mt-1 flex max-h-none justify-center gap-1.5 rounded-lg bg-emerald-950/30 shadow-inner ring-1 ring-white/10 ${mobileTable && !sideSeat ? "flex-nowrap overflow-x-auto" : "flex-wrap overflow-visible"} ${laneClass}`}>
      {combos.map((combo) => (
        <motion.div
          key={combo.id}
          layout
          initial={{ scale: 0.9, y: 12, opacity: 0 }}
          animate={{ scale: 1, y: 0, opacity: 1 }}
          className={`${sideSeat ? "max-w-full" : ""} overflow-hidden rounded-lg bg-white/16 shadow-sm backdrop-blur ring-1 ring-white/10`}
        >
          <div className={`${sideSeat ? "px-1 py-0.5 text-[8px]" : "px-3 py-1 text-[10px]"} bg-emerald-950/55 text-center font-black uppercase tracking-[0.12em] text-white/85`}>{combo.type}</div>
          <div className={`${sideSeat ? "px-1 py-1" : "px-2 py-2"} flex justify-center`}>
            {combo.cards.map((card, index) => (
              <MiniCard
                key={card.id}
                card={card}
                compact={compactTable || sideSeat}
                className={index ? (sideSeat ? "-ml-6" : compactTable ? "-ml-4" : "-ml-5") : ""}
              />
            ))}
          </div>
          {canMerge && (
            <button
              onClick={() => onMerge(targetPlayerId, combo.id)}
              className={`${sideSeat ? "mx-1 mb-1 w-[calc(100%-8px)] text-[9px]" : "mx-2 mb-2 w-[calc(100%-16px)] text-[11px]"} rounded-md bg-white px-1.5 py-1 font-black text-emerald-800 shadow-sm transition hover:bg-emerald-50`}
            >
              Add {selectedCount} selected
            </button>
          )}
        </motion.div>
      ))}
    </div>
  );
}

function MiniCard({ card, className = "", compact = false }) {
  return (
    <motion.div
      layout
      initial={{ y: 8, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      className={`relative ${compact ? "h-[58px] w-10 p-1" : "h-[72px] w-12 p-1.5"} shrink-0 overflow-hidden rounded-md border border-white/80 bg-[radial-gradient(circle_at_50%_42%,white,#f8fafc_58%,#e2e8f0)] text-left shadow-md ${className}`}
    >
      <span className="absolute inset-1 rounded border border-slate-200/70" />
      <div className={`relative ${compact ? "text-sm" : "text-base"} font-black leading-none ${suitColor[card.suit]}`}>{card.rank}</div>
      <div className={`relative ${compact ? "text-lg" : "text-xl"} leading-tight ${suitColor[card.suit]}`}>{suitSymbol[card.suit]}</div>
      <div className={`absolute bottom-1 right-1 rotate-180 text-xs font-black ${suitColor[card.suit]}`}>{card.rank}</div>
      {card.wild && <div className="absolute bottom-1 left-1 rounded bg-amber-100 px-1 text-[8px] font-black text-amber-700">W</div>}
    </motion.div>
  );
}

function Controls({ busy, isMyTurn, hasDrawn, selected, canLaydown, canFinish, onStart, onDraw, onLaydown, onDiscard, onFinish, status, playerCount }) {
  if (status === "waiting") {
    return (
      <div className="flex items-center justify-center bg-slate-950/72 px-3 py-2 text-white">
        <button disabled={busy || playerCount !== 4} onClick={onStart} title="Start round" className="control bg-emerald-500 text-white hover:bg-emerald-400">
          <Play size={17} /> Start
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 bg-slate-950/72 px-3 py-2 text-white">
      <button disabled={busy || !isMyTurn || hasDrawn} onClick={() => onDraw("draw")} title="Draw from the face-down pile" className="control bg-white/12 text-white ring-1 ring-white/15 hover:bg-white/20">
        <RotateCcw size={17} /> Draw
      </button>
      <button disabled={busy || !isMyTurn || hasDrawn} onClick={() => onDraw("discard")} title="Pick up all face-up discard cards" className="control bg-white/12 text-white ring-1 ring-white/15 hover:bg-white/20">
        <RotateCcw size={17} /> Pick up
      </button>
      <button disabled={busy || !isMyTurn || !hasDrawn || !canLaydown} onClick={onLaydown} title="Lay selected cards as a set or run" className="control bg-sky-500 text-white hover:bg-sky-400">
        <Send size={17} /> Lay
      </button>
      <button disabled={busy || !isMyTurn || !hasDrawn || selected.length !== 1} onClick={onDiscard} title="Discard the selected card" className="control bg-rose-500 text-white hover:bg-rose-400">
        <Send size={17} /> Discard
      </button>
      <button disabled={busy || !isMyTurn || !canFinish} onClick={onFinish} title="Finish the round" className="control bg-amber-400 text-slate-950 hover:bg-amber-300">
        <Crown size={17} /> Finish
      </button>
    </div>
  );
}

function RoundOverlay({ game, onNext }) {
  const round = game.round;
  const winner = game.players.find((player) => player.id === round?.winnerPlayerId);
  const winningTeam = game.teams.find((team) => team.id === game.winnerTeamId);
  const exhaustedDeck = round?.scores?.some((score) => score.breakdown?.exhaustedDeck);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-emerald-950/75 p-4 backdrop-blur-sm">
      <motion.div
        initial={{ y: 22, opacity: 0, scale: 0.96 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        className="w-full max-w-3xl overflow-hidden rounded-xl border border-white/20 bg-white shadow-2xl"
      >
        <div className="bg-slate-950 px-6 py-5 text-white">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-300">
            {game.status === "game_over" ? "Game complete" : "Round complete"}
          </p>
          <h2 className="mt-1 text-3xl font-black">{game.status === "game_over" ? "Game over" : "Round ended"}</h2>
          <p className="mt-2 text-sm text-white/75">
          {game.status === "game_over"
            ? `${winningTeam?.name} reached 102 points.`
            : exhaustedDeck
              ? "The draw pile is empty, so the round ended with no remaining-card penalties."
              : `${winner?.name} finished the round.`}
          </p>
        </div>
        <div className="grid gap-3 p-4 sm:grid-cols-2">
          {round?.scores?.map((score) => {
            const team = game.teams.find((item) => item.id === score.teamId);
            const teamPlayers = game.players.filter((item) => item.teamId === score.teamId);
            return (
              <div key={score.id} className={`rounded-lg border p-4 ${teamClass(team?.name)}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <strong className="text-lg">{team?.name}</strong>
                    <p className="text-xs font-semibold text-slate-500">First to 102</p>
                  </div>
                  <span className="font-black">{score.roundScore} round · {score.totalScore} total</span>
                </div>
                <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                  <ScoreLine label="Completed" value={score.completed} />
                  <ScoreLine label="Remaining" value={score.remaining} />
                  {score.breakdown?.isFinishingTeam ? (
                    <>
                      <ScoreLine label="Finisher completed" value={score.breakdown.finisherCompleted} />
                      <ScoreLine label="Teammate penalty" value={score.breakdown.teammateRemaining} />
                      <ScoreLine label="Deck bonus" value={score.breakdown.deckBonus || 0} />
                    </>
                  ) : score.breakdown?.exhaustedDeck ? (
                    <ScoreLine label="Formula" value={`${score.completed} - 0 remaining`} />
                  ) : (
                    <ScoreLine label="Formula" value={`${score.completed} - ${score.remaining}`} />
                  )}
                </div>
                <div className="mt-3 space-y-1 text-xs text-slate-600">
                  {teamPlayers.map((teamPlayer) => (
                    <div key={teamPlayer.id} className="flex justify-between rounded bg-white/70 px-2 py-1">
                      <span>{teamPlayer.name}</span>
                      <span>
                        completed {score.breakdown?.completedByPlayer?.[teamPlayer.id] || 0} · remaining {score.breakdown?.remainingByPlayer?.[teamPlayer.id] || 0}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        {game.status !== "game_over" && (
          <button onClick={onNext} className="mx-4 mb-4 flex w-[calc(100%-32px)] items-center justify-center gap-2 rounded-lg bg-slate-950 px-4 py-3 font-bold text-white transition hover:bg-slate-800">
            <Play size={18} /> Start next round
          </button>
        )}
      </motion.div>
    </div>
  );
}

function ScoreLine({ label, value }) {
  return (
    <div className="flex items-center justify-between rounded bg-white/75 px-2 py-1">
      <span className="text-slate-600">{label}</span>
      <span className="font-bold text-slate-900">{value}</span>
    </div>
  );
}

const runRanks = ["3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const runValue = new Map(runRanks.map((rank, index) => [rank, index + 1]));

function previewCombination(cards) {
  if (cards.length === 0) {
    return { valid: false, label: "No cards selected", detail: "Select at least 3 cards." };
  }
  if (cards.length < 3) {
    return { valid: false, label: `${cards.length} selected`, detail: "A set or run needs at least 3 cards." };
  }
  if (isPreviewSet(cards)) {
    return { valid: true, label: "Valid set", detail: "Only Aces or 3s can form same-rank sets, with wild 2 cards allowed." };
  }
  if (isPreviewRun(cards)) {
    return { valid: true, label: "Valid run", detail: "Consecutive cards in one suit with wild 2 cards filling gaps." };
  }
  return { valid: false, label: "Invalid combination", detail: "Try same ranks for a set, or one suit in sequence for a run." };
}

function isPreviewSet(cards) {
  const natural = cards.filter((card) => !card.wild);
  if (!natural.length) return false;
  if (!["A", "3"].includes(natural[0].rank)) return false;
  if (natural[0].rank === "A") return cards.length === 3 && natural.length >= 2 && natural.every((card) => card.rank === "A");
  return natural.every((card) => card.rank === natural[0].rank);
}

function isPreviewRun(cards) {
  const natural = cards.filter((card) => !card.wild);
  const wildCount = cards.length - natural.length;
  if (!natural.length) return false;
  if (natural.some((card) => card.rank === "A")) return isPreviewHighAceRun(natural, wildCount);
  if (natural.length < 2) return true;
  if (!natural.every((card) => card.suit === natural[0].suit)) return false;
  const values = natural.map((card) => runValue.get(card.rank)).sort((a, b) => a - b);
  if (values.some((value) => !value)) return false;
  if (new Set(values).size !== values.length) return false;
  let gaps = 0;
  for (let index = 1; index < values.length; index += 1) {
    gaps += values[index] - values[index - 1] - 1;
  }
  return gaps <= wildCount;
}

function isPreviewHighAceRun(natural, wildCount) {
  if (wildCount > 1 || natural.length < 2) return false;
  if (!natural.every((card) => card.suit === natural[0].suit)) return false;
  const values = natural.map((card) => runValue.get(card.rank)).sort((a, b) => a - b);
  if (values.some((value) => !value)) return false;
  if (new Set(values).size !== values.length) return false;
  let gaps = 0;
  for (let index = 1; index < values.length; index += 1) {
    gaps += values[index] - values[index - 1] - 1;
  }
  return gaps <= wildCount;
}

function getSavedSession() {
  if (!stored.gameId || !stored.playerId) return null;
  return {
    gameId: stored.gameId,
    playerId: stored.playerId,
    code: stored.code,
    playerName: stored.playerName
  };
}

function useViewportSize() {
  const [size, setSize] = useState(() => ({
    width: typeof window === "undefined" ? 1200 : window.innerWidth,
    height: typeof window === "undefined" ? 900 : window.innerHeight
  }));

  useEffect(() => {
    const update = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    update();
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, []);

  return size;
}

function aiRoleLabel(seatPlayer, viewer) {
  if (seatPlayer?.type !== "ai") return "";
  if (viewer && seatPlayer.teamId === viewer.teamId) return "AI teammate";
  return "AI opponent";
}
