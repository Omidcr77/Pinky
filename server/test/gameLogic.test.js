import assert from "node:assert/strict";
import test from "node:test";
import {
  addPlayer,
  canPartitionHand,
  completeRound,
  createInitialState,
  currentRound,
  discardCard,
  drawCard,
  layDown,
  mergeIntoCombination,
  startRound,
  validateCombination
} from "../src/gameLogic.js";
import { createGameAction, discardAction, joinGameAction, startGameAction } from "../src/actions.js";
import { loadGame, persistRound, saveGame } from "../src/store.js";

test("wild 2 validates sets and runs", () => {
  assert.equal(validateCombination([
    card("a-clubs", "A", "clubs"),
    card("wild-hearts", "2", "hearts"),
    card("a-diamonds", "A", "diamonds")
  ]).valid, true);

  assert.equal(validateCombination([
    card("three-clubs", "3", "clubs"),
    card("wild-hearts", "2", "hearts"),
    card("three-diamonds", "3", "diamonds")
  ]).valid, true);

  assert.equal(validateCombination([
    card("seven-diamonds", "7", "diamonds"),
    card("wild-spades", "2", "spades"),
    card("nine-diamonds", "9", "diamonds")
  ]).valid, true);
});

test("invalid combinations are rejected", () => {
  assert.equal(validateCombination([
    card("seven-diamonds", "7", "diamonds"),
    card("nine-clubs", "9", "clubs"),
    card("queen-diamonds", "Q", "diamonds")
  ]).valid, false);

  assert.equal(validateCombination([
    card("king-clubs", "K", "clubs"),
    card("king-hearts", "K", "hearts"),
    card("wild-diamonds", "2", "diamonds")
  ]).valid, false);

  assert.equal(validateCombination([
    card("six-spades", "6", "spades"),
    card("seven-spades", "7", "spades"),
    card("eight-spades", "8", "spades"),
    card("ace-spades", "A", "spades")
  ]).valid, false);

});

test("aces are valid only as ace sets or Q K A runs", () => {
  assert.equal(validateCombination([
    card("ace-clubs", "A", "clubs"),
    card("ace-spades", "A", "spades"),
    card("ace-hearts", "A", "hearts")
  ]).valid, true);

  assert.equal(validateCombination([
    card("ace-clubs", "A", "clubs"),
    card("ace-spades", "A", "spades"),
    card("wild-hearts", "2", "hearts")
  ]).valid, true);

  assert.equal(validateCombination([
    card("ace-clubs", "A", "clubs"),
    card("wild-spades", "2", "spades"),
    card("wild-hearts-two", "2", "hearts")
  ]).valid, true);

  assert.equal(validateCombination([
    card("queen-spades", "Q", "spades"),
    card("king-spades", "K", "spades"),
    card("ace-spades", "A", "spades")
  ]).valid, true);

  assert.equal(validateCombination([
    card("queen-spades", "Q", "spades"),
    card("wild-hearts", "2", "hearts"),
    card("ace-spades", "A", "spades")
  ]).valid, true);

  assert.equal(validateCombination([
    card("ten-clubs", "10", "clubs"),
    card("jack-clubs", "J", "clubs"),
    card("queen-clubs", "Q", "clubs"),
    card("king-clubs", "K", "clubs"),
    card("ace-clubs", "A", "clubs")
  ]).valid, true);

  assert.equal(validateCombination([
    card("ace-spades", "A", "spades"),
    card("three-spades", "3", "spades"),
    card("four-spades", "4", "spades")
  ]).valid, false);
});

test("a run can use multiple wild cards in one missing stretch", () => {
  assert.equal(validateCombination([
    card("five-hearts", "5", "hearts"),
    card("wild-spades", "2", "spades"),
    card("wild-clubs", "2", "clubs"),
    card("eight-hearts", "8", "hearts")
  ]).valid, true);

  assert.equal(validateCombination([
    card("three-hearts", "3", "hearts"),
    card("wild-spades", "2", "spades"),
    card("wild-clubs", "2", "clubs"),
    card("wild-diamonds", "2", "diamonds"),
    card("seven-hearts", "7", "hearts")
  ]).valid, true);
});

test("laid down runs are arranged for table display", () => {
  const { state, players, round } = activeRound();
  const player = players[0];
  round.pendingDrawPlayerId = player.id;
  round.hands[player.id] = [
    card("six-clubs", "6", "clubs", player.id),
    card("four-clubs", "4", "clubs", player.id),
    card("wild-hearts", "2", "hearts", player.id),
    card("three-clubs", "3", "clubs", player.id),
    card("five-clubs", "5", "clubs", player.id),
    card("seven-clubs", "7", "clubs", player.id),
    card("eight-clubs", "8", "clubs", player.id)
  ];

  layDown(state, player.id, round.hands[player.id].map((item) => item.id));

  assert.deepEqual(
    round.combinations[player.id][0].cards.map((item) => item.id),
    ["three-clubs", "four-clubs", "five-clubs", "six-clubs", "seven-clubs", "eight-clubs", "wild-hearts"]
  );
});

test("drawing from discard takes every face-up discard card", () => {
  const { state, players, round } = activeRound();
  const player = players[0];
  const before = round.hands[player.id].length;
  round.discardPile = [
    card("discard-a", "4", "clubs"),
    card("discard-b", "Q", "hearts"),
    card("discard-c", "A", "spades")
  ];

  const picked = drawCard(state, player.id, "discard");

  assert.equal(picked.length, 3);
  assert.equal(round.discardPile.length, 0);
  assert.equal(round.hands[player.id].length, before + 3);
  assert.equal(round.pendingDrawPlayerId, player.id);
});

test("teammate can merge a valid card into an existing run", () => {
  const { state, players, round } = activeRound();
  const playerOne = players[0];
  const teammate = players[2];
  round.currentSeat = 1;
  round.pendingDrawPlayerId = playerOne.id;
  round.hands[playerOne.id] = [
    card("h9", "9", "hearts", playerOne.id),
    card("wild", "2", "spades", playerOne.id),
    card("hj", "J", "hearts", playerOne.id),
    card("trash", "4", "clubs", playerOne.id)
  ];
  layDown(state, playerOne.id, ["h9", "wild", "hj"]);
  const combo = round.combinations[playerOne.id][0];
  discardCard(state, playerOne.id, "trash");

  round.currentSeat = 3;
  round.pendingDrawPlayerId = teammate.id;
  round.hands[teammate.id] = [card("h8", "8", "hearts", teammate.id)];

  const result = mergeIntoCombination(state, teammate.id, playerOne.id, combo.id, ["h8"]);

  assert.equal(result.validation.valid, true);
  assert.equal(result.validation.type, "run");
  assert.equal(result.combo.cards.length, 4);
  assert.equal(round.hands[teammate.id].length, 0);
});

test("opponent merge is rejected", () => {
  const { state, players, round } = activeRound();
  const playerOne = players[0];
  const opponent = players[1];
  round.pendingDrawPlayerId = playerOne.id;
  round.hands[playerOne.id] = [
    card("c3", "3", "clubs", playerOne.id),
    card("c4", "4", "clubs", playerOne.id),
    card("c5", "5", "clubs", playerOne.id)
  ];
  layDown(state, playerOne.id, ["c3", "c4", "c5"]);
  const combo = round.combinations[playerOne.id][0];
  round.currentSeat = 2;
  round.pendingDrawPlayerId = opponent.id;
  round.hands[opponent.id] = [card("c6", "6", "clubs", opponent.id)];

  assert.throws(
    () => mergeIntoCombination(state, opponent.id, playerOne.id, combo.id, ["c6"]),
    /team/
  );
});

test("merged cards keep their owner for scoring", () => {
  const { state, players, round } = activeRound();
  const playerOne = players[0];
  const teammate = players[2];
  round.currentSeat = 1;
  round.pendingDrawPlayerId = playerOne.id;
  round.hands[playerOne.id] = [
    card("h9", "9", "hearts", playerOne.id),
    card("wild", "2", "spades", playerOne.id),
    card("hj", "J", "hearts", playerOne.id),
    card("trash", "4", "clubs", playerOne.id)
  ];
  layDown(state, playerOne.id, ["h9", "wild", "hj"]);
  const combo = round.combinations[playerOne.id][0];
  discardCard(state, playerOne.id, "trash");

  round.currentSeat = 3;
  round.pendingDrawPlayerId = teammate.id;
  round.hands[teammate.id] = [
    card("h8", "8", "hearts", teammate.id),
    card("c3", "3", "clubs", teammate.id),
    card("c4", "4", "clubs", teammate.id),
    card("c5", "5", "clubs", teammate.id)
  ];
  mergeIntoCombination(state, teammate.id, playerOne.id, combo.id, ["h8"]);
  const result = completeRound(state, teammate.id);
  const teamScore = result.roundScores.find((score) => score.teamId === teammate.teamId);

  assert.equal(teamScore.breakdown.completedByPlayer[teammate.id], 1);
});

test("round win does not end the full game before 102", () => {
  const { state, players, round } = activeRound();
  const finisher = players[0];
  round.pendingDrawPlayerId = finisher.id;
  round.hands[finisher.id] = [];

  completeRound(state, finisher.id);

  assert.equal(state.status, "round_over");
  assert.equal(state.winnerTeamId, null);
});

test("finishing before the draw pile is empty adds a 10 point bonus", () => {
  const { state, players, round } = activeRound();
  const finisher = players[0];
  round.drawPile = [card("bonus-card", "K", "clubs")];
  round.pendingDrawPlayerId = finisher.id;
  round.combinations[finisher.id] = [[
    card("s3", "3", "spades", finisher.id),
    card("s4", "4", "spades", finisher.id),
    card("s5", "5", "spades", finisher.id)
  ]].map((cards) => ({ id: "combo-bonus", type: "run", cards }));
  for (const player of players) {
    round.hands[player.id] = [];
  }

  const result = completeRound(state, finisher.id);
  const score = result.roundScores.find((item) => item.teamId === finisher.teamId);

  assert.equal(score.roundScore, 13);
  assert.equal(score.breakdown.deckBonus, 10);
});

test("full game ends when a team reaches 102", () => {
  const { state, players, round } = activeRound();
  const finisher = players[0];
  state.teams.find((team) => team.id === finisher.teamId).totalScore = 101;
  round.pendingDrawPlayerId = finisher.id;
  round.combinations[finisher.id] = [[
    card("s3", "3", "spades", finisher.id),
    card("s4", "4", "spades", finisher.id),
    card("s5", "5", "spades", finisher.id)
  ]].map((cards) => ({ id: "combo-score", type: "run", cards }));
  for (const player of players) {
    round.hands[player.id] = [];
  }

  completeRound(state, finisher.id);

  assert.equal(state.status, "game_over");
  assert.equal(state.winnerTeamId, finisher.teamId);
});

test("discarding the last card auto-finishes through the persisted action path", async () => {
  let state = (await createGameAction({ name: "omid" })).state;
  for (const name of ["Ali", "ek2", "ed2"]) {
    state = (await joinGameAction({ code: state.code, name })).state;
  }
  const playerId = state.players[0].id;
  state = (await startGameAction({ gameId: state.id, playerId })).state;
  state = await loadGame(state.id);
  const round = state.rounds[0];
  round.currentSeat = 1;
  round.pendingDrawPlayerId = playerId;
  round.hands[playerId] = [card("last-card", "Q", "spades", playerId)];
  await persistRound(state.id, round);
  await saveGame(state);

  const result = await discardAction({ gameId: state.id, playerId, cardId: "last-card" });

  assert.ok(result.finishResult);
  assert.equal(result.state.status, "round_over");
  assert.equal(result.state.rounds[0].winnerPlayerId, playerId);
});

test("discarding with an empty draw pile ends the round without remaining-card penalties", async () => {
  let state = (await createGameAction({ name: "omid" })).state;
  for (const name of ["Ali", "ek2", "ed2"]) {
    state = (await joinGameAction({ code: state.code, name })).state;
  }
  const playerId = state.players[2].id;
  state = (await startGameAction({ gameId: state.id, playerId: state.players[0].id })).state;
  state = await loadGame(state.id);
  const round = state.rounds[0];
  round.currentSeat = 3;
  round.drawPile = [];
  round.pendingDrawPlayerId = playerId;
  round.discardPile = [];
  round.hands[playerId] = [card("discard-me", "A", "spades", playerId), card("leftover", "K", "clubs", playerId)];
  round.combinations[playerId] = [{
    id: "combo-completed",
    type: "run",
    cards: [
      card("d3", "3", "diamonds", playerId),
      card("d4", "4", "diamonds", playerId),
      card("d5", "5", "diamonds", playerId)
    ]
  }];
  await persistRound(state.id, round);
  await saveGame(state);

  const result = await discardAction({ gameId: state.id, playerId, cardId: "discard-me" });
  const score = result.finishResult.roundScores.find((item) => item.teamId === state.players[2].teamId);

  assert.equal(result.finishResult.exhaustedDeck, true);
  assert.equal(result.state.status, "round_over");
  assert.equal(result.state.rounds[0].winnerPlayerId, null);
  assert.equal(score.remaining, 0);
  assert.equal(score.breakdown.actualRemainingByPlayer[playerId], 1);
  assert.equal(score.roundScore, 3);
});

test("can partition a whole hand into valid groups", () => {
  assert.equal(canPartitionHand([
    card("d7", "7", "diamonds"),
    card("wild", "2", "spades"),
    card("d9", "9", "diamonds"),
    card("three1", "3", "clubs"),
    card("three2", "3", "hearts"),
    card("three3", "3", "diamonds")
  ]), true);
});

function activeRound() {
  const state = createInitialState({ gameId: `game-${Math.random()}`, code: "TEST", creatorName: "A" });
  const players = ["A", "B", "C", "D"].map((name) => addPlayer(state, { name }));
  const round = startRound(state);
  round.currentSeat = 1;
  return { state, players, round };
}

function card(id, rank, suit, ownerPlayerId) {
  return {
    id,
    rank,
    suit,
    wild: rank === "2",
    ownerPlayerId
  };
}
