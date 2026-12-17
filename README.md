# Imposter 3D — GitHub Pages + Supabase

This version keeps the original Three.js / Socket.IO game and adds cloud accounts, persistent coins, a cosmetics shop, owner tools, and a GitHub Pages deployment workflow.

## Hosting architecture

- **GitHub Pages:** static frontend (`public/`).
- **Supabase:** username/password authentication, profiles, balances, cosmetics and reward ledger.
- **Render (or another Node host):** Express + Socket.IO multiplayer server.

GitHub Pages cannot run Node.js or host live Socket.IO rooms, so the game server must be hosted separately. The Render free tier may sleep when idle, causing a delay on the first connection.

## 1. Create the Supabase project

1. Create a project at https://supabase.com.
2. Open **SQL Editor**, paste and run `supabase/schema.sql`.
3. Open **Project Settings → API** and copy the Project URL and publishable/anon key.
4. Open **Authentication → Providers → Email** and turn **Confirm email OFF**. This project maps usernames to synthetic email addresses (`username@accounts.imposter3d.com`) because Supabase Auth's password provider expects an email/phone identifier. No email is sent or used; disabling confirmation is required for this username-only flow.
5. Keep your **service_role** key private. It belongs only in the Render environment, never in `public/config.js` or GitHub.

The database trigger creates a profile for each new auth user. Usernames are 3–20 letters, numbers or underscores and are unique.

## 2. Configure the browser

Edit `public/config.js`:

```js
window.IMPOSTER_CONFIG = {
  SUPABASE_URL: 'https://YOUR_PROJECT.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY',
  OWNER_USER_ID: 'YOUR_SUPABASE_AUTH_USER_UUID',
  GAME_SERVER_URL: 'https://YOUR-RENDER-SERVICE.onrender.com'
};
```

The Supabase URL, publishable/anon key and owner UUID are browser-visible values. Never put the Supabase service-role key here.

## 3. Deploy the multiplayer server

1. Push this project to a GitHub repository.
2. In Render, choose **New → Blueprint** and select the repository (or create a Web Service with `npm install` and `npm start`).
3. Set these environment variables in Render:
   - `SUPABASE_URL` — same project URL.
   - `SUPABASE_ANON_KEY` — same publishable/anon key.
   - `SUPABASE_SERVICE_ROLE_KEY` — the private service-role key.
   - `OWNER_USER_ID` — your Supabase Auth user UUID.
4. Deploy and copy the Render service URL into `public/config.js` as `GAME_SERVER_URL`.
5. Commit and push the updated `config.js`.

The service-role key must only exist in Render's secret environment variables.

## 4. Create your owner account

1. Open the deployed site and create your account with your chosen owner username and password.
2. In Supabase Dashboard → **Authentication → Users**, copy your new user's UUID.
3. Set that UUID in **both** places:
   - `public/config.js` → `OWNER_USER_ID` (controls whether the owner panel is shown).
   - Render environment → `OWNER_USER_ID` (the actual server-side authorization check).
4. Redeploy Render and push the updated `config.js` to GitHub.

The server checks the authenticated Supabase user UUID for every owner-only action. A client-side username or hidden button is not treated as proof of ownership.

## 5. Publish on GitHub Pages

1. Open the GitHub repository → **Settings → Pages**.
2. Set the build/deploy source to **GitHub Actions**.
3. Push to the `main` branch. `.github/workflows/pages.yml` publishes the contents of `public/`.
4. Wait for the Pages action to finish, then open the Pages URL.

If your default branch is not `main`, edit the workflow branch name.

## Features added

- Username + password sign-up and login using Supabase Auth.
- Cloud profile and persistent coin balance.
- Server-awarded coins: 100 for a round winner, 50 for a round loser. A unique match reward ledger prevents duplicate awards.
- Cosmetics shop with four purchasable character colour styles.
- Equipped cosmetic is applied to the player's 3D character.
- Owner label beside the owner in the lobby/game.
- Owner-only tools to grant coins and set another player's display name and two-colour name gradient.
- Mobile rendering profile uses reduced pixel ratio, disables expensive shadows and lowers antialiasing on small/touch devices.

## Important notes / current boundaries

- The original game room state is still held in the Node server's memory. A Render restart clears active rooms, but accounts and balances remain in Supabase.
- A round is considered a win/loss based on the existing game rules: the winning team receives 100 and the losing team receives 50. A tied vote currently follows the original rules and counts as an imposter win; there is no separate draw outcome in the original game logic.
- The cosmetics are colour-based character suits for now. New models, hats and animations can be added later.
- This implementation expects email confirmation to be disabled because accounts use a username-to-synthetic-email mapping. For a public production game, consider implementing a dedicated username/password auth service or Supabase Edge Function with rate limits, CAPTCHA, password recovery and account moderation.
- Add rate limits and abuse reporting before opening the game to a large public audience.

## Local development

1. Set `public/config.js` with your Supabase and game server values.
2. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and `OWNER_USER_ID` in your shell environment (the server does not read `.env` files automatically).
3. Run `npm install`.
4. Run `npm start`.
5. For local play, set `GAME_SERVER_URL` to `http://localhost:3000` and open the same address.

The server requires valid Supabase environment variables to accept authenticated sockets.


## Guest and account play

The game now accepts both connection types:
- **Guest:** temporary name, can create and join rooms, no saved coins/cosmetics.
- **Account:** Supabase login, saved profile and cosmetics, and eligible for saved coin rewards.

Both types can play in the same room. The Node.js server must be running with Socket.IO support; a static-only website host cannot run the multiplayer server.

## Required server environment variables

Configure these privately on the Node.js server:
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY` (or Supabase publishable/anon key)
- `SUPABASE_SERVICE_ROLE_KEY` (private; server only)
- `OWNER_USER_ID`
- `PORT` (the host usually supplies this automatically)

Do not commit a real `.env` file. Use `.env.example` as a reference. The current server reads environment variables supplied by the host; it does not automatically load `.env` files.

## Connection check

Open `https://YOUR-GAME-SERVER/health`. A working server returns JSON with `ok: true`.
The `GAME_SERVER_URL` in `public/config.js` must be the base URL of this Node.js server, not a static GitHub Pages URL.
