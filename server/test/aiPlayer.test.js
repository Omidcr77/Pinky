import assert from "node:assert/strict";
import test from "node:test";
import { createSoloAiGameAction, startGameAction } from "../src/actions.js";
import { aiDecisionSnapshot, maybeRunAiTurn, runAiTurn } from "../src/aiPlayer.js";
import { currentRound, validateCombination } from "../src/gameLogic.js";
import { getDb } from "../src/db.js";
import { loadGame, persistRound, saveGame } from "../src/store.js";

test("creating a solo AI game fills seats and persists AI player type", async () => {
  const { state, player } = await createSoloAiGameAction({ name: "omid" });

  assert.equal(state.mode, "solo_ai");
  assert.equal(player.seat, 1);
  assert.deepEqual(state.players.map((item) => item.seat), [1, 2, 3, 4]);
  assert.deepEqual(state.players.map((item) => item.type), ["human", "ai", "ai", "ai"]);
  assert.equal(state.players[0].teamId, state.players[2].teamId);
  assert.equal(state.players[1].teamId, state.players[3].teamId);

  const db = await getDb();
  const rows = await db.all("SELECT seat, type FROM players WHERE game_id = ? ORDER BY seat", state.id);
  assert.deepEqual(rows.map((row) => row.type), ["human", "ai", "ai", "ai"]);
});

test("AI decision snapshot exposes only AI hand plus public counts", async () => {
  let { state, player } = await createSoloAiGameAction({ name: "omid" });
  state = (await startGameAction({ gameId: state.id, playerId: player.id })).state;
  const ai = state.players[1];
  const snapshot = aiDecisionSnapshot(state, ai.id);

  assert.equal(snapshot.player.id, ai.id);
  assert.ok(snapshot.hand.length > 0);
  assert.equal(snapshot.players.length, 4);
  assert.ok(snapshot.players.every((item) => typeof item.handCount === "number"));
  assert.ok(snapshot.players.every((item) => !("hand" in item)));
});

test("one AI turn uses validated actions and can finish a round", async () => {
  let { state, player } = await createSoloAiGameAction({ name: "omid" });
  state = (await startGameAction({ gameId: state.id, playerId: player.id })).state;
  state = await loadGame(state.id);
  const ai = state.players[1];
  const round = currentRound(state);
  round.currentSeat = ai.seat;
  round.pendingDrawPlayerId = null;
  round.discardPile = [];
  round.drawPile = [card("draw-five", "5", "clubs", null)];
  round.hands[ai.id] = [
    card("ai-three", "3", "clubs", ai.id),
    card("ai-four", "4", "clubs", ai.id),
    card("ai-six", "6", "clubs", ai.id)
  ];
  for (const other of state.players.filter((item) => item.id !== ai.id)) {
    round.hands[other.id] = [];
  }
  await persistRound(state.id, round);
  await saveGame(state);

  const events = [];
  const result = await runAiTurn(state.id, ai.id, (type) => events.push(type));
  const updated = await loadGame(state.id);

  assert.ok(result);
  assert.deepEqual(events, ["draw", "laydown"]);
  assert.equal(updated.status, "round_over");
  assert.equal(currentRound(updated).winnerPlayerId, ai.id);
});

test("AI loop advances across AI opponents and stops on the human seat", async () => {
  let { state, player } = await createSoloAiGameAction({ name: "omid" });
  state = (await startGameAction({ gameId: state.id, playerId: player.id })).state;
  state = await loadGame(state.id);
  const round = currentRound(state);
  round.currentSeat = 2;
  round.pendingDrawPlayerId = null;
  round.discardPile = [];
  round.drawPile = [
    card("draw-a", "K", "clubs"),
    card("draw-b", "Q", "diamonds"),
    card("draw-c", "J", "spades")
  ];
  const aiPlayers = state.players.filter((item) => item.type === "ai");
  round.hands[aiPlayers[0].id] = [
    card(`${aiPlayers[0].id}-low`, "3", "clubs", aiPlayers[0].id),
    card(`${aiPlayers[0].id}-high`, "9", "hearts", aiPlayers[0].id)
  ];
  round.hands[aiPlayers[1].id] = [
    card(`${aiPlayers[1].id}-low`, "4", "diamonds", aiPlayers[1].id),
    card(`${aiPlayers[1].id}-high`, "10", "spades", aiPlayers[1].id)
  ];
  round.hands[aiPlayers[2].id] = [
    card(`${aiPlayers[2].id}-low`, "6", "hearts", aiPlayers[2].id),
    card(`${aiPlayers[2].id}-high`, "Q", "diamonds", aiPlayers[2].id)
  ];
  round.hands[player.id] = [card("human-card", "A", "spades", player.id)];
  await persistRound(state.id, round);
  await saveGame(state);

  const events = [];
  await maybeRunAiTurn(state.id, (type) => events.push(type));
  const updated = await loadGame(state.id);

  assert.equal(currentRound(updated).currentSeat, 1);
  assert.equal(events.filter((event) => event === "discard").length, 3);
});

test("AI avoids laying a non-finishing run that spends multiple wild cards", async () => {
  let { state, player } = await createSoloAiGameAction({ name: "omid" });
  state = (await startGameAction({ gameId: state.id, playerId: player.id })).state;
  state = await loadGame(state.id);
  const ai = state.players[1];
  const round = currentRound(state);
  round.currentSeat = ai.seat;
  round.pendingDrawPlayerId = null;
  round.discardPile = [];
  round.drawPile = [card("draw-trash", "K", "clubs")];
  round.hands[ai.id] = [
    card("five-hearts", "5", "hearts", ai.id),
    card("wild-one", "2", "spades", ai.id),
    card("wild-two", "2", "clubs", ai.id),
    card("eight-hearts", "8", "hearts", ai.id),
    card("loose-nine", "9", "diamonds", ai.id)
  ];
  await persistRound(state.id, round);
  await saveGame(state);

  const events = [];
  await runAiTurn(state.id, ai.id, (type) => events.push(type));
  const updated = await loadGame(state.id);
  const updatedRound = currentRound(updated);

  assert.deepEqual(events, ["draw", "discard"]);
  assert.equal(updatedRound.combinations[ai.id].length, 0);
});

test("AI does not waste a wild on a combination that is already valid", async () => {
  let { state, player } = await createSoloAiGameAction({ name: "omid" });
  state = (await startGameAction({ gameId: state.id, playerId: player.id })).state;
  state = await loadGame(state.id);
  const ai = state.players[1];
  const naturalThreeId = `natural-three-${ai.id}`;
  const naturalFourId = `natural-four-${ai.id}`;
  const naturalFiveId = `natural-five-${ai.id}`;
  const savedWildId = `saved-wild-${ai.id}`;
  const round = currentRound(state);
  round.currentSeat = ai.seat;
  round.pendingDrawPlayerId = null;
  round.discardPile = [];
  round.drawPile = [card(`draw-king-${ai.id}`, "K", "diamonds")];
  round.hands[ai.id] = [
    card(naturalThreeId, "3", "clubs", ai.id),
    card(naturalFourId, "4", "clubs", ai.id),
    card(naturalFiveId, "5", "clubs", ai.id),
    card(savedWildId, "2", "hearts", ai.id),
    card(`loose-nine-${ai.id}`, "9", "diamonds", ai.id)
  ];
  await persistRound(state.id, round);
  await saveGame(state);

  await runAiTurn(state.id, ai.id);
  const updated = await loadGame(state.id);
  const updatedRound = currentRound(updated);
  const laidCards = updatedRound.combinations[ai.id].flatMap((combo) => combo.cards);

  assert.deepEqual(laidCards.map((item) => item.id).sort(), [
    naturalFiveId,
    naturalFourId,
    naturalThreeId
  ].sort());
  assert.ok(updatedRound.hands[ai.id].some((item) => item.id === savedWildId));
});

test("AI may use legal wild sets when they finish the round", async () => {
  let { state, player } = await createSoloAiGameAction({ name: "omid" });
  state = (await startGameAction({ gameId: state.id, playerId: player.id })).state;
  state = await loadGame(state.id);
  const ai = state.players[1];
  const round = currentRound(state);
  const naturalIds = ["spades", "hearts", "diamonds"].map((suit) => `finish-three-${suit}-${ai.id}`);
  const wildIds = ["spades", "hearts", "clubs"].map((suit) => `finish-wild-${suit}-${ai.id}`);
  round.currentSeat = ai.seat;
  round.pendingDrawPlayerId = null;
  round.discardPile = [];
  round.drawPile = [
    card(`finish-draw-reserve-${ai.id}`, "8", "spades"),
    card(`finish-draw-${ai.id}`, "K", "diamonds")
  ];
  round.hands[ai.id] = [
    ...naturalIds.map((id, index) => card(id, "3", ["spades", "hearts", "diamonds"][index], ai.id)),
    ...wildIds.map((id, index) => card(id, "2", ["spades", "hearts", "clubs"][index], ai.id))
  ];
  await persistRound(state.id, round);
  await saveGame(state);

  await runAiTurn(state.id, ai.id);
  const updated = await loadGame(state.id);
  const updatedRound = currentRound(updated);
  const laidCards = updatedRound.combinations[ai.id].flatMap((combo) => combo.cards);

  assert.deepEqual(laidCards.map((item) => item.id).sort(), [...naturalIds, ...wildIds].sort());
  assert.equal(updatedRound.hands[ai.id].length, 0);
  assert.equal(updated.status, "round_over");
});

test("AI avoids legal wild sets while its hand is still large", async () => {
  let { state, player } = await createSoloAiGameAction({ name: "omid" });
  state = (await startGameAction({ gameId: state.id, playerId: player.id })).state;
  state = await loadGame(state.id);
  const ai = state.players[1];
  const round = currentRound(state);
  const wildId = `early-wild-${ai.id}`;
  round.currentSeat = ai.seat;
  round.pendingDrawPlayerId = null;
  round.discardPile = [];
  round.drawPile = [
    card(`early-reserve-${ai.id}`, "8", "spades"),
    card(`early-draw-${ai.id}`, "K", "diamonds")
  ];
  round.hands[ai.id] = [
    card(`early-three-a-${ai.id}`, "3", "clubs", ai.id),
    card(`early-three-b-${ai.id}`, "3", "hearts", ai.id),
    card(wildId, "2", "spades", ai.id),
    card(`early-four-${ai.id}`, "4", "diamonds", ai.id),
    card(`early-six-${ai.id}`, "6", "spades", ai.id),
    card(`early-eight-${ai.id}`, "8", "clubs", ai.id),
    card(`early-nine-${ai.id}`, "9", "hearts", ai.id),
    card(`early-jack-${ai.id}`, "J", "diamonds", ai.id)
  ];
  await persistRound(state.id, round);
  await saveGame(state);

  await runAiTurn(state.id, ai.id);
  const updated = await loadGame(state.id);
  const updatedRound = currentRound(updated);

  const wastefulSet = updatedRound.combinations[ai.id].find((combo) => (
    combo.type === "set" && combo.cards.some((item) => item.id === wildId)
  ));
  assert.equal(wastefulSet, undefined);
});

test("AI uses a wild when the combination genuinely needs it", async () => {
  let { state, player } = await createSoloAiGameAction({ name: "omid" });
  state = (await startGameAction({ gameId: state.id, playerId: player.id })).state;
  state = await loadGame(state.id);
  const ai = state.players[1];
  const neededWildId = `needed-wild-${ai.id}`;
  const round = currentRound(state);
  round.currentSeat = ai.seat;
  round.pendingDrawPlayerId = null;
  round.discardPile = [];
  round.drawPile = [card(`draw-king-needed-${ai.id}`, "K", "diamonds")];
  round.hands[ai.id] = [
    card(`needed-three-${ai.id}`, "3", "clubs", ai.id),
    card(`needed-four-${ai.id}`, "4", "clubs", ai.id),
    card(`needed-six-${ai.id}`, "6", "clubs", ai.id),
    card(neededWildId, "2", "hearts", ai.id),
    card(`needed-nine-${ai.id}`, "9", "diamonds", ai.id)
  ];
  await persistRound(state.id, round);
  await saveGame(state);

  await runAiTurn(state.id, ai.id);
  const updated = await loadGame(state.id);
  const updatedRound = currentRound(updated);
  const laidCards = updatedRound.combinations[ai.id].flatMap((combo) => combo.cards);

  assert.ok(laidCards.some((item) => item.id === neededWildId));
  assert.equal(validateCombination(laidCards).valid, true);
});

test("AI takes the discard pile and ends the round when the draw pile is empty", async () => {
  let { state, player } = await createSoloAiGameAction({ name: "omid" });
  state = (await startGameAction({ gameId: state.id, playerId: player.id })).state;
  state = await loadGame(state.id);
  const ai = state.players[2];
  const round = currentRound(state);
  round.currentSeat = ai.seat;
  round.pendingDrawPlayerId = null;
  round.drawPile = [];
  round.discardPile = [card("face-up-ace", "A", "spades")];
  round.hands[ai.id] = [
    card("ai-king", "K", "clubs", ai.id),
    card("ai-eight", "8", "diamonds", ai.id)
  ];
  await persistRound(state.id, round);
  await saveGame(state);

  const events = [];
  await runAiTurn(state.id, ai.id, (type) => events.push(type));
  const updated = await loadGame(state.id);

  assert.deepEqual(events, ["draw", "discard"]);
  assert.equal(updated.status, "round_over");
  assert.equal(currentRound(updated).winnerPlayerId, null);
  assert.equal(currentRound(updated).scores.every((score) => score.breakdown.exhaustedDeck), true);
});

function card(id, rank, suit, ownerPlayerId) {
  return {
    id,
    rank,
    suit,
    wild: rank === "2",
    ownerPlayerId
  };
}
