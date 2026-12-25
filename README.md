# Scout Online

Play the card game **Scout** in the browser with friends, on phones or computers. Empty
seats can be filled with bots.

- 2–5 players. Full game or free play (one round).
- 2 players use the official 2-player rules: 3 scout chips, 2 rounds.
- 3–5 players use the standard rules: Scout & Show, one round per player.
- Create a game and share the 4-letter code or invite link. Friends join from any browser,
  with no account.
- Bots (easy / normal / hard) take any empty seats. They're the same bots as the phone app.
- **Nobody can peek.** The server deals and checks every move. Each browser only ever
  receives its own hand plus public information.
- Suggestions (the host can turn them off), a "Played" log of this round, chat, and
  scouting by tapping a table card.
- If someone drops out, the host can let a bot play their seat. They rejoin from the same
  browser and get their seat back.

## Run it on your PC

Needs Node.js 18+.

```bash
npm install
npm start          # http://localhost:3000
```

Players on the same Wi-Fi can join at `http://<your-PC's-IP>:3000`. To let friends
elsewhere join without setting up hosting, run a free Cloudflare tunnel in a second window:

```bash
cloudflared tunnel --url http://localhost:3000
```

It prints a public `https://….trycloudflare.com` link to share. The link changes each time.

## Put it online for free (Render)

1. Put this folder in a GitHub repository.
2. On render.com, choose **New → Blueprint**, pick the repo, and accept `render.yaml`. Or
   choose **New → Web Service** with build command `npm install` and start command
   `npm start`.
3. Share the `https://scout-online-xxxx.onrender.com` address.

Render's free plan sleeps after about 15 idle minutes, so the first visit after a break
takes up to a minute to wake it. Games live in the server's memory, so a restart or
redeploy ends games in progress. A `Dockerfile` is included for Fly.io, Railway or any
Docker host.

## Files

- `server.js`: game server (rooms, dealing, rules, bots, WebSocket at `/ws`)
- `public/index.html`, `public/client.js`: the website
- `public/scout_core.js`, `public/scout_multi.js`: rules engine and bots, shared with the app
- `policy_best.json`: the 2-player bot's self-play-trained playout policy
- `test/sim.js`: simulated players finish games at every table size, and the test checks
  no player ever receives another player's cards
- `test/reconnect.js`: dropout, bot takeover, rejoin

`npm test` runs both tests.
