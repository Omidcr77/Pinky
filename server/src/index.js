import cors from "cors";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import { initDb } from "./db.js";
import {
  createMatchedGameAction,
  createOneVsOneGameAction,
  createSoloAiGameAction,
  createGameAction,
  discardAction,
  drawAction,
  finishAction,
  getPublicGame,
  joinGameAction,
  laydownAction,
  mergeAction,
  reorderHandAction,
  startGameAction,
  withCanFinish
} from "./actions.js";
import { maybeRunAiTurn } from "./aiPlayer.js";
import { disconnectPlayer } from "./gameLogic.js";
import { loadGame, persistPlayer, saveGame } from "./store.js";

const PORT = process.env.PORT || 4000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDistPath = path.resolve(__dirname, "../../client/dist");
await initDb();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true }
});

app.use(cors({ origin: true }));
app.use(express.json());

app.get("/api/health", (_req, res) => res.json({ ok: true }));

app.post("/api/games/create", route(async (req, res) => {
  const result = await createGameAction(req.body);
  emitRoom(result.state, "game:created", { activity: result.activity });
  res.json({ game: withCanFinish(result.state, result.player.id), player: result.player });
}));

app.post("/api/games/create-ai", route(async (req, res) => {
  const result = await createSoloAiGameAction(req.body);
  emitRoom(result.state, "game:created", { activity: result.activity });
  res.json({ game: withCanFinish(result.state, result.player.id), player: result.player });
}));

app.post("/api/games/create-1v1", route(async (req, res) => {
  const result = await createOneVsOneGameAction(req.body);
  emitRoom(result.state, "game:created", { activity: result.activity });
  res.json({ game: withCanFinish(result.state, result.player.id), player: result.player });
}));

app.post("/api/games/join", route(async (req, res) => {
  const result = await joinGameAction(req.body);
  emitRoom(result.state, "game:joined", { activity: result.activity });
  res.json({ game: withCanFinish(result.state, result.player.id), player: result.player });
}));

app.get("/api/games/:id", route(async (req, res) => {
  const game = await getPublicGame(req.params.id, req.query.playerId);
  res.json(game);
  scheduleAi(game.id);
}));

app.post("/api/games/:id/start", route(async (req, res) => {
  const result = await startGameAction({ gameId: req.params.id, playerId: req.body.playerId });
  emitRoom(result.state, "game:started", { activity: result.activity, roundNumber: result.round.number });
  res.json({ game: withCanFinish(result.state, req.body.playerId) });
  scheduleAi(result.state.id);
}));

app.post("/api/games/:id/draw", route(async (req, res) => {
  const result = await drawAction({ gameId: req.params.id, ...req.body });
  emitRoom(result.state, "card:drawn", {
    activity: result.activity,
    source: req.body.source === "discard" ? "discard" : "draw",
    count: result.cards.length
  });
  res.json({ game: withCanFinish(result.state, req.body.playerId), card: result.card, cards: result.cards });
}));

app.post("/api/games/:id/laydown", route(async (req, res) => {
  const result = await laydownAction({ gameId: req.params.id, ...req.body });
  emitRoom(result.state, "combination:laid", { activity: result.activity, validation: result.validation });
  emitFinishEvents(result);
  res.json({ game: withCanFinish(result.state, req.body.playerId), validation: result.validation });
}));

app.post("/api/games/:id/merge", route(async (req, res) => {
  const result = await mergeAction({ gameId: req.params.id, ...req.body });
  emitRoom(result.state, "combination:merged", {
    activity: result.activity,
    targetPlayerId: req.body.targetPlayerId,
    comboId: req.body.comboId,
    validation: result.result.validation
  });
  emitFinishEvents(result);
  res.json({ game: withCanFinish(result.state, req.body.playerId), validation: result.result.validation });
}));

app.post("/api/games/:id/discard", route(async (req, res) => {
  const result = await discardAction({ gameId: req.params.id, ...req.body });
  emitRoom(result.state, "card:discarded", { activity: result.activity, card: result.activity.detail.card });
  if (result.finishResult) {
    emitFinishEvents(result);
  } else {
    emitRoom(result.state, "turn:changed", {
      nextPlayerId: result.activity.detail.nextPlayerId,
      nextPlayerName: result.activity.detail.nextPlayerName,
      nextSeat: result.activity.detail.nextSeat
    });
  }
  res.json({ game: withCanFinish(result.state, req.body.playerId), card: result.card });
  scheduleAi(result.state.id);
}));

app.post("/api/games/:id/reorder", route(async (req, res) => {
  const result = await reorderHandAction({ gameId: req.params.id, ...req.body });
  emitRoom(result.state, "hand:reordered", { playerId: req.body.playerId });
  res.json({ game: withCanFinish(result.state, req.body.playerId), hand: result.hand });
}));

app.post("/api/games/:id/finish", route(async (req, res) => {
  const result = await finishAction({ gameId: req.params.id, playerId: req.body.playerId });
  emitRoom(result.state, "round:ended", { activity: result.activity, scores: result.result.roundScores });
  emitRoom(result.state, "score:updated", { scores: result.result.roundScores });
  if (result.state.status === "game_over") emitRoom(result.state, "game:ended", { winnerTeamId: result.state.winnerTeamId });
  res.json({ game: withCanFinish(result.state, req.body.playerId), result: result.result });
  scheduleAi(result.state.id);
}));

const matchmakingQueue = [];

io.on("connection", (socket) => {
  socket.on("matchmaking:join", async ({ name }, reply) => {
    try {
      const playerName = String(name || "").trim();
      if (!playerName) throw new Error("Enter your name before searching.");
      removeFromMatchmaking(socket.id);
      matchmakingQueue.push({ socketId: socket.id, name: playerName, joinedAt: Date.now() });
      socket.data.matchmaking = true;
      reply?.({ ok: true, position: matchmakingQueue.length });
      emitMatchmakingStatus();
      await matchQueuedPlayers();
    } catch (error) {
      reply?.({ ok: false, error: error.message });
    }
  });

  socket.on("matchmaking:cancel", (_payload, reply) => {
    const removed = removeFromMatchmaking(socket.id);
    socket.data.matchmaking = false;
    emitMatchmakingStatus();
    reply?.({ ok: true, removed });
  });

  socket.on("room:join", async ({ gameId, playerId }, reply) => {
    try {
      const state = await loadGame(gameId);
      if (!state) throw new Error("Game not found.");
      const player = state.players.find((item) => item.id === playerId);
      if (player) {
        player.connected = true;
        await persistPlayer(state.id, player);
        await saveGame(state);
      }
      socket.join(state.id);
      socket.data.gameId = state.id;
      socket.data.playerId = playerId;
      reply?.({ ok: true, game: withCanFinish(state, playerId) });
      scheduleAi(state.id);
    } catch (error) {
      reply?.({ ok: false, error: error.message });
    }
  });

  socket.on("action:draw", socketAction(socket, drawAction, "card:drawn"));
  socket.on("action:laydown", socketAction(socket, laydownAction, "combination:laid"));
  socket.on("action:merge", socketAction(socket, mergeAction, "combination:merged"));
  socket.on("action:reorder", socketAction(socket, reorderHandAction, "hand:reordered"));
  socket.on("action:discard", async (payload, reply) => {
    await socketAction(socket, discardAction, "card:discarded")(payload, reply);
    const state = await loadGame(payload.gameId);
    if (state) {
      emitRoom(state, "turn:changed");
      scheduleAi(state.id);
    }
  });
  socket.on("action:finish", async (payload, reply) => {
    await socketAction(socket, finishAction, "round:ended")(payload, reply);
    const state = await loadGame(payload.gameId);
    if (state) {
      emitRoom(state, "score:updated");
      if (state.status === "game_over") emitRoom(state, "game:ended");
      scheduleAi(state.id);
    }
  });

  socket.on("disconnect", async () => {
    if (removeFromMatchmaking(socket.id)) emitMatchmakingStatus();
    if (!socket.data.gameId || !socket.data.playerId) return;
    const state = await loadGame(socket.data.gameId);
    if (!state) return;
    disconnectPlayer(state, socket.data.playerId);
    const player = state.players.find((item) => item.id === socket.data.playerId);
    if (player) await persistPlayer(state.id, player);
    await saveGame(state);
    emitRoom(state, "game:joined");
  });
});

if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.get("*", (_req, res) => res.sendFile(path.join(clientDistPath, "index.html")));
}

server.listen(PORT, () => {
  console.log(`Pinki server listening on http://localhost:${PORT}`);
});

function route(handler) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      res.status(400).json({ error: error.message });
    }
  };
}

function socketAction(socket, action, event) {
  return async (payload, reply) => {
    try {
      const result = await action(payload);
      socket.join(result.state.id);
      emitRoom(result.state, event, socketPayload(result, payload));
      emitFinishEvents(result);
      reply?.({ ok: true, game: withCanFinish(result.state, payload.playerId) });
    } catch (error) {
      reply?.({ ok: false, error: error.message });
    }
  };
}

function emitRoom(state, event, payload = {}) {
  io.to(state.id).emit(event, { gameId: state.id, ...payload });
  io.to(state.id).emit("game:update", { gameId: state.id, event, ...payload });
}

function emitFinishEvents(result) {
  if (!result.finishResult) return;
  emitRoom(result.state, "round:ended", {
    activity: result.finishActivity,
    scores: result.finishResult.roundScores
  });
  emitRoom(result.state, "score:updated", { scores: result.finishResult.roundScores });
  if (result.state.status === "game_over") {
    emitRoom(result.state, "game:ended", { winnerTeamId: result.state.winnerTeamId });
  }
}

function scheduleAi(gameId) {
  void maybeRunAiTurn(gameId, emitAiMove).catch((error) => {
    console.error("AI turn failed", error);
  });
}

function emitAiMove(type, result) {
  if (type === "draw") {
    emitRoom(result.state, "card:drawn", {
      activity: result.activity,
      source: result.activity.detail.source,
      count: result.cards.length
    });
    return;
  }
  if (type === "laydown") {
    emitRoom(result.state, "combination:laid", { activity: result.activity, validation: result.validation });
    emitFinishEvents(result);
    return;
  }
  if (type === "merge") {
    emitRoom(result.state, "combination:merged", {
      activity: result.activity,
      targetPlayerId: result.activity.detail.targetPlayerId,
      comboId: result.activity.detail.comboId,
      validation: result.result.validation
    });
    emitFinishEvents(result);
    return;
  }
  if (type === "discard") {
    emitRoom(result.state, "card:discarded", { activity: result.activity, card: result.activity.detail.card });
    if (result.finishResult) {
      emitFinishEvents(result);
    } else {
      emitRoom(result.state, "turn:changed", {
        nextPlayerId: result.activity.detail.nextPlayerId,
        nextPlayerName: result.activity.detail.nextPlayerName,
        nextSeat: result.activity.detail.nextSeat
      });
    }
    return;
  }
  if (type === "finish") {
    emitRoom(result.state, "round:ended", { activity: result.activity, scores: result.result.roundScores });
    emitRoom(result.state, "score:updated", { scores: result.result.roundScores });
    if (result.state.status === "game_over") emitRoom(result.state, "game:ended", { winnerTeamId: result.state.winnerTeamId });
  }
}

function socketPayload(result, payload) {
  if (result.activity) return { activity: result.activity };
  if (result.validation) return { validation: result.validation };
  return { playerId: payload.playerId };
}

async function matchQueuedPlayers() {
  while (matchmakingQueue.length >= 2) {
    const firstEntry = matchmakingQueue.shift();
    const secondEntry = matchmakingQueue.shift();
    const firstSocket = io.sockets.sockets.get(firstEntry.socketId);
    const secondSocket = io.sockets.sockets.get(secondEntry.socketId);
    if (!firstSocket || !secondSocket) {
      if (firstSocket) matchmakingQueue.unshift(firstEntry);
      if (secondSocket) matchmakingQueue.unshift(secondEntry);
      continue;
    }

    const created = await createMatchedGameAction({
      firstName: firstEntry.name,
      secondName: secondEntry.name
    });
    const started = await startGameAction({
      gameId: created.state.id,
      playerId: created.players[0].id
    });
    const matchedPlayers = [
      [firstSocket, created.players[0]],
      [secondSocket, created.players[1]]
    ];

    for (const [matchedSocket, matchedPlayer] of matchedPlayers) {
      matchedSocket.data.matchmaking = false;
      matchedSocket.data.gameId = started.state.id;
      matchedSocket.data.playerId = matchedPlayer.id;
      matchedSocket.join(started.state.id);
      matchedSocket.emit("matchmaking:matched", {
        player: matchedPlayer,
        game: withCanFinish(started.state, matchedPlayer.id)
      });
    }

    emitRoom(started.state, "game:started", {
      activity: started.activity,
      roundNumber: started.round.number,
      matched: true
    });
    scheduleAi(started.state.id);
  }
  emitMatchmakingStatus();
}

function removeFromMatchmaking(socketId) {
  const index = matchmakingQueue.findIndex((entry) => entry.socketId === socketId);
  if (index === -1) return false;
  matchmakingQueue.splice(index, 1);
  return true;
}

function emitMatchmakingStatus() {
  matchmakingQueue.forEach((entry, index) => {
    io.to(entry.socketId).emit("matchmaking:status", {
      searching: true,
      position: index + 1,
      playersSearching: matchmakingQueue.length
    });
  });
}
