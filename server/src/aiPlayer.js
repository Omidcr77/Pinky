import {
  cardPoints,
  currentRound,
  partitionHand,
  possibleCombos,
  validateCombination
} from "./gameLogic.js";
import {
  discardAction,
  drawAction,
  finishAction,
  laydownAction,
  mergeAction
} from "./actions.js";
import { loadGame } from "./store.js";

const runningGames = new Set();
const AI_DELAY_MS = Number(process.env.AI_DELAY_MS ?? 800);
const EARLY_HAND_SIZE = 8;

export async function maybeRunAiTurn(gameId, emitMove) {
  if (runningGames.has(gameId)) return;
  runningGames.add(gameId);
  try {
    for (let turnCount = 0; turnCount < 20; turnCount += 1) {
      const state = await loadGame(gameId);
      const round = currentRound(state);
      if (!round || round.status !== "active") return;
      const player = state.players.find((item) => item.seat === round.currentSeat);
      if (!player || player.type !== "ai") return;
      await delay(AI_DELAY_MS);
      await runAiTurn(gameId, player.id, emitMove);
    }
  } finally {
    runningGames.delete(gameId);
  }
}

export async function runAiTurn(gameId, aiPlayerId, emitMove = () => {}) {
  let state = await loadGame(gameId);
  let round = currentRound(state);
  const player = state.players.find((item) => item.id === aiPlayerId);
  if (!player || player.type !== "ai") throw new Error("AI player was not found.");
  if (!round || round.status !== "active" || player.seat !== round.currentSeat) return null;

  if (canAiFinish(state, aiPlayerId)) {
    const hand = currentRound(state)?.hands[aiPlayerId] || [];
    const result = await finishAction({
      gameId,
      playerId: aiPlayerId,
      comboFilter: isValidAiFinishCombo
    });
    emitMove("finish", result);
    return result;
  }

  const source = shouldDrawDiscard(aiDecisionSnapshot(state, aiPlayerId)) ? "discard" : "draw";
  let result = await drawAction({ gameId, playerId: aiPlayerId, source });
  emitMove("draw", result);
  state = result.state;
  round = currentRound(state);
  if (!round || round.status !== "active") return result;

  result = await performUsefulMerges(gameId, aiPlayerId, emitMove);
  if (result?.finishResult || (result && result.state.status !== "active")) return result;

  result = await performUsefulLaydowns(gameId, aiPlayerId, emitMove);
  if (result?.finishResult || (result && result.state.status !== "active")) return result;

  result = await performUsefulMerges(gameId, aiPlayerId, emitMove);
  if (result?.finishResult || (result && result.state.status !== "active")) return result;

  state = await loadGame(gameId);
  if (canAiFinish(state, aiPlayerId)) {
    const hand = currentRound(state)?.hands[aiPlayerId] || [];
    result = await finishAction({
      gameId,
      playerId: aiPlayerId,
      comboFilter: isValidAiFinishCombo
    });
    emitMove("finish", result);
    return result;
  }

  const cardId = chooseDiscard(aiDecisionSnapshot(state, aiPlayerId));
  result = await discardAction({ gameId, playerId: aiPlayerId, cardId });
  emitMove("discard", result);
  return result;
}

function canAiFinish(state, aiPlayerId) {
  const round = currentRound(state);
  if (!round) return false;
  const hand = round.hands[aiPlayerId] || [];
  return Boolean(partitionHand(hand, isValidAiFinishCombo));
}

function isValidAiFinishCombo(combo) {
  return validateCombination(combo).valid;
}

export function aiDecisionSnapshot(state, aiPlayerId) {
  const round = currentRound(state);
  const player = state.players.find((item) => item.id === aiPlayerId);
  return {
    player,
    hand: [...(round?.hands[aiPlayerId] || [])],
    discardPile: [...(round?.discardPile || [])],
    drawPileCount: round?.drawPile.length || 0,
    combinations: structuredClone(round?.combinations || {}),
    players: state.players.map((item) => ({
      id: item.id,
      name: item.name,
      seat: item.seat,
      teamId: item.teamId,
      type: item.type || "human",
      handCount: round?.hands[item.id]?.length || 0
    }))
  };
}

async function performUsefulLaydowns(gameId, aiPlayerId, emitMove) {
  let lastResult = null;
  for (let index = 0; index < 3; index += 1) {
    const state = await loadGame(gameId);
    const round = currentRound(state);
    if (!round || round.status !== "active") return lastResult;
    const combo = chooseBestCombo(round.hands[aiPlayerId] || []);
    if (!combo) return lastResult;
    const result = await laydownAction({ gameId, playerId: aiPlayerId, cardIds: combo.map((card) => card.id) });
    emitMove("laydown", result);
    lastResult = result;
    if (result.finishResult || result.state.status !== "active") return result;
  }
  return lastResult;
}

async function performUsefulMerges(gameId, aiPlayerId, emitMove) {
  let lastResult = null;
  for (let index = 0; index < 5; index += 1) {
    const state = await loadGame(gameId);
    const round = currentRound(state);
    if (!round || round.status !== "active") return lastResult;
    const merge = chooseMerge(state, aiPlayerId);
    if (!merge) return lastResult;
    const result = await mergeAction({ gameId, playerId: aiPlayerId, ...merge });
    emitMove("merge", result);
    lastResult = result;
    if (result.finishResult || result.state.status !== "active") return result;
  }
  return lastResult;
}

function shouldDrawDiscard(snapshot) {
  if (!snapshot.discardPile.length) return false;
  if (snapshot.drawPileCount === 0) return true;
  const withDiscard = [...snapshot.hand, ...snapshot.discardPile];
  if (chooseBestCombo(withDiscard) && !chooseBestCombo(snapshot.hand)) return true;
  return Boolean(chooseMergeFromSnapshot({ ...snapshot, hand: withDiscard }));
}

function chooseBestCombo(cards) {
  return possibleCombos(cards)
    .filter((combo) => combo.length >= 3)
    .filter((combo) => isEfficientAiCombo(combo, cards))
    .sort((a, b) => comboScore(b) - comboScore(a))[0] || null;
}

function comboScore(combo) {
  const wildCount = combo.filter((card) => card.wild || card.rank === "2").length;
  return combo.length * 10 - wildCount;
}

function isEfficientAiCombo(combo, availableCards = combo) {
  const validation = validateCombination(combo);
  if (!validation.valid) return false;
  if (hasRedundantWild(combo)) return false;
  if (validation.type === "set" && combo.some(isWild) && availableCards.length >= EARLY_HAND_SIZE) return false;
  if (validation.type !== "run") return true;
  return combo.filter((card) => card.wild || card.rank === "2").length <= 1;
}

function hasRedundantWild(combo) {
  return combo.some((card) => {
    if (!isWild(card)) return false;
    const withoutWild = combo.filter((item) => item.id !== card.id);
    return withoutWild.length >= 3 && validateCombination(withoutWild).valid;
  });
}

function chooseMerge(state, aiPlayerId) {
  return chooseMergeFromSnapshot(aiDecisionSnapshot(state, aiPlayerId));
}

function chooseMergeFromSnapshot(snapshot) {
  const teamIds = new Set(snapshot.players.filter((player) => player.teamId === snapshot.player.teamId).map((player) => player.id));
  for (const targetPlayerId of teamIds) {
    for (const combo of snapshot.combinations[targetPlayerId] || []) {
      for (const card of snapshot.hand) {
        if (isWild(card)) continue;
        const merged = [...combo.cards, card];
        if (validateCombination(merged).valid && isEfficientAiCombo(merged)) {
          return { targetPlayerId, comboId: combo.id, cardIds: [card.id] };
        }
      }
    }
  }
  return null;
}

function isWild(card) {
  return card.wild || card.rank === "2";
}

function chooseDiscard(snapshot) {
  return [...snapshot.hand].sort((a, b) => discardScore(a, snapshot) - discardScore(b, snapshot))[0]?.id;
}

function discardScore(card, snapshot) {
  let score = cardPoints(card);
  if (card.wild || card.rank === "2") score += 100;
  score += sameRankCount(card, snapshot.hand) * 8;
  score += nearbyRunCount(card, snapshot.hand) * 4;
  if (helpsOpponent(card, snapshot)) score += 20;
  return score;
}

function sameRankCount(card, hand) {
  return hand.filter((item) => item.id !== card.id && item.rank === card.rank).length;
}

function nearbyRunCount(card, hand) {
  return hand.filter((item) => (
    item.id !== card.id &&
    item.suit === card.suit &&
    Math.abs(rankValue(item.rank) - rankValue(card.rank)) <= 2
  )).length;
}

function helpsOpponent(card, snapshot) {
  const opponentIds = new Set(snapshot.players.filter((player) => player.teamId !== snapshot.player.teamId).map((player) => player.id));
  for (const playerId of opponentIds) {
    for (const combo of snapshot.combinations[playerId] || []) {
      if (validateCombination([...combo.cards, card]).valid) return true;
    }
  }
  return false;
}

function rankValue(rank) {
  return ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"].indexOf(rank);
}

function delay(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}
