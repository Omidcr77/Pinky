import { nanoid } from "nanoid";

export const SUITS = ["spades", "hearts", "diamonds", "clubs"];
export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const RUN_ORDER = ["3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const RANK_VALUE = new Map(RUN_ORDER.map((rank, index) => [rank, index + 1]));

export function createInitialState({ gameId, code, creatorName }) {
  const teamA = `team_${nanoid(8)}`;
  const teamB = `team_${nanoid(8)}`;
  return {
    id: gameId,
    code,
    status: "waiting",
    winnerTeamId: null,
    teams: [
      { id: teamA, name: "Team A", color: "rose", totalScore: 0 },
      { id: teamB, name: "Team B", color: "sky", totalScore: 0 }
    ],
    players: [],
    rounds: [],
    activities: [],
    currentRoundId: null,
    roundNumber: 0,
    createdBy: creatorName,
    updatedAt: new Date().toISOString()
  };
}

export function publicState(state, viewerPlayerId = null) {
  const round = currentRound(state);
  const viewer = state.players.find((player) => player.id === viewerPlayerId);
  const { rounds: _rounds, ...safeState } = state;
  if (!safeState.activities) safeState.activities = [];
  return {
    ...safeState,
    rounds: state.rounds.map((item) => ({
      id: item.id,
      number: item.number,
      status: item.status,
      startedAt: item.startedAt,
      endedAt: item.endedAt,
      winnerPlayerId: item.winnerPlayerId,
      scores: item.scores
    })),
    round: round
      ? {
          id: round.id,
          number: round.number,
          status: round.status,
          currentSeat: round.currentSeat,
          pendingDrawPlayerId: round.pendingDrawPlayerId,
          combinations: round.combinations,
          startedAt: round.startedAt,
          endedAt: round.endedAt,
          winnerPlayerId: round.winnerPlayerId,
          scores: round.scores,
          drawPileCount: round.drawPile.length,
          discardPile: round.discardPile,
          discardTop: topDiscard(round),
          hands: Object.fromEntries(
            Object.entries(round.hands).map(([playerId, cards]) => [
              playerId,
              playerId === viewerPlayerId ? cards : cards.map(() => ({ hidden: true }))
            ])
          )
        }
      : null,
    viewer
  };
}

export function addActivity(state, activity) {
  if (!state.activities) state.activities = [];
  const fullActivity = {
    id: `activity_${nanoid(10)}`,
    at: new Date().toISOString(),
    ...activity
  };
  state.activities = [fullActivity, ...state.activities].slice(0, 40);
  touch(state);
  return fullActivity;
}

export function addPlayer(state, { name, playerId = `player_${nanoid(10)}`, type = "human", seat: requestedSeat }) {
  if (state.status !== "waiting") throw new Error("Game has already started.");
  if (state.players.length >= 4) throw new Error("This room already has 4 players.");
  const openSeats = [1, 2, 3, 4].filter((seat) => !state.players.some((player) => player.seat === seat));
  const seat = requestedSeat || openSeats[0];
  if (!openSeats.includes(seat)) throw new Error(`Seat ${seat} is not available.`);
  const team = seat % 2 === 1 ? state.teams[0] : state.teams[1];
  const player = {
    id: playerId,
    userId: `user_${nanoid(10)}`,
    name: name?.trim() || `Player ${seat}`,
    seat,
    teamId: team.id,
    type,
    connected: true
  };
  state.players.push(player);
  state.players.sort((first, second) => first.seat - second.seat);
  state.updatedAt = new Date().toISOString();
  return player;
}

export function reconnectPlayer(state, playerId) {
  const player = state.players.find((item) => item.id === playerId);
  if (player) player.connected = true;
  return player;
}

export function disconnectPlayer(state, playerId) {
  const player = state.players.find((item) => item.id === playerId);
  if (player) player.connected = false;
}

export function startRound(state) {
  if (state.players.length !== 4) throw new Error("Pinki needs exactly 4 players.");
  if (state.status === "game_over") throw new Error("This game is already finished.");

  const deck = shuffle(createDeck());
  const hands = Object.fromEntries(state.players.map((player) => [player.id, []]));
  for (let cardIndex = 0; cardIndex < 9; cardIndex += 1) {
    for (const player of state.players) hands[player.id].push(assignOwner(deck.pop(), player.id));
  }

  const discardPile = [deck.pop()];
  const round = {
    id: `round_${nanoid(10)}`,
    number: state.roundNumber + 1,
    status: "active",
    hands,
    combinations: Object.fromEntries(state.players.map((player) => [player.id, []])),
    drawPile: deck,
    discardPile,
    currentSeat: 1,
    pendingDrawPlayerId: null,
    startedAt: new Date().toISOString(),
    endedAt: null,
    winnerPlayerId: null,
    scores: []
  };

  state.status = "active";
  state.roundNumber = round.number;
  state.currentRoundId = round.id;
  state.rounds.push(round);
  state.updatedAt = new Date().toISOString();
  return round;
}

export function drawCard(state, playerId, source) {
  const round = requireActiveTurn(state, playerId);
  if (round.pendingDrawPlayerId) throw new Error("You already drew this turn.");
  if (source === "discard") {
    if (!round.discardPile.length) throw new Error("Discard pile is empty.");
    const pickedCards = round.discardPile.splice(0).map((card) => assignOwner(card, playerId));
    round.hands[playerId].push(...pickedCards);
    round.pendingDrawPlayerId = playerId;
    touch(state);
    return pickedCards;
  }
  if (!round.drawPile.length) throw new Error("Draw pile is empty.");
  const card = round.drawPile.pop();
  if (!card) throw new Error("Draw pile is empty.");
  assignOwner(card, playerId);
  round.hands[playerId].push(card);
  round.pendingDrawPlayerId = playerId;
  touch(state);
  return [card];
}

export function layDown(state, playerId, cardIds) {
  const round = requireActiveTurn(state, playerId);
  if (round.pendingDrawPlayerId !== playerId) throw new Error("Draw before laying cards.");
  const selected = takeCards(round.hands[playerId], cardIds);
  const validation = validateCombination(selected);
  if (!validation.valid) {
    round.hands[playerId].push(...selected);
    throw new Error(validation.reason);
  }
  round.combinations[playerId].push({ id: `combo_${nanoid(8)}`, type: validation.type, cards: arrangeCombination(selected, validation.type) });
  touch(state);
  return validation;
}

export function mergeIntoCombination(state, playerId, targetPlayerId, comboId, cardIds) {
  const round = requireActiveTurn(state, playerId);
  if (round.pendingDrawPlayerId !== playerId) throw new Error("Draw before merging cards.");
  const player = state.players.find((item) => item.id === playerId);
  const targetPlayer = state.players.find((item) => item.id === targetPlayerId);
  if (!targetPlayer) throw new Error("Target player was not found.");
  if (targetPlayer.teamId !== player.teamId) throw new Error("You can only merge cards into your team's combinations.");
  const combo = round.combinations[targetPlayerId]?.find((item) => item.id === comboId);
  if (!combo) throw new Error("Combination was not found.");
  if (!cardIds?.length) throw new Error("Select at least one card to merge.");

  const selected = takeCards(round.hands[playerId], cardIds);
  const mergedCards = [...combo.cards, ...selected];
  const validation = validateCombination(mergedCards);
  if (!validation.valid) {
    round.hands[playerId].push(...selected);
    throw new Error("Those cards cannot be merged into that combination.");
  }
  combo.cards = arrangeCombination(mergedCards, validation.type);
  combo.type = validation.type;
  touch(state);
  return { combo, addedCards: selected, validation, targetPlayer };
}

export function discardCard(state, playerId, cardId) {
  const round = requireActiveTurn(state, playerId);
  if (round.pendingDrawPlayerId !== playerId) throw new Error("Draw before discarding.");
  const [card] = takeCards(round.hands[playerId], [cardId]);
  round.discardPile.push(card);
  round.pendingDrawPlayerId = null;
  if (round.hands[playerId].length > 0) {
    round.currentSeat = (round.currentSeat % 4) + 1;
  }
  touch(state);
  return card;
}

export function reorderHand(state, playerId, orderedCardIds) {
  const round = currentRound(state);
  if (!round || round.status !== "active") throw new Error("No active round.");
  const hand = round.hands[playerId];
  if (!hand) throw new Error("Unknown player.");
  if (!Array.isArray(orderedCardIds)) throw new Error("Card order must be an array.");
  if (orderedCardIds.length !== hand.length) throw new Error("Card order does not match your hand.");

  const handById = new Map(hand.map((card) => [card.id, card]));
  const uniqueIds = new Set(orderedCardIds);
  if (uniqueIds.size !== orderedCardIds.length) throw new Error("Card order contains duplicates.");
  if (orderedCardIds.some((cardId) => !handById.has(cardId))) throw new Error("Card order contains cards outside your hand.");

  round.hands[playerId] = orderedCardIds.map((cardId) => handById.get(cardId));
  touch(state);
  return round.hands[playerId];
}

export function canFinish(state, playerId) {
  const round = currentRound(state);
  if (!round) return false;
  return canPartitionHand(round.hands[playerId] || []);
}

export function finishRound(state, playerId, comboFilter) {
  const round = requireActiveTurn(state, playerId);
  const completed = partitionHand(round.hands[playerId], comboFilter);
  if (!completed) throw new Error("Your remaining hand is not fully valid yet.");
  round.combinations[playerId].push(...completed.map((cards) => ({
    id: `combo_${nanoid(8)}`,
    type: validateCombination(cards).type,
    cards: arrangeCombination(cards, validateCombination(cards).type)
  })));
  round.hands[playerId] = [];
  return completeRound(state, playerId, completed);
}

export function completeRound(state, playerId, completed = []) {
  const round = currentRound(state);
  if (!round || round.status !== "active") throw new Error("No active round.");
  round.status = "ended";
  round.endedAt = new Date().toISOString();
  round.winnerPlayerId = playerId;

  const roundScores = scoreRound(state, round, playerId);
  round.scores = roundScores;
  for (const score of roundScores) {
    const team = state.teams.find((item) => item.id === score.teamId);
    team.totalScore = score.totalScore;
  }
  const winningTeam = state.teams.find((team) => team.totalScore >= 102);
  state.status = winningTeam ? "game_over" : "round_over";
  state.winnerTeamId = winningTeam?.id || null;
  touch(state);
  return { completed, roundScores, winningTeam };
}

export function completeExhaustedRound(state) {
  const round = currentRound(state);
  if (!round || round.status !== "active") throw new Error("No active round.");
  round.status = "ended";
  round.endedAt = new Date().toISOString();
  round.winnerPlayerId = null;

  const roundScores = scoreRound(state, round, null, { ignoreRemaining: true });
  round.scores = roundScores;
  for (const score of roundScores) {
    const team = state.teams.find((item) => item.id === score.teamId);
    team.totalScore = score.totalScore;
  }
  const winningTeam = state.teams.find((team) => team.totalScore >= 102);
  state.status = winningTeam ? "game_over" : "round_over";
  state.winnerTeamId = winningTeam?.id || null;
  touch(state);
  return { completed: [], roundScores, winningTeam, exhaustedDeck: true };
}

export function validateCombination(cards) {
  if (!cards || cards.length < 3) return { valid: false, reason: "A combination needs at least 3 cards." };
  if (isValidSet(cards)) return { valid: true, type: "set" };
  if (isValidRun(cards)) return { valid: true, type: "run" };
  return { valid: false, reason: "Cards must form a valid set or run." };
}

export function canPartitionHand(cards) {
  return Boolean(partitionHand(cards));
}

export function partitionHand(cards, comboFilter = () => true) {
  if (!cards.length) return [];
  const sorted = [...cards].sort((a, b) => cardSortValue(a) - cardSortValue(b));
  const memo = new Map();

  function search(remaining) {
    const key = remaining.map((card) => card.id).sort().join("|");
    if (memo.has(key)) return memo.get(key);
    if (!remaining.length) return [];
    for (const combo of possibleCombos(remaining).filter(comboFilter)) {
      const ids = new Set(combo.map((card) => card.id));
      const next = remaining.filter((card) => !ids.has(card.id));
      const rest = search(next);
      if (rest) {
        const result = [combo, ...rest];
        memo.set(key, result);
        return result;
      }
    }
    memo.set(key, null);
    return null;
  }

  return search(sorted);
}

export function possibleCombos(cards) {
  const combos = [];
  const n = cards.length;
  for (let mask = 0; mask < 1 << n; mask += 1) {
    const combo = cards.filter((_, index) => mask & (1 << index));
    if (combo.length >= 3 && validateCombination(combo).valid) combos.push(combo);
  }
  return combos.sort((a, b) => a.length - b.length);
}

function isValidSet(cards) {
  const natural = cards.filter((card) => !isWild(card));
  if (!natural.length) return false;
  if (!["A", "3"].includes(natural[0].rank)) return false;
  if (natural[0].rank === "A") return cards.length === 3 && natural.every((card) => card.rank === "A");
  return natural.every((card) => card.rank === natural[0].rank);
}

function isValidRun(cards) {
  const natural = cards.filter((card) => !isWild(card));
  const wildCount = cards.length - natural.length;
  if (!natural.length) return false;
  if (natural.some((card) => card.rank === "A")) return isValidHighAceRun(natural, wildCount);
  if (natural.length < 2) return true;
  if (!natural.every((card) => card.suit === natural[0].suit)) return false;
  const values = natural.map((card) => RANK_VALUE.get(card.rank)).sort((a, b) => a - b);
  if (values.some((value) => !value)) return false;
  if (new Set(values).size !== values.length) return false;
  let gaps = 0;
  for (let index = 1; index < values.length; index += 1) {
    gaps += values[index] - values[index - 1] - 1;
  }
  return gaps <= wildCount;
}

function isValidHighAceRun(natural, wildCount) {
  if (wildCount > 1 || natural.length < 2) return false;
  if (!natural.every((card) => card.suit === natural[0].suit)) return false;
  const values = natural.map((card) => RANK_VALUE.get(card.rank)).sort((a, b) => a - b);
  if (values.some((value) => !value)) return false;
  if (new Set(values).size !== values.length) return false;
  let gaps = 0;
  for (let index = 1; index < values.length; index += 1) {
    gaps += values[index] - values[index - 1] - 1;
  }
  return gaps <= wildCount;
}

function arrangeCombination(cards, type) {
  if (type === "set") return arrangeSet(cards);
  if (type === "run") return arrangeRun(cards);
  return cards;
}

function arrangeSet(cards) {
  return [...cards].sort((a, b) => {
    const wildDelta = Number(isWild(a)) - Number(isWild(b));
    if (wildDelta) return wildDelta;
    return cardSortValue(a) - cardSortValue(b);
  });
}

function arrangeRun(cards) {
  const natural = cards
    .filter((card) => !isWild(card))
    .sort((a, b) => RANK_VALUE.get(a.rank) - RANK_VALUE.get(b.rank));
  const wilds = cards.filter((card) => isWild(card));
  if (!natural.length) return [...cards];

  const arranged = [natural[0]];
  let wildIndex = 0;
  let filledGap = false;
  for (let index = 1; index < natural.length; index += 1) {
    const previous = RANK_VALUE.get(natural[index - 1].rank);
    const current = RANK_VALUE.get(natural[index].rank);
    for (let missing = previous + 1; missing < current && wildIndex < wilds.length; missing += 1) {
      arranged.push(wilds[wildIndex]);
      wildIndex += 1;
      filledGap = true;
    }
    arranged.push(natural[index]);
  }

  const remainingWilds = wilds.slice(wildIndex);
  if (!filledGap && remainingWilds.length) {
    return [...natural, ...remainingWilds];
  }
  return [...arranged, ...remainingWilds];
}

function scoreRound(state, round, finisherId, options = {}) {
  const finisher = state.players.find((player) => player.id === finisherId);
  const teams = state.teams.map((team) => {
    const teamPlayers = state.players.filter((player) => player.teamId === team.id);
    const completedByPlayer = Object.fromEntries(teamPlayers.map((player) => [player.id, completedPoints(round, player.id)]));
    const actualRemainingByPlayer = Object.fromEntries(teamPlayers.map((player) => [player.id, handPoints(round.hands[player.id])]));
    const remainingByPlayer = options.ignoreRemaining
      ? Object.fromEntries(teamPlayers.map((player) => [player.id, 0]))
      : actualRemainingByPlayer;
    const completed = Object.values(completedByPlayer).reduce((sum, value) => sum + value, 0);
    const remaining = Object.values(remainingByPlayer).reduce((sum, value) => sum + value, 0);
    const isFinishingTeam = Boolean(finisher && team.id === finisher.teamId);
    const teammate = finisher ? teamPlayers.find((player) => player.id !== finisherId) : null;
    const finisherCompleted = finisher ? completedPoints(round, finisherId) : 0;
    const teammateRemaining = teammate && !options.ignoreRemaining ? handPoints(round.hands[teammate.id]) : 0;
    const deckBonus = isFinishingTeam && round.drawPile.length > 0 ? 10 : 0;
    const roundScore = options.ignoreRemaining
      ? completed
      : isFinishingTeam
      ? finisherCompleted - teammateRemaining + deckBonus
      : completed - remaining;
    return {
      id: `score_${nanoid(8)}`,
      teamId: team.id,
      roundScore,
      totalScore: team.totalScore + roundScore,
      completed,
      remaining,
      breakdown: {
        isFinishingTeam,
        exhaustedDeck: Boolean(options.ignoreRemaining),
        finisherCompleted: isFinishingTeam ? finisherCompleted : 0,
        teammateRemaining: isFinishingTeam ? teammateRemaining : 0,
        deckBonus,
        completedByPlayer,
        remainingByPlayer,
        actualRemainingByPlayer
      }
    };
  });
  return teams;
}

function completedPoints(round, playerId) {
  return Object.entries(round.combinations)
    .flatMap(([comboOwnerId, combos]) => combos.flatMap((combo) => combo.cards.map((card) => ({ card, comboOwnerId }))))
    .filter(({ card, comboOwnerId }) => cardOwner(card, comboOwnerId) === playerId)
    .map(({ card }) => card)
    .reduce((sum, card) => sum + cardPoints(card), 0);
}

function handPoints(cards = []) {
  return cards.reduce((sum, card) => sum + cardPoints(card), 0);
}

export function cardPoints(card) {
  return card.rank === "A" || card.rank === "2" ? 2 : 1;
}

function assignOwner(card, playerId) {
  card.ownerPlayerId = playerId;
  return card;
}

function cardOwner(card, fallbackPlayerId) {
  return card.ownerPlayerId || fallbackPlayerId;
}

function requireActiveTurn(state, playerId) {
  const round = currentRound(state);
  if (!round || round.status !== "active") throw new Error("No active round.");
  const player = state.players.find((item) => item.id === playerId);
  if (!player) throw new Error("Unknown player.");
  if (player.seat !== round.currentSeat) throw new Error("It is not your turn.");
  return round;
}

export function currentRound(state) {
  return state.rounds.find((round) => round.id === state.currentRoundId);
}

function topDiscard(round) {
  return round.discardPile[round.discardPile.length - 1] || null;
}

function takeCards(hand, cardIds) {
  const selected = [];
  for (const cardId of cardIds) {
    const index = hand.findIndex((card) => card.id === cardId);
    if (index === -1) throw new Error("Card is not in your hand.");
    selected.push(hand.splice(index, 1)[0]);
  }
  return selected;
}

function createDeck() {
  return SUITS.flatMap((suit) => RANKS.map((rank) => ({
    id: `card_${suit}_${rank}_${nanoid(6)}`,
    suit,
    rank,
    wild: rank === "2"
  })));
}

function shuffle(cards) {
  const copy = [...cards];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[target]] = [copy[target], copy[index]];
  }
  return copy;
}

function isWild(card) {
  return card.rank === "2" || card.wild;
}

function cardSortValue(card) {
  return SUITS.indexOf(card.suit) * 20 + RANKS.indexOf(card.rank);
}

function touch(state) {
  state.updatedAt = new Date().toISOString();
}
