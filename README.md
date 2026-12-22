# QA Tool

Builds the OIP interface QA sheet (the `STCD_<Interface>_<dd-mm-yyyy>` Google Sheet) without copying an old one by hand.

1. **New** → enter the Redmine ticket no, client, interface name and the OIP job ID. The flow and its steps are worked out from the job's step history (one row per OIP step, with its step ID); then pick the run to fill the test cases from. Without the VPN, **Continue without step history** suggests the steps from the interface name instead.
2. **Builder** → the standard test cases for each step are already in place. Drag more steps from the **Step library** panel, reorder them, and add optional or business-rule cases.
3. For each test case: paste the actual output (tokens and passwords are masked automatically), paste screenshots with **Ctrl+V**, and set Pass / Partial / Fail.
4. **Preview** → see the sheet exactly as it will be exported.
5. **Share** → a checklist of what's missing, then **Open in Google Sheets** (one click: it is put in your Google Drive and opens in a new tab; the link stays the same, and an unchanged sheet just opens) or **Download .xlsx**.

Screenshots go to their own sheets (`Sheet2`, `Sheet3`, …) and the Actual Output cell points to them, as in the existing QA sheets.

## Run

```bash
npm install
cp .env.example .env   # fill in the SFTP details (ask the team), then:
npm run sftp:check     # checks the connection and the folder
npm run dev            # starts the API (port 8788) and the app: http://localhost:5173
npm test               # unit tests
```

## Where things are stored

QA sheets are stored in the team SFTP folder set in `.env` (`SFTP_BASE_PATH`):

```
<SFTP_BASE_PATH>/
  sheets/<id>/sheet.json          one QA sheet (text; credentials already masked)
  sheets/<id>/images/<id>.png     its screenshots, one file each
  exports/STCD_<Interface>_<date>.xlsx   a copy of every workbook you download or save to Drive
  clients.json                    the client list (Client list page)
  library.json                    the team's own library steps
  library-defaults.json           admins' changes to the default library steps
  users.json, comments.json, …    users, reviewer comments
  access-requests.json            people asking for access (name, email, reason)
```

The client list is company data, so it lives only in this folder and never in git. To load it the first time, use the OIP Work Tracker client master:

```bash
npm run clients:import -- "/path/to/Work Tracker/public/js/client-master.js"
```

The browser never sees the SFTP credentials. It talks only to the small local API (`server/`), which talks to SFTP.
The server's host key is pinned (`SFTP_HOST_FINGERPRINT`), so the app will not connect to a different machine.
That server refuses folder renames, so nothing relies on renaming. Deleting a sheet removes its folder.

### Speed

- Connecting to the SFTP server takes about 3 s (its own handshake and sign-in), so the API keeps one connection open. When the connection has been idle for over 20 s, the API checks it with a quick ping (4 s timeout) before using it, instead of waiting on a dead connection.
- Files are read in pieces requested in parallel, not one piece after another. A 1.4 MB screenshot now takes about 0.8 s instead of 4.5 s.
- A missing file is read once and treated as "not there". The API no longer checks that a file exists and then reads it.
- The browser asks for the sheet list, or for the open sheet, as the page starts loading, before the app's code has finished loading.
- The client list is cached in the browser for 60 s.
- Writes still go one at a time, because the server's storage does not handle parallel writes to one folder.

## Sign-in and users

Everyone signs in with Google, and only the emails on the **Users** page (under Client list) can get in. The server checks every API call, so the data is protected even if someone calls the API directly.

- **Admins** add or remove people, set their name (it becomes their owner name on sheets and library steps) and see each person's activity: sign-ins, sheets created / edited / deleted / exported, client list and library changes, and user changes. **Only admins see activity**: members and reviewers see none, not even their own. The server refuses them too.
- The list is `users.json` in the SFTP folder; activity is under `activity/<person>/<yyyy-mm>.json`.
- **Your profile** (top right → Your profile, `#/profile`): everyone, reviewers included, sees what the tool keeps about them (name, Google account, role, who added them and when, last sign-in, comments written, sheets owned; admins also their recent activity), and choose their **picture**: one of 12 calm scenes drawn in the app (`src/components/Avatar.tsx`; nothing is loaded from outside), picked from their email until they choose. **Delete my details** (type your email to confirm) removes their users-list entry, activity history, saved Google Drive sign-in and any access request, and signs them out; their comments stay as "Former user"; sheets and library steps stay. Admins from `ADMIN_EMAILS`, and the only admin, cannot delete themselves.
- **Review page and ticket comment:** every sheet has a review page at `#/review/<sheet id>`: read-only, with comments and **Download report**. Admins and members get it too, with **Edit sheet** and Resolve on comments. **Share** in the sheet editor has a **Ticket comment** to copy into the ticket after QA ("Please find the updated Testcase Document <review link> …"); it can be edited before copying, or just the link copied. Someone not signed in signs in first and lands on the same page; a reviewer only gets sheets of their own clients.
- **Client reviewers** see only their client's sheets (passwords, tokens and connection details hidden), comment on them, and can **Download report** on a sheet: an Excel file with a Summary tab (details, results, results by step, failed and partially passed cases, comment count), the sheet as shared with its screenshot tabs, and a Comments tab with replies. It is built in their browser from what they can already see.
- **Requesting access:** someone who signs in with a Google account that isn't on the list gets a "Request access" form (their email comes from Google; they give their name and a reason). Admins see the requests on **Users** (with a count on the menu item) and either **Approve…** (choose the role, and clients for a reviewer) or **Decline**. The pass that lets them send a request lasts 30 minutes and can't be used to sign in.
- Sessions last 7 days. Removing a person signs them out at once.
- **One sign-in, no popups**: with `GOOGLE_CLIENT_SECRET` set (server only), sign-in goes to Google's page and back; the first time Google also asks for Drive access (only files this app creates). The server keeps that permission encrypted (`tokens/` in the SFTP folder), so **Open in Google Sheets** never shows a Google window. Without the secret, sign-in and Drive use Google's popups.
  - Google Cloud → Clients → the web client → **Authorized redirect URIs**: `https://qatool-nine.vercel.app/api/auth/callback` and `http://localhost:5173/api/auth/callback`.
  - Another address for the app: add it there and to `APP_ORIGINS` (comma-separated).
- Optional settings (`.env` / Vercel):
  - `ADMIN_EMAILS`: comma-separated emails that are always admins, so nobody can be locked out.
  - `SESSION_SECRET`: the key that signs the sign-in cookie. Without it the key is derived from `SFTP_PASSWORD` (changing that password signs everyone out).

## Google Drive (sign in with Google)

Already set up: the app uses the team's OAuth client (Google Cloud project **qa_doc**; the Client ID is in `src/lib/drive.ts`). Authorized JavaScript origins: `https://qatool-nine.vercel.app` and `http://localhost:5173` — add any new address there. To use a different client, set `VITE_GOOGLE_CLIENT_ID` in `.env` / Vercel.

- While the consent screen is in **Testing**, only the **test users** listed there can sign in: add each team member's Google address (or publish the app).
- The app asks only for the `drive.file` scope: it sees the files it created and nothing else in your Drive.
- Links between tabs are set with the **Google Sheets API**: enable it in the project (APIs & Services → Library).
- The client **secret** goes only in `GOOGLE_CLIENT_SECRET` (`.env` and Vercel), never in git or the browser.

## Changing the standard test cases

The **Step library** page has two parts, kept apart:

- **Default library** (Token, Get / Post API, File Read / Write, DB Read / Write, Bizom Report, Mapping, Job Settings, GraalVM, Global Variable…): built into [src/lib/library.ts](src/lib/library.ts). Only **admins** can edit them (name, step label, description, test cases); the changes are saved in `library-defaults.json` and can be undone to get the built-in version back. The group can't change.
- **Team library**: anyone on the team adds, edits or removes their own steps (with an owner). Saved in `library.json`.

## Layout

- `src/lib/` – logic with no UI
  - `library.ts` – step presets and their test cases
  - `detect.ts` – flow detection from the interface name
  - `mask.ts` – credential masking
  - `sheetModel.ts` – the sheet rows, used by both Preview and export
  - `exportXlsx.ts` – writes the workbook (merges, dropdowns, colours, screenshot sheets)
  - `drive.ts` – Google sign-in and upload
  - `store.ts` – talks to the API (and moves sheets from the first, browser-only version)
  - `checks.ts` – the "ready to share?" checklist
  - `stepHistory.ts`, `oip.ts` – OIP step history: what each step is, the plan for a new sheet, filling from a run
- `src/pages/`, `src/components/` – the UI
  - `ui.tsx` has `Collapse`, which opens and closes a section smoothly. It is used for test cases and ticket notes.
  - Motion lives in `src/index.css` (`qa-page`, `qa-dialog`, `qa-menu`, `qa-toast`, `qa-collapse`, …). It is switched off when the system asks for reduced motion.
  - The step library panel in the sheet editor can be hidden. The choice is remembered in this browser.
  - `Pager.tsx` pages long tables (`usePaged` + `<Pager>`) on Home, the reviewers' sheet list, Client list, Users, activity and the Resolver's comments. The pager is fixed at the bottom of the page and always shown, so it never moves. Rows per page (10 / 25 / 50 / 100) are remembered in the browser, and the page is remembered for the visit. A new search, filter or sort goes back to page 1. ← / → / Home / End move between pages. The page logic is in `src/lib/paging.ts`.
- `server/` – the API and SFTP storage (`storage/` is copied from OIP Mapping Studio)

## Next steps

- **Mapping Check**: import the client mapping sheet using the OIP Mapping Studio importer (`~/Documents/Mapping/shared`), list every destination field in its own tab, compare it with the actual payload (`comparePayloads`), and turn filter, grouping and sum rules into TC_REQ cases.
- **Redmine**: fetch the ticket subject, description and comments by ticket number through the Redmine REST API, using an API key.
- **OIP admin API**: read a job's step list (`stepRest/getStep?jobDetailId=`) and job settings directly, instead of working them out from step history.
- **Step history without the VPN**: comes with running the tool on a server in the same network (see Deploying on your own server).

## Deploying on your own server

Run the QA Tool on a server inside the same network as OIP's step history. The server then reads step history directly (`STEP_HISTORY_URL`), with no VPN on anyone's laptop. One process serves both the web app and the API.

**Needs:** Node.js 20.6 or newer, access from the server to the SFTP folder and to step history, and an HTTPS address (for example `https://qa.example.com`) through nginx or a load balancer.

**1. Build** (on the server, or on any machine with the repo):

```bash
npm ci
npm run build:server      # makes build/: server.cjs (the API, all dependencies inside) + dist/ (the web app)
```

Copy the `build/` folder to the server; nothing else is needed there. `VITE_GOOGLE_CLIENT_ID`, if you use it, is read at this step.

**2. Settings:** put a `.env` next to `server.cjs`, with the variables from [.env.example](.env.example):
- the `SFTP_*` variables;
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`;
- `ADMIN_EMAILS`;
- `STEP_HISTORY_URL`;
- `APP_ORIGINS=https://qa.example.com` (the address people open);
- `SESSION_SECRET`: set your own with `openssl rand -hex 32`.

**3. Start:**

```bash
cd build && node --env-file=.env server.cjs      # listens on 127.0.0.1:8788 (HOST / PORT to change)
```

To keep it running and start it with the server, use systemd, e.g. `/etc/systemd/system/qa-tool.service`:

```ini
[Unit]
Description=QA Tool
After=network-online.target

[Service]
WorkingDirectory=/opt/qa-tool/build
ExecStart=/usr/bin/node --env-file=.env server.cjs
Restart=always
User=qatool

[Install]
WantedBy=multi-user.target
```

Then run `sudo systemctl enable --now qa-tool`, and read its logs with `journalctl -u qa-tool -f`.

**4. HTTPS in front**, e.g. nginx:

```nginx
server {
  listen 443 ssl;
  server_name qa.example.com;
  # ssl_certificate / ssl_certificate_key …
  client_max_body_size 80m;               # screenshots and workbooks
  location / {
    proxy_pass http://127.0.0.1:8788;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 120s;
  }
}
```

**5. Google sign-in:** in Google Cloud Console → Credentials → the OAuth client:
- add `https://qa.example.com` under Authorized JavaScript origins;
- add `https://qa.example.com/api/auth/callback` under Authorized redirect URIs.

**6. Check:**
- `https://qa.example.com/api/ping` answers `{"ok":true}`; it needs no sign-in, so a load balancer can use it.
- You can sign in, and the sheet list loads.
- "Step history" on a sheet shows the job's runs.

Notes:
- Run **one** copy: it keeps the sheet list in memory between requests, which makes it faster than Vercel's mode.
- To update: `git pull`, `npm ci`, `npm run build:server`, copy `build/` (keep your `.env`), then `sudo systemctl restart qa-tool`.

## Deploying on Vercel

The repo builds for Vercel as-is (Build Output API, set up by `vercel.json`):

1. Import the GitHub repo in Vercel. `vercel.json` sets the build (`npm run vercel-build`); leave Build Command and Output Directory empty in the project settings.
2. Settings → Environment Variables: add the variables from [.env.example](.env.example) (same values as your local `.env`). Step history is not reachable from Vercel (VPN only), so leave `STEP_HISTORY_URL` out there.
3. Deploy. `/api/health` should answer `"healthy": true`.

Notes:
- Vercel accepts at most 4.5 MB per request, so screenshots are uploaded and loaded one file at a time and exports are sent in 3.5 MB parts.
- The SFTP server must accept connections from Vercel. If it only allows listed IP addresses, Vercel's outgoing IPs change (a fixed IP needs Vercel's Secure Compute/Static IPs add-on).
- The deployment URL is public by default: turn on Vercel Deployment Protection (Vercel Authentication) so only your team can open it, because the app reads and writes the shared QA folder.
