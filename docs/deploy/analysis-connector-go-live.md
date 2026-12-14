# Analysis connector: go-live on production

For the owner. The connector lets chosen company people ask questions about the business from their own Claude.
It is **read only**: nothing can be added or changed through it. What it is and what it shows:
`docs/tasks/50-analysis-mcp-research.md`.

> **Where it stands (2026-12-14).** Steps 1, 2 and 5 are **done**: backup `prod-2026-12-14-1104`, the three SQL
> files on production at 11:06 am IST with every check true, and `main` pushed (run by Claude with the owner's
> permission for this go-live only). **Still to do, by the owner: steps 3 and 4 (one command walks through both:
> the password, the Vercel setting, Redeploy), then step 6 (the live check).** Until then the connector answers
> "not set up"; everything else works as before.
>
> 2026-12-14, 11:30 am: the real Claude app signed in on the live address and its questions arrived. The first try
> of steps 3 and 4 ended with "The database refused the read-only login" in the Vercel log: the line in the
> database and the value in Vercel were not from the same run of the helper. The helper now checks the login
> itself before Vercel is touched (below).

You run every production step yourself. Plan about **40 minutes**, in one sitting, on a working day.

| Step | What | Time |
|---|---|---|
| 0 | Before the day | — |
| 1 | Fresh production backup | 5 min |
| 2 | Paste the three SQL files, with their checks | 15 min |
| 3 | A password for the read-only database login | 5 min |
| 4 | Vercel: one new setting | 3 min |
| 5 | `main` goes live (tell Claude to merge and push) | 5 min |
| 6 | Live check with your own Claude | 5 min |
| 7 | Give people access | — |
| — | How a person connects · Switching it off · If something fails | — |

**Golden rules**

- One file at a time, in order. Every file is one transaction: **if a file shows an error, nothing from it was
  saved.** Stop there and send the error text to Claude.
- The SQL files go on production **before** the new admin app (steps 2 → 5). The files only add things; the admin
  app that is live today does not notice them.
- Until step 4 is done the connector answers nobody. Until you add a connector in Claude (step 6) nobody is
  connected. So there is no moment where something is half open.

---

## 0. Before the day

- The real Claude app was tried against staging data on 2026-12-14. **The sign-in worked** (three times: Claude
  found the sign-in, the Allow screen opened, Claude got its pass). **No question could be asked there**: the free
  test address (Cloudflare's quick tunnel) blocks Claude's own servers, so the first real question is asked in the
  live check (step 6). A rehearsal that does everything Claude does passes on staging, and the live address does
  not block Claude's servers (checked).
- Decide: a line on the public Privacy page that names Anthropic (Claude) as a service provider. Not added yet
  (owner, 2026-12-14: "not now"). The connector sends client names with the last 4 digits of the number, and
  business numbers, to the Claude account of whoever asks.
- Decide who gets access first (step 7), and on which Claude plan. On a Claude **Team** plan the plan's owner adds
  the connector once for everyone; on personal plans each person adds it themselves.

---

## 1. Fresh production backup (5 min)

Docker Desktop running. PowerShell, in `D:\Tech\Meda\MyFitBrain`:

```powershell
powershell -File supabase/prod-readonly.ps1 -Backup
```

OK looks like: three files in `D:\Tech\Meda\backups\prod-<date>-<time>\` and `done: …`.

---

## 2. The three SQL files (15 min)

Supabase → project `tmifixelvfdtutsakwor` → SQL Editor. Paste each file whole, press Run, wait for "Success".
After each file run its checks from PowerShell; **every row must end in `|t`** (the script prints the count).

| # | Paste | Then check |
|---|---|---|
| 1 | `supabase/migrations/20261212000000_analysis_views.sql` | `50-analysis-views-verify.sql` (28 rows) |
| 2 | `supabase/migrations/20261212100000_analysis_signin.sql` | `51-analysis-signin-verify.sql` (22 rows), `49-access-rules-verify.sql` (5 rows) |
| 3 | `supabase/migrations/20261212200000_analysis_usage.sql` | `52-analysis-usage-verify.sql` (15 rows), then again 49, 50 and 51 |

```powershell
powershell -File supabase/prod-readonly.ps1 -Check docs/tasks/50-analysis-views-verify.sql
powershell -File supabase/prod-readonly.ps1 -Check docs/tasks/51-analysis-signin-verify.sql
powershell -File supabase/prod-readonly.ps1 -Check docs/tasks/49-access-rules-verify.sql
powershell -File supabase/prod-readonly.ps1 -Check docs/tasks/52-analysis-usage-verify.sql
```

What the files do, in one line each (full text in `docs/deploy/production-log.md`, "To paste later, in order"):

1. A new schema `analysis` with the report views, and the database login `mcp_reader`, which may read those views
   and nothing else. It cannot log in yet.
2. The sign-in: the staff role **Analyst**, the Team switch **Analysis access**, the tables for sign-in codes and
   passes. The allowed-values list of staff roles becomes wider (+ `analyst`); no row is changed.
3. The usage log (who asked what, never the answer) and one more report view.

**None of the three removes or changes anything that exists.**

Tell Claude when the three are in, so `docs/deploy/production-log.md` is updated.

---

## 3. A password for the read-only login (5 min)

The login `mcp_reader` needs a password before it can connect. **Do not type a password into the SQL Editor**: the
editor saves what you type, and the database log keeps lines of this kind. The helper below makes the password on
your computer and gives you a line that holds only its fingerprint.

**Is it read only?** Yes. The address you copy is used only for where the database is. The helper swaps its login
(`postgres`, full access) for `mcp_reader`, which can read the report views and nothing else; your own database
password is never asked for (`[YOUR-PASSWORD]` stays as it is). The connector refuses any other login.

1. Supabase → **Connect** (top of the project page) → **Transaction pooler** → copy the address as it is shown,
   with `[YOUR-PASSWORD]` left in it. It looks like
   `postgresql://postgres.tmifixelvfdtutsakwor:[YOUR-PASSWORD]@<host>:6543/postgres`.
2. A terminal in `D:\Tech\Meda\MyFitBrain` (VS Code: Terminal → New Terminal; keep the quotes):

   ```powershell
   node admin/scripts/analysis-login-password.mjs "--pooler=<the address you copied>"
   ```

   It saves nothing and walks you through three steps. Do what the window says, in this order:
   - **Step 1 of 3, the database.** The `ALTER ROLE mcp_reader …` line is already copied. Supabase → SQL Editor →
     a new query → paste so that it is the only thing there → Run ("Success. No rows returned" is right). Back in
     the window press Enter: it signs in once as the read-only login and must say **"✓ The login works"**. If it
     says the password was refused, the line that ran was not this window's line: it copies it again, paste and
     run once more.
   - **Step 2 of 3, Vercel**: this is step 4 below. The value is copied for you and is not shown in the window (so
     a screenshot gives nothing away).
   - **Step 3 of 3, Redeploy.**
3. Close the window at the end. The password is in Vercel and nowhere else.

Both halves must come from the SAME run: every run makes a new password. If copying does not work on a computer,
add `--show` (the value is shown instead of copied); `--print` prints everything at once and checks nothing.

For a new password later: run the helper again from the start (the old password stops working a few seconds after
the new line has run; until the redeploy the connector answers "not set up").

---

## 4. Vercel: one new setting (3 min)

Vercel → project `my-fit-brain` (the admin app) → Settings → Environment Variables → Add:

| Name | Value | Environment | Sensitive |
|---|---|---|---|
| `ANALYSIS_DB_URL` | the value the helper copied (paste with Ctrl+V) | **Production only** | yes |

When `ANALYSIS_DB_URL` is already in the list (a second try, or a new password): its three dots → **Edit** → empty
the Value box → paste → Save. Adding it a second time does not replace the old value. Then Deployments → the top
one → its three dots → **Redeploy**: a setting does nothing until the next deployment.

Nothing else is new. `NEXT_PUBLIC_ADMIN_URL` must already be `https://admin.myfitbrain.app` there (it is the
connector's address). Do not add `ANALYSIS_DB_URL` to the clients project or to Preview.

---

## 5. `main` goes live (5 min)

Tell Claude: "merge the analysis connector into main and push". Vercel builds both apps. The build that starts
after step 4 reads the new setting; if you did step 4 after the push, press **Redeploy** on the admin project.

---

## 6. Live check (5 min)

1. Open `https://admin.myfitbrain.app/.well-known/oauth-protected-resource/api/mcp` in the browser. A short text
   with `"resource":"https://admin.myfitbrain.app/api/mcp"` is right. And in PowerShell (a caller named like
   Claude's servers must reach the connector): **401 is right**, 403 means something in front blocks Claude.

   ```powershell
   curl.exe -s -o NUL -w "%{http_code}" -X POST -A "Claude-User" https://admin.myfitbrain.app/api/mcp
   ```
2. Staff portal, as a super admin: the menu has **Analysis**; the page shows the address
   `https://admin.myfitbrain.app/api/mcp`.
3. In Claude: add the connector (see "How a person connects"), sign in with your **staff** login, press **Allow**.
4. Ask: "Use the My Fit Brain connector: what can you tell me?" and then "How much money was received in the last
   7 days?". Compare one number with the Payments page.
5. Back on Analysis: you are under **Who is connected**, and your questions are under **Questions asked**.

---

## 7. Give people access

Staff portal → **Team** (super admins):

- A senior who needs nothing else in the portal: **Add** a team member with the role **Analyst**. They get one
  page, Analysis, and see numbers only through Claude.
- Someone already on the team (a coordinator, CRM, counsellor, PC): the button **Analysis access** on their row.
  They keep their role and pages, and through Claude they see the **whole** business, not only their own clients.
- Super admins may always connect.

Everyone who may connect finds **Analysis** in their menu, with the steps and the address.

---

## How a person connects

1. In Claude (claude.ai or the desktop app): **Customize → Connectors** (in some versions Settings → Connectors) →
   **+ Add** → **Add custom connector**.
2. Name: `My Fit Brain`. Address: `https://admin.myfitbrain.app/api/mcp`.
3. **Continue**, then **Connect**. The browser opens the staff portal: sign in with the staff email and password,
   then press **Allow**.
4. In a chat, switch the connector on and ask in plain words.

On a Claude Team plan the plan's owner adds it once (Organization settings → Connectors → Add → Custom → Web);
each person then presses **Connect** and signs in with their own staff login.

The sign-in lasts 30 days from the last use. After that Claude asks to connect again.

---

## Switching it off

| What | How | Takes effect |
|---|---|---|
| One connection | Staff portal → Analysis → **Disconnect** (your own; a super admin anyone's) | at once |
| One person | Team → **Analysis access** off, or **Make inactive** | at once (checked on every question) |
| Everyone, fast | Step 3 again (a new password), and do **not** put it in Vercel. Questions then answer "The analysis connector is not set up on this server." | within seconds (tried on staging: the old password was refused 5 seconds later). A connector in the middle of answering can go on until it has been quiet for 20 seconds |
| Everyone, for good | Vercel → remove `ANALYSIS_DB_URL` → Redeploy | after the redeploy (a few minutes) |

To switch it on again: steps 3 and 4 with a new password, then Redeploy.

Nothing here deletes anything. The usage log and the list of past connections stay.

Do not use `ALTER ROLE mcp_reader NOLOGIN` as a switch: through Supabase's pooler it did nothing (tried on staging,
the login kept working minutes later).

---

## If something fails

- **A SQL file shows an error**: nothing from it was saved. Do not paste the next file. Send the error to Claude.
- **A check row ends in `|f`**: stop, send the row to Claude. The admin app that is live keeps working.
- **Claude says "You signed in … but it then refused Claude's request"** (the connector shows "Server not
  responding"): the sign-in worked, and then something in front of the connector refused Claude's servers, which
  name themselves `Claude-User`. Run the `curl.exe` line of step 6: 403 = blocked before it reaches us (on Vercel:
  Firewall → rules that block AI bots must be off for the admin project); 401 = not this, send the time to Claude
  (the developer).
- **Claude says it could not connect, or the sign-in page says the app is not on the list**: tell Claude (the
  developer). The server log on Vercel has a line starting `[analysis sign-in]` that says what the app called
  itself; it never holds a password, code or pass.
- **"The analysis connector is not set up on this server."**: the reason is in Vercel → project `my-fit-brain` →
  Logs, in a line starting `[analysis connector]`:
  - `ANALYSIS_DB_URL is not set.` = the setting is missing for Production, or there was no Redeploy after it was
    added;
  - `ANALYSIS_DB_URL must sign in as mcp_reader.` = the value is the copied pooler address, not the helper's;
  - `The database refused the read-only login…` = the password in Vercel is not the one in the database (two
    runs of the helper, or the old value was left in Vercel; seen on 2026-12-14).

  For all three: run the helper again from the start (step 3). It checks the login before Vercel, so after its "✓"
  only the Vercel value and the **Redeploy** can still be wrong. After a refused login the connector waits
  5 minutes before it tries again; a redeploy starts it fresh.
- **A backup or check script says "too many authentication failures, new connections are temporarily blocked"**:
  Supabase's pooler counts refused logins for the whole project, and after about ten in a few minutes it blocks
  every new connection through the pooler for a while. The two apps do not go through the pooler and keep working
  (checked on staging); only the scripts and the connector wait. The block lifts by itself after a few minutes (on
  staging: within 7 minutes); then run the script again.
  This is why the connector tries a refused login only once in 5 minutes, and why a wrong password should be put
  right soon.
- **Every question answers "could not be read just now"** for more than a few minutes: send the time to Claude
  (the reason is in the server log on Vercel, in a line starting `[analysis connector]`).
- **Going back**: remove `ANALYSIS_DB_URL` and redeploy (the connector is off; everything else works as before).
  The three SQL files can stay: nothing uses them without the setting.
