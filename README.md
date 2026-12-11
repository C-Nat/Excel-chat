# ChatRoom.xlsx

Excel-style chat room for friends. Front end on GitHub Pages, back end/database on Supabase.

## Architecture
- `index.html`, `style.css`, `app.js`: front end. Runs in each friend's browser.
- GitHub Pages: hosts those static files as a webpage.
- Supabase Postgres: stores `messages` and `presence` rows.
- Supabase Realtime: pushes new rows to everyone in the room.
- Room code in the URL fragment (`#code=...`) is the casual friends-only gate.

## Setup
1. Create a free Supabase project.
2. Open SQL Editor, paste `supabase.sql`, run it.
3. In Supabase, go to Project Settings -> API. Copy the Project URL and anon/publishable key.
4. Paste them into `config.js`. Never put the service_role/secret key in browser code or GitHub.
5. Create a GitHub repo and upload these files.
6. In GitHub repo Settings -> Pages, deploy from the `main` branch/root.
7. Share your Pages link with a long random room code:
   `https://YOUR-USERNAME.github.io/YOUR-REPO/#code=make-this-long-and-random`

Friends open the link, type a display name, and join. No account needed.

## Privacy note
This is friends-only in the casual sense: people need the link + room code. It is not strong security, because the browser needs an anon key and the prototype policies allow anon API access. Do not use it for sensitive conversations. For real privacy, add Supabase Auth, an email allowlist, and row-level-security policies that only allowlisted users can read/write.
