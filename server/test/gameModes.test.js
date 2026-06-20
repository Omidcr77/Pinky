import assert from "node:assert/strict";
import test from "node:test";
import {
  createGameAction,
  createMatchedGameAction,
  createOneVsOneGameAction,
  joinGameAction
} from "../src/actions.js";
import { getDb } from "../src/db.js";

test("new rooms use unique six-digit numeric codes", async () => {
  const first = await createGameAction({ name: "First" });
  const second = await createGameAction({ name: "Second" });

  assert.match(first.state.code, /^\d{6}$/);
  assert.match(second.state.code, /^\d{6}$/);
  assert.notEqual(first.state.code, second.state.code);
});

test("private 1 vs 1 room gives each human an opposite AI teammate", async () => {
  const created = await createOneVsOneGameAction({ name: "Host" });

  assert.equal(created.state.mode, "one_vs_one_ai");
  assert.deepEqual(
    created.state.players.map((player) => [player.seat, player.type]),
    [[1, "human"], [3, "ai"]]
  );

  const joined = await joinGameAction({ code: created.state.code, name: "Opponent" });
  assert.deepEqual(
    joined.state.players.map((player) => [player.seat, player.type]),
    [[1, "human"], [2, "human"], [3, "ai"], [4, "ai"]]
  );
  assert.equal(joined.state.players[0].teamId, joined.state.players[2].teamId);
  assert.equal(joined.state.players[1].teamId, joined.state.players[3].teamId);

  const db = await getDb();
  const persisted = await db.all(
    "SELECT seat, type FROM players WHERE game_id = ? ORDER BY seat",
    joined.state.id
  );
  assert.deepEqual(
    persisted.map((player) => [player.seat, player.type]),
    [[1, "human"], [2, "human"], [3, "ai"], [4, "ai"]]
  );
});

test("matchmaking creates a ready four-seat game for two humans", async () => {
  const result = await createMatchedGameAction({
    firstName: "Searching One",
    secondName: "Searching Two"
  });

  assert.equal(result.state.mode, "matchmaking");
  assert.deepEqual(
    result.state.players.map((player) => [player.seat, player.type]),
    [[1, "human"], [2, "human"], [3, "ai"], [4, "ai"]]
  );
  assert.deepEqual(result.players.map((player) => player.seat), [1, 2]);
  assert.equal(result.state.players[0].teamId, result.state.players[2].teamId);
  assert.equal(result.state.players[1].teamId, result.state.players[3].teamId);
});

test("joining rejects room codes that are not exactly six digits", async () => {
  await assert.rejects(
    () => joinGameAction({ code: "ABC123", name: "Player" }),
    /exactly 6 digits/
  );
  await assert.rejects(
    () => joinGameAction({ code: "12345", name: "Player" }),
    /exactly 6 digits/
  );
});
