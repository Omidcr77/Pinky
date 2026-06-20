import { nanoid } from "nanoid";
import { getDb } from "./db.js";
import { createInitialState } from "./gameLogic.js";

export async function createGame(name) {
  const db = await getDb();
  const gameId = `game_${nanoid(10)}`;
  const code = await createUniqueRoomCode(db);
  const state = createInitialState({ gameId, code, creatorName: name });
  await db.run(
    "INSERT INTO games (id, code, status, state_json) VALUES (?, ?, ?, ?)",
    gameId,
    code,
    state.status,
    JSON.stringify(state)
  );
  for (const team of state.teams) {
    await db.run("INSERT INTO teams (id, game_id, name, total_score) VALUES (?, ?, ?, 0)", team.id, gameId, team.name);
  }
  return state;
}

async function createUniqueRoomCode(db) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const existing = await db.get("SELECT id FROM games WHERE code = ?", code);
    if (!existing) return code;
  }
  throw new Error("Could not create a unique room code. Please try again.");
}

export async function loadGame(idOrCode) {
  const db = await getDb();
  const row = await db.get("SELECT * FROM games WHERE id = ? OR code = ?", idOrCode, idOrCode.toUpperCase?.() || idOrCode);
  if (!row) return null;
  const state = JSON.parse(row.state_json);
  for (const player of state.players || []) {
    player.type ||= "human";
  }
  return state;
}

export async function saveGame(state) {
  const db = await getDb();
  await db.run(
    "UPDATE games SET status = ?, state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    state.status,
    JSON.stringify(state),
    state.id
  );
  for (const team of state.teams) {
    await db.run("UPDATE teams SET total_score = ? WHERE id = ?", team.totalScore, team.id);
  }
}

export async function persistPlayer(gameId, player) {
  const db = await getDb();
  await db.run("INSERT OR IGNORE INTO users (id, name) VALUES (?, ?)", player.userId, player.name);
  await db.run(
    `INSERT OR REPLACE INTO players (id, user_id, game_id, team_id, seat, name, type, connected)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    player.id,
    player.userId,
    gameId,
    player.teamId,
    player.seat,
    player.name,
    player.type || "human",
    player.connected ? 1 : 0
  );
}

export async function persistRound(gameId, round) {
  const db = await getDb();
  await db.run(
    `INSERT OR REPLACE INTO rounds (id, game_id, round_number, status, started_at, ended_at, winner_player_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    round.id,
    gameId,
    round.number,
    round.status,
    round.startedAt,
    round.endedAt,
    round.winnerPlayerId
  );
  await db.run("DELETE FROM cards WHERE round_id = ?", round.id);
  const locations = [
    ...Object.entries(round.hands).flatMap(([playerId, cards]) =>
      cards.map((card, index) => ({ card, playerId, location: "hand", index }))
    ),
    ...round.drawPile.map((card, index) => ({ card, playerId: null, location: "draw", index })),
    ...round.discardPile.map((card, index) => ({ card, playerId: null, location: "discard", index })),
    ...Object.entries(round.combinations).flatMap(([playerId, combos]) =>
      combos.flatMap((combo, comboIndex) =>
        combo.cards.map((card, cardIndex) => ({ card, playerId, location: `combo:${combo.id}`, index: comboIndex * 20 + cardIndex }))
      )
    )
  ];
  for (const item of locations) {
    await db.run(
      `INSERT INTO cards (id, game_id, round_id, owner_player_id, location, suit, rank, sort_index, substitute_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      item.card.id,
      gameId,
      round.id,
      item.card.ownerPlayerId || item.playerId,
      item.location,
      item.card.suit,
      item.card.rank,
      item.index,
      item.card.substitute ? JSON.stringify(item.card.substitute) : null
    );
  }
}

export async function persistMove(gameId, roundId, playerId, type, payload) {
  const db = await getDb();
  await db.run(
    "INSERT INTO moves (id, game_id, round_id, player_id, type, payload_json) VALUES (?, ?, ?, ?, ?, ?)",
    `move_${nanoid(10)}`,
    gameId,
    roundId,
    playerId,
    type,
    JSON.stringify(payload)
  );
}

export async function persistScores(gameId, roundId, scores) {
  const db = await getDb();
  for (const score of scores) {
    await db.run(
      "INSERT INTO scores (id, game_id, round_id, team_id, round_score, total_score) VALUES (?, ?, ?, ?, ?, ?)",
      score.id,
      gameId,
      roundId,
      score.teamId,
      score.roundScore,
      score.totalScore
    );
  }
}
