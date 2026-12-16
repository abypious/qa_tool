# QA Tool

Builds the OIP interface QA sheet (the `STCD_<Interface>_<dd-mm-yyyy>` Google Sheet) without copying an old one by hand.

1. **New** → enter the Redmine ticket no, client and interface name. The flow (API to File, File to API, API to API) and its steps are worked out from the name.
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
npm test               # unit tests (flow detection, masking, export)
```

## Where things are stored

QA sheets are stored in the team SFTP folder set in `.env` (`SFTP_BASE_PATH`):

```
<SFTP_BASE_PATH>/
  sheets/<id>/sheet.json          one QA sheet (text; credentials already masked)
  sheets/<id>/images/<id>.png     its screenshots, one file each
  exports/STCD_<Interface>_<date>.xlsx   a copy of every workbook you download or save to Drive
  clients.json                    the client list (Client list page)
```

The client list is company data, so it lives only in this folder and never in git. To load it the first time, use the OIP Work Tracker client master:

```bash
npm run clients:import -- "/path/to/Work Tracker/public/js/client-master.js"
```

The browser never sees the SFTP credentials. It talks only to the small local API (`server/`), which talks to SFTP.
The server's host key is pinned (`SFTP_HOST_FINGERPRINT`), so the app will not connect to a different machine.
That server refuses folder renames, so nothing relies on renaming. Deleting a sheet removes its folder.

## Sign-in and users

Everyone signs in with Google, and only the emails on the **Users** page (under Client list) can get in. The server checks every API call, so the data is protected even if someone calls the API directly.

- **Admins** add or remove people, set their name (it becomes their owner name on sheets and library steps) and see each person's activity: sign-ins, sheets created / edited / deleted / exported, client list and library changes, and user changes. **Members** see their own activity.
- The list is `users.json` in the SFTP folder; activity is under `activity/<person>/<yyyy-mm>.json`.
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

- **Team steps**: add, edit or remove them on the **Step library** page (name, step label, group, owner, test cases). They are shared through `library.json` in the SFTP folder.
- **Standard steps** (Bizom / Client Token; Source: Get API, File Read, DB Read, Bizom Report; Destination: Post API, File Write, DB Write; Checks: Mapping, Business Rule, Job Settings, Subloop) are fixed for everyone and can only be changed in [src/lib/library.ts](src/lib/library.ts).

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
- `src/pages/`, `src/components/` – the UI
- `server/` – the API and SFTP storage (`storage/` is copied from OIP Mapping Studio)

## Next steps

- **Mapping Check**: import the client mapping sheet using the OIP Mapping Studio importer (`~/Documents/Mapping/shared`), list every destination field in its own tab, compare it with the actual payload (`comparePayloads`), and turn filter, grouping and sum rules into TC_REQ cases.
- **Redmine**: fetch the ticket subject, description and comments by ticket number through the Redmine REST API, using an API key.
- **OIP**: once the dev team confirms an API, read step settings, job settings and run logs, so the token, SFTP and job checks can be filled in automatically.
- **Multi-user**: storage is already shared. Still needed: a login, and protection against two people editing the same sheet at once (today the last save wins).

## Deploying on Vercel

The repo builds for Vercel as-is (Build Output API, set up by `vercel.json`):

1. Import the GitHub repo in Vercel. `vercel.json` sets the build (`npm run vercel-build`); leave Build Command and Output Directory empty in the project settings.
2. Settings → Environment Variables: add `SFTP_HOST`, `SFTP_PORT`, `SFTP_USERNAME`, `SFTP_PASSWORD`, `SFTP_BASE_PATH`, `SFTP_HOST_FINGERPRINT` (same values as your local `.env`).
3. Deploy. `/api/health` should answer `"healthy": true`.

Notes:
- Vercel accepts at most 4.5 MB per request, so screenshots are uploaded and loaded one file at a time and exports are sent in 3.5 MB parts.
- The SFTP server must accept connections from Vercel. If it only allows listed IP addresses, Vercel's outgoing IPs change (a fixed IP needs Vercel's Secure Compute/Static IPs add-on).
- The deployment URL is public by default: turn on Vercel Deployment Protection (Vercel Authentication) so only your team can open it, because the app reads and writes the shared QA folder.
