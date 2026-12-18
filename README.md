# Imposter — GitHub Pages + Supabase online multiplayer

This package contains a static browser game plus a Supabase SQL schema. GitHub Pages serves the website; Supabase provides anonymous sign-in, room storage and secure game-action RPCs. There is no Express server, Node.js server, build step or service-role key in the browser.

## Files

- `index.html` — online multiplayer client
- `config.js` — your Supabase project URL and anon/public key
- `supabase/schema.sql` — database tables, permissions and game RPC functions
- `offline.html` — the previous single-device pass-and-play version

## Part 1 — Create a Supabase project

1. Create a project at https://supabase.com/dashboard.
2. Wait for the database to finish provisioning.
3. Open **Project Settings → API** (or **Connect**, depending on the dashboard layout).
4. Copy the **Project URL** and the **anon/public key**. Do not copy the `service_role` key.

## Part 2 — Set up the database

1. In Supabase, open **SQL Editor → New query**.
2. Open `supabase/schema.sql` from this project.
3. Paste the entire file into the SQL editor and click **Run**.
4. In Supabase, open **Authentication → Providers → Anonymous** and enable anonymous sign-ins if the setting is shown for your project.

The schema enables RLS and revokes direct browser access to the game tables. The site uses narrowly scoped `SECURITY DEFINER` RPC functions, which check the signed-in user and room membership before returning player-safe data or changing game state.

## Part 3 — Configure the website

Open `config.js` and replace the placeholders:

```js
window.APP_CONFIG = {
  SUPABASE_URL: "https://YOUR-PROJECT-REF.supabase.co",
  SUPABASE_ANON_KEY: "YOUR_SUPABASE_ANON_PUBLIC_KEY"
};
```

The anon/public key is designed to be used in browser apps. Never put a Supabase `service_role` key in `config.js`, HTML, GitHub Pages, or any client-side file.

## Part 4 — Publish on GitHub Pages

1. Upload `index.html`, `config.js`, `offline.html`, `README.md` and the `supabase` folder to the root of your GitHub repository.
2. Commit and push the files.
3. Open **GitHub repository → Settings → Pages**.
4. Select **Deploy from a branch**, choose `main` and `/ (root)`, then Save.
5. Wait for the deployment. Your site URL will look like `https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/`.

No GitHub Actions build is required for this plain static site.

## Part 5 — Test online play

1. Open the published site in three separate browsers/devices.
2. Each player enters a display name.
3. One player creates a room and shares the four-letter code.
4. The others enter the code and join.
5. The host chooses the topic, difficulty and role counts, then starts.
6. Players see their own private card. Submit clues, start voting, vote and resolve the round.

The client polls the room state every 2.5 seconds. This is simple and does not require enabling Supabase Realtime publication.

## Important limitations in this starter

- This is an online MVP, not a complete feature-for-feature clone of the original.
- Players need internet access while playing online.
- Anonymous identity is stored in that browser. Clearing browser storage or changing browsers can lose that identity; the starter does not yet include account-based recovery or host handover.
- The host controls phase changes. The host should start voting after the group has finished giving clues.
- Word lists are a small starter set and live in `index.html`.
- Add rate limits, room expiry/cleanup and stronger abuse controls before exposing a popular public game.
- The original game has a more developed win-condition system; this MVP implements basic imposter elimination/parity wins and does not yet include the imposter's final word-guess mechanic or the full bonus-round scoring system.

## Security notes

- Only the anon/public key belongs in the browser.
- The schema denies direct table reads/writes from `anon` and `authenticated` and exposes RPC functions instead.
- `get_game_state` returns a player's own secret card and reveals other roles only after those players are eliminated.
- The room code is an invitation, not a password. Anyone who knows it can attempt to join while the room is in its lobby phase. Share codes only with people you want in the game.
