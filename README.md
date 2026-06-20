# Pinki / پینکی

Pinki is a real-time multiplayer card game for four seats and two teams. It includes private rooms, live matchmaking, server-controlled AI players, persistent SQLite games, responsive table layouts, reconnect support, animations, and sound.

## Features

- Four-seat, two-team Pinki gameplay
- Six-digit numeric private room codes
- Create and join private rooms
- Live Socket.IO matchmaking
- Solo mode with three AI players
- 1 vs 1 mode where each human has an AI teammate
- Server-side move and combination validation
- Fair AI that sees only its hand and public table information
- Visible discard pile and laid combinations
- Teammate merging into team combinations
- Drag-and-drop hand ordering
- Automatic round scoring and game-over handling
- SQLite persistence for games, players, rounds, cards, moves, and scores
- Browser session restoration and reconnect support
- Responsive desktop, tablet, and mobile table layouts
- Card, shuffle, discard, meld, and finish sounds

## Game Modes

### Solo vs AI

- Seat 1: Human
- Seat 2: AI opponent
- Seat 3: AI teammate
- Seat 4: AI opponent

### Play 1 vs 1

- Seat 1: Human A
- Seat 2: Human B
- Seat 3: AI teammate for Human A
- Seat 4: AI teammate for Human B

### Find a Player

Two searching humans are paired in real time. Each player receives an AI teammate, and the first round starts automatically.

### Private Room

Create a four-player room and share its six-digit numeric code, or join an existing room using its code.

## Rules

- The game uses a standard 52-card deck.
- Every `2` is wild.
- Each player receives 9 cards.
- Seats 1 and 3 are Team A.
- Seats 2 and 4 are Team B.
- Teammates sit opposite each other.
- A turn consists of drawing, optionally laying or merging cards, and discarding one card.
- Picking up the discard pile takes every visible face-up discard.
- A player may merge valid cards into their own or their teammate's visible combinations.

### Valid Sets

Sets contain at least three cards of the same allowed rank. Wild cards may replace missing cards.

Examples:

- `3-3-3`
- `3-3-2`
- `3-2-2`
- `A-A-A`
- `A-A-2`
- `A-2-2`

### Valid Runs

Runs contain at least three consecutive cards of the same suit. Wild cards may fill missing ranks.

Examples:

- `4♥-5♥-6♥`
- `7♦-2♠-9♦`
- `Q♣-K♣-A♣`

Ace is high in runs. For example, `Q-K-A` is valid, while `A-3-4` is not.

### AI Wild Strategy

Wild-card sets are legal, but the AI preserves wild `2`s during the early and middle game when a run is likely to be more valuable. It may use wild sets late in the round or when doing so finishes its complete hand. It will not append a wild to a combination that is already naturally complete.

## Scoring

- Ace: 2 points
- Wild `2`: 2 points
- Every other card: 1 point
- Finishing while cards remain in the draw pile awards a 10-point bonus.
- Team scores persist across rounds.
- The first team to reach 102 points wins the game.

## Technology

### Frontend

- React
- Tailwind CSS
- Framer Motion
- Socket.IO Client
- Lucide React
- Web Audio API
- Vite

### Backend

- Node.js
- Express
- Socket.IO
- SQLite

## Project Structure

```text
Pinky/
|-- client/
|   |-- scripts/
|   |-- src/
|   |   |-- App.jsx
|   |   |-- api.js
|   |   |-- cards.js
|   |   |-- socket.js
|   |   |-- sounds.js
|   |   `-- styles.css
|   `-- package.json
|-- server/
|   |-- src/
|   |   |-- actions.js
|   |   |-- aiPlayer.js
|   |   |-- db.js
|   |   |-- gameLogic.js
|   |   |-- index.js
|   |   |-- schema.js
|   |   `-- store.js
|   |-- test/
|   `-- package.json
|-- package.json
`-- README.md
```

## Installation

Requirements:

- Node.js 20 or newer
- npm

Install all packages:

```bash
npm run install:all
```

Initialize SQLite:

```bash
npm run db:init
```

Start the frontend and backend:

```bash
npm run dev
```

Open:

- Frontend: `http://localhost:5173`
- Backend: `http://localhost:4000`

The development frontend binds to `0.0.0.0`, so other devices on the same local network can connect using the host computer's LAN IP.

## Environment Variables

### Backend

```env
PORT=4000
PINKI_DB_PATH=data/pinki.sqlite
AI_DELAY_MS=800
```

### Frontend

```env
VITE_API_URL=http://localhost:4000
```

When `VITE_API_URL` is not set, the client uses the current browser hostname with backend port `4000`.

## Testing

Run backend tests:

```bash
npm test --prefix server
```

The test suite covers:

- Combination validation
- Wild and Ace rules
- Drawing and discard behavior
- Team merging
- Scoring and game-over rules
- AI privacy and valid actions
- AI wild-card strategy
- Solo and 1 vs 1 seat assignment
- Matchmaking game creation
- Six-digit room codes

Run the frontend production build:

```bash
npm run build --prefix client
```

Generate desktop, tablet, and phone QA screenshots while the app is running:

```bash
npm run qa:screenshots --prefix client
```

## API

### Rooms

- `POST /api/games/create`
- `POST /api/games/create-1v1`
- `POST /api/games/create-ai`
- `POST /api/games/join`
- `GET /api/games/:id`

### Gameplay

- `POST /api/games/:id/start`
- `POST /api/games/:id/draw`
- `POST /api/games/:id/discard`
- `POST /api/games/:id/laydown`
- `POST /api/games/:id/merge`
- `POST /api/games/:id/reorder`
- `POST /api/games/:id/finish`

## Socket.IO Events

### Matchmaking

- `matchmaking:join`
- `matchmaking:cancel`
- `matchmaking:status`
- `matchmaking:matched`

### Gameplay

- `game:created`
- `game:joined`
- `game:started`
- `game:update`
- `turn:changed`
- `card:drawn`
- `card:discarded`
- `combination:laid`
- `combination:merged`
- `round:ended`
- `score:updated`
- `game:ended`

## Database Tables

- `users`
- `games`
- `players`
- `teams`
- `rounds`
- `cards`
- `moves`
- `scores`

## License

No license has been added yet.
