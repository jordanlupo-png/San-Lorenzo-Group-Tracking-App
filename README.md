# San Lorenzo International Group — Sign-up & Strikes App

A free, no-install web app for your WhatsApp group: players sign up for Tuesday/Thursday
games, admins mark attendance after the fact, and strikes/suspensions/expulsions are
applied automatically based on your rules.

It's two pages:
- `index.html` — what players use (register with name + phone, sign up, add a friend, mark paid)
- `admin.html` — what the 5 admins use (mark attendance, manage the roster, adjust rules)

No app-store install needed — you just share a link in the WhatsApp group.

---

## What you're setting up

- **Supabase** (free tier) — the database that stores players, games, and strikes, and
  enforces all the rules (limits, suspensions, expulsion) automatically.
- **Netlify** (free tier) — hosts the two HTML pages at a public link.

Total setup time: ~15 minutes, one time. After that, nobody touches config again.

---

## Step 1 — Create your Supabase project

1. Go to https://supabase.com → sign up (free) → **New project**.
2. Pick any name (e.g. `san-lorenzo`) and a database password (save it somewhere).
3. Wait ~2 minutes for it to spin up.
4. In the left sidebar, go to **SQL Editor** → **New query**.
5. Open `schema.sql` from this folder, copy its entire contents, paste into the editor, and click **Run**.
   You should see "Success. No rows returned."
6. Go to **Project Settings** (gear icon) → **API**. Copy:
   - **Project URL**
   - **anon public** key

---

## Step 2 — Connect the app to your database

1. Open `supabase-config.js` in this folder.
2. Replace the two placeholder values with what you copied in Step 1:
   ```js
   window.SUPABASE_URL = "https://xxxxxxxx.supabase.co";
   window.SUPABASE_ANON_KEY = "eyJ...";
   ```
3. Save the file.

---

## Step 3 — Create the 5 admin logins

Admins (Alasdair, Jordan, AJ, Jez, Ali) each need their own login.

1. In Supabase, go to **Authentication** → **Users** → **Add user** → **Create new user**.
2. Enter each admin's email and a temporary password (they can change it later — Supabase
   doesn't have a self-serve "forgot password" flow set up here, so pick something they'll
   remember or share it privately).
3. Repeat for all 5 (or however many admins you want).
4. For each admin, copy their **User UID** (shown in the Users table), then go to
   **SQL Editor** and run, once per admin:
   ```sql
   insert into admins (user_id, name) values ('paste-uid-here', 'Alasdair');
   ```
   This isn't strictly required for login to work, but it's used to log who marked what.

Admins log in at `admin.html` with the email/password you set here.

---

## Step 4 — Publish the app (free link)

This is just a folder of static files (HTML/CSS/JS) — no server, no build step. Any of
these options works; pick whichever feels easiest.

### Option A — GitHub Pages (recommended if you already use GitHub)

1. Create a new **public** GitHub repo (e.g. `san-lorenzo-app`).
2. Upload all the files in this `sanlorenzo-app` folder to the repo root — on
   github.com you can do this without any command line: **Add file → Upload files**,
   drag everything in, then **Commit changes**.
3. In the repo, go to **Settings → Pages**.
4. Under **Build and deployment → Source**, choose **Deploy from a branch**.
5. Under **Branch**, choose `main` and folder `/ (root)`, then **Save**.
6. Wait ~1 minute, then refresh the page — GitHub shows your live link at the top,
   e.g. `https://yourusername.github.io/san-lorenzo-app/`.
7. Players use that link; admins use `<that-link>/admin.html`.

**Updating later:** edit a file in the repo (or upload a new version of it) and commit —
GitHub Pages redeploys automatically in under a minute. No redeploy step to remember.

### Option B — Netlify Drop (no GitHub account needed)

1. Go to https://app.netlify.com/drop
2. Drag the whole `sanlorenzo-app` folder onto the page.
3. Netlify gives you a live link like `https://random-name-123.netlify.app`.
4. (Optional) In Netlify, go to **Site settings** → **Change site name** for a nicer link.

**Updating later:** drag the folder onto https://app.netlify.com/drop again to redeploy.

Either way, share the resulting link in the WhatsApp group. Players open it, tap
**Continue**, and they're in.

---

## How the rules map to the app

| Group rule | How it's enforced |
|---|---|
| First come, first served sign-up | Games have a 14-spot cap; sign-up beyond that is a waitlist entry |
| New members play once before joining the group | Manual — that's a WhatsApp admin decision, outside the app |
| Friends can be added after 8pm night before, lose group priority | App blocks the "Add a friend" button until that time |
| Pay before you play + WhatsApp poll honesty | Players self-report "Paid"; admins can flag "Payment issue" if someone lied |
| Arrive 10 min early / late = 10+ min after kickoff | Admin marks each player "Late" after the game; threshold shown in Settings |
| Late drop-out (after 2pm, no replacement) / no-show | Admin marks "Dropped out late" or "No-show"; cancelling in-app after 2pm on game day auto-flags as a late drop-out |
| **Suspension** after 2 no-shows, 3 lates, or 3 combined payment/late-dropout issues | Fully automatic — the database applies this the moment an admin marks attendance |
| **Expulsion** after 3rd suspension, or lying about payment | 3rd suspension is automatic; lying about payment is a manual "Expel" button for admins (since it needs judgement) |

All the limits above (2 no-shows, 3 lates, etc.) are editable any time in **Admin → Settings**
— no code changes needed if you want to tune them.

---

## Notes & limitations (read once)

- **Identity is honesty-based**, like your payment poll already is. Anyone can register
  with any name/phone — there's no SMS verification. This matches how your group already
  operates (WhatsApp numbers aren't verified either), but if someone impersonates another
  player, an admin can manually fix it in the Roster tab.
- **Data access:** the sign-up data (names, phones, attendance) is readable by anyone with
  the app link, similar to how it's visible in your WhatsApp group today. Only admins (real
  logins) can mark attendance or change strikes.
- **Free tier limits:** Supabase's free tier easily handles a 120-person group. Netlify's
  free tier is also more than enough for this traffic.
- Want a nicer link (e.g. `signup.sanlorenzofc.com`) or a proper login/SMS verification
  later? Both are straightforward upgrades — just ask.
