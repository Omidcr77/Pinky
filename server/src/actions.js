import {
  addPlayer,
  addActivity,
  canFinish,
  completeExhaustedRound,
  completeRound,
  currentRound,
  discardCard,
  drawCard,
  finishRound,
  layDown,
  mergeIntoCombination,
  publicState,
  reconnectPlayer,
  reorderHand,
  startRound
} from "./gameLogic.js";
import { createGame, loadGame, persistMove, persistPlayer, persistRound, persistScores, saveGame } from "./store.js";

export async function createGameAction({ name }) {
  const state = await createGame(name || "Host");
  const player = addPlayer(state, { name });
  const activity = addActivity(state, playerActivity(state, player.id, "created the room", "room"));
  await persistPlayer(state.id, player);
  await saveGame(state);
  return { state, player, activity };
}

export async function createSoloAiGameAction({ name }) {
  const state = await createGame(name || "Player");
  const human = addPlayer(state, { name, type: "human" });
  const aiPlayers = [
    addPlayer(state, { name: "Pinki AI 1", type: "ai" }),
    addPlayer(state, { name: "Pinki Partner", type: "ai" }),
    addPlayer(state, { name: "Pinki AI 2", type: "ai" })
  ];
  state.mode = "solo_ai";
  const activity = addActivity(state, playerActivity(state, human.id, "created a solo AI room", "room"));
  for (const player of [human, ...aiPlayers]) {
    await persistPlayer(state.id, player);
  }
  await saveGame(state);
  return { state, player: human, aiPlayers, activity };
}

export async function createOneVsOneGameAction({ name }) {
  const state = await createGame(name || "Player 1");
  state.mode = "one_vs_one_ai";
  const human = addPlayer(state, { name, type: "human", seat: 1 });
  const aiPartner = addPlayer(state, { name: "Pinki Partner A", type: "ai", seat: 3 });
  const activity = addActivity(state, playerActivity(state, human.id, "created a 1 vs 1 room", "room"));
  for (const player of [human, aiPartner]) {
    await persistPlayer(state.id, player);
  }
  await saveGame(state);
  return { state, player: human, aiPlayers: [aiPartner], activity };
}

export async function createMatchedGameAction({ firstName, secondName }) {
  const state = await createGame(firstName || "Player 1");
  state.mode = "matchmaking";
  const firstPlayer = addPlayer(state, { name: firstName, type: "human", seat: 1 });
  const secondPlayer = addPlayer(state, { name: secondName, type: "human", seat: 2 });
  const aiPlayers = [
    addPlayer(state, { name: "Pinki Partner A", type: "ai", seat: 3 }),
    addPlayer(state, { name: "Pinki Partner B", type: "ai", seat: 4 })
  ];
  const activity = addActivity(state, playerActivity(state, firstPlayer.id, `matched with ${secondPlayer.name}`, "room"));
  for (const player of [firstPlayer, secondPlayer, ...aiPlayers]) {
    await persistPlayer(state.id, player);
  }
  await saveGame(state);
  return { state, players: [firstPlayer, secondPlayer], aiPlayers, activity };
}

export async function joinGameAction({ code, name, playerId }) {
  const normalizedCode = String(code || "").trim();
  if (!/^\d{6}$/.test(normalizedCode)) throw new Error("Room code must be exactly 6 digits.");
  const state = await loadGame(normalizedCode);
  if (!state) throw new Error("Room not found.");
  let player = playerId ? reconnectPlayer(state, playerId) : null;
  if (player?.type === "ai") throw new Error("AI seats cannot be joined by humans.");
  const addedPlayers = [];
  if (!player && state.mode === "one_vs_one_ai") {
    if (state.players.some((item) => item.type === "human" && item.seat === 2)) {
      throw new Error("This 1 vs 1 room already has both human players.");
    }
    player = addPlayer(state, { name, playerId, type: "human", seat: 2 });
    addedPlayers.push(player, addPlayer(state, { name: "Pinki Partner B", type: "ai", seat: 4 }));
  } else if (!player) {
    player = addPlayer(state, { name, playerId });
    addedPlayers.push(player);
  }
  const activity = addActivity(state, playerActivity(state, player.id, "joined the room", "room"));
  for (const addedPlayer of addedPlayers.length ? addedPlayers : [player]) {
    await persistPlayer(state.id, addedPlayer);
  }
  await saveGame(state);
  return { state, player, activity };
}

export async function startGameAction({ gameId, playerId }) {
  const state = await mustLoad(gameId);
  ensurePlayer(state, playerId);
  const round = startRound(state);
  const activity = addActivity(state, playerActivity(state, playerId, `started round ${round.number}`, "round"));
  await persistRound(state.id, round);
  await persistMove(state.id, round.id, playerId, "start", {});
  await saveGame(state);
  return { state, round, activity };
}

export async function drawAction({ gameId, playerId, source }) {
  const state = await mustLoad(gameId);
  const pickedCards = drawCard(state, playerId, source || "draw");
  const round = currentRound(state);
  const isDiscardPickup = source === "discard";
  const drawSource = isDiscardPickup ? "discard pile" : "draw pile";
  const message = isDiscardPickup
    ? `picked up ${pickedCards.length} discarded ${pickedCards.length === 1 ? "card" : "cards"}`
    : "drew from the draw pile";
  const activity = addActivity(state, playerActivity(state, playerId, message, "draw", {
    source: source === "discard" ? "discard" : "draw",
    count: pickedCards.length,
    cards: source === "discard" ? pickedCards.map(publicCard) : undefined
  }));
  await persistRound(state.id, round);
  await persistMove(state.id, round.id, playerId, "draw", {
    source,
    cardIds: pickedCards.map((card) => card.id),
    activityId: activity.id
  });
  await saveGame(state);
  return { state, cards: pickedCards, card: pickedCards[pickedCards.length - 1], activity };
}

export async function laydownAction({ gameId, playerId, cardIds }) {
  const state = await mustLoad(gameId);
  const validation = layDown(state, playerId, cardIds || []);
  const round = currentRound(state);
  const combo = round.combinations[playerId][round.combinations[playerId].length - 1];
  const activity = addActivity(state, playerActivity(state, playerId, `laid a ${validation.type}`, "laydown", {
    comboType: validation.type,
    cards: combo.cards.map(publicCard)
  }));
  const finishResult = finishIfHandEmpty(state, playerId);
  const finishActivity = finishResult ? addFinishActivity(state, playerId, finishResult, "used all cards") : null;
  await persistRound(state.id, round);
  await persistMove(state.id, round.id, playerId, "laydown", { cardIds, type: validation.type, activityId: activity.id });
  if (finishResult) {
    await persistMove(state.id, round.id, playerId, "auto_finish", { reason: "empty_hand_after_laydown", activityId: finishActivity.id });
    await persistScores(state.id, round.id, finishResult.roundScores);
  }
  await saveGame(state);
  return { state, validation, activity, finishResult, finishActivity };
}

export async function mergeAction({ gameId, playerId, targetPlayerId, comboId, cardIds }) {
  const state = await mustLoad(gameId);
  const result = mergeIntoCombination(state, playerId, targetPlayerId, comboId, cardIds || []);
  const round = currentRound(state);
  const activity = addActivity(state, playerActivity(state, playerId, `added to ${result.targetPlayer.name}'s ${result.validation.type}`, "merge", {
    targetPlayerId,
    targetPlayerName: result.targetPlayer.name,
    comboId,
    comboType: result.validation.type,
    addedCards: result.addedCards.map(publicCard),
    cards: result.combo.cards.map(publicCard)
  }));
  const finishResult = finishIfHandEmpty(state, playerId);
  const finishActivity = finishResult ? addFinishActivity(state, playerId, finishResult, "used all cards") : null;
  await persistRound(state.id, round);
  await persistMove(state.id, round.id, playerId, "merge", {
    targetPlayerId,
    comboId,
    cardIds,
    type: result.validation.type,
    activityId: activity.id
  });
  if (finishResult) {
    await persistMove(state.id, round.id, playerId, "auto_finish", { reason: "empty_hand_after_merge", activityId: finishActivity.id });
    await persistScores(state.id, round.id, finishResult.roundScores);
  }
  await saveGame(state);
  return { state, result, activity, finishResult, finishActivity };
}

export async function discardAction({ gameId, playerId, cardId }) {
  const state = await mustLoad(gameId);
  const card = discardCard(state, playerId, cardId);
  const round = currentRound(state);
  const finishResult = finishIfHandEmpty(state, playerId) || finishIfDeckExhausted(state);
  const nextPlayer = finishResult ? null : state.players.find((player) => player.seat === round.currentSeat);
  const activity = addActivity(state, playerActivity(state, playerId, `discarded ${cardLabel(card)}`, "discard", {
    card: publicCard(card),
    nextPlayerId: nextPlayer?.id,
    nextPlayerName: nextPlayer?.name,
    nextSeat: nextPlayer?.seat
  }));
  const finishActivity = finishResult
    ? addFinishActivity(state, playerId, finishResult, finishResult.exhaustedDeck ? "draw pile exhausted" : "discarded their last card")
    : null;
  await persistRound(state.id, round);
  await persistMove(state.id, round.id, playerId, "discard", { cardId: card.id, activityId: activity.id });
  if (finishResult) {
    await persistMove(state.id, round.id, playerId, finishResult.exhaustedDeck ? "exhausted_round" : "auto_finish", {
      reason: finishResult.exhaustedDeck ? "draw_pile_exhausted_after_discard" : "empty_hand_after_discard",
      activityId: finishActivity.id
    });
    await persistScores(state.id, round.id, finishResult.roundScores);
  }
  await saveGame(state);
  return { state, card, activity, finishResult, finishActivity };
}

export async function reorderHandAction({ gameId, playerId, orderedCardIds }) {
  const state = await mustLoad(gameId);
  const hand = reorderHand(state, playerId, orderedCardIds);
  const round = currentRound(state);
  await persistRound(state.id, round);
  await persistMove(state.id, round.id, playerId, "reorder_hand", { orderedCardIds });
  await saveGame(state);
  return { state, hand };
}

export async function finishAction({ gameId, playerId, comboFilter }) {
  const state = await mustLoad(gameId);
  const result = finishRound(state, playerId, comboFilter);
  const round = currentRound(state);
  const activity = addActivity(state, playerActivity(state, playerId, "finished the round", "finish", {
    scores: result.roundScores.map((score) => ({
      teamId: score.teamId,
      roundScore: score.roundScore,
      totalScore: score.totalScore
    })),
    gameOver: state.status === "game_over",
    winnerTeamId: state.winnerTeamId
  }));
  await persistRound(state.id, round);
  await persistMove(state.id, round.id, playerId, "finish", { winnerPlayerId: playerId, activityId: activity.id });
  await persistScores(state.id, round.id, result.roundScores);
  await saveGame(state);
  return { state, result, activity };
}

export async function getPublicGame(gameId, playerId) {
  const state = await mustLoad(gameId);
  return publicState(state, playerId);
}

export function withCanFinish(state, playerId) {
  const snapshot = publicState(state, playerId);
  snapshot.canFinish = playerId ? canFinish(state, playerId) : false;
  return snapshot;
}

async function mustLoad(gameId) {
  const state = await loadGame(gameId);
  if (!state) throw new Error("Game not found.");
  return state;
}

function ensurePlayer(state, playerId) {
  if (!state.players.some((player) => player.id === playerId)) throw new Error("Unknown player.");
}

function finishIfHandEmpty(state, playerId) {
  const round = currentRound(state);
  if (!round || round.status !== "active") return null;
  if ((round.hands[playerId] || []).length > 0) return null;
  return completeRound(state, playerId, []);
}

function finishIfDeckExhausted(state) {
  const round = currentRound(state);
  if (!round || round.status !== "active") return null;
  if (round.drawPile.length > 0) return null;
  return completeExhaustedRound(state);
}

function addFinishActivity(state, playerId, result, reason) {
  return addActivity(state, playerActivity(state, playerId, `finished the round: ${reason}`, "finish", {
    scores: result.roundScores.map((score) => ({
      teamId: score.teamId,
      roundScore: score.roundScore,
      totalScore: score.totalScore
    })),
    gameOver: state.status === "game_over",
    winnerTeamId: state.winnerTeamId
  }));
}

function playerActivity(state, playerId, message, type, detail = {}) {
  const player = state.players.find((item) => item.id === playerId);
  return {
    type,
    playerId,
    playerName: player?.name || "A player",
    seat: player?.seat,
    teamId: player?.teamId,
    message,
    detail
  };
}

function publicCard(card) {
  return {
    id: card.id,
    rank: card.rank,
    suit: card.suit,
    wild: card.wild
  };
}

function cardLabel(card) {
  const symbols = { spades: "\u2660", hearts: "\u2665", diamonds: "\u2666", clubs: "\u2663" };
  return `${card.rank}${symbols[card.suit] || ""}`;
}
