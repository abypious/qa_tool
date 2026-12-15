# QA Tool

Builds the OIP interface QA sheet (the `STCD_<Interface>_<dd-mm-yyyy>` Google Sheet) without copying an old one by hand.

1. **New** → enter the Redmine ticket no, client and interface name. The flow (API to File, File to API, API to API) and its steps are worked out from the name.
2. **Builder** → the standard test cases for each step are already in place. Drag more steps from the **Step library** panel, reorder them, and add optional or business-rule cases.
3. For each test case: paste the actual output (tokens and passwords are masked automatically), paste screenshots with **Ctrl+V**, and set Pass / Partial / Fail.
4. **Preview** → see the sheet exactly as it will be exported.
5. **Share** → a checklist of what's missing, then **Save to Google Drive** (it becomes a Google Sheet; saving again keeps the same link) or **Download .xlsx**.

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

## Google Drive (sign in with Google)

This is a one-time setup. It needs an OAuth Client ID, which any Google account can create for free:

1. Go to <https://console.cloud.google.com/> and create a project (e.g. "QA Tool").
2. Under **APIs & Services → Library**, enable the **Google Drive API**.
3. Under **APIs & Services → OAuth consent screen**: choose *Internal* (Workspace) or *External*, give it an app name, and add yourself as a test user if you chose External.
4. Under **APIs & Services → Credentials → Create credentials → OAuth client ID**: choose type **Web application** and add the authorised JavaScript origin `http://localhost:5173`.
5. Copy `.env.example` to `.env`, put the Client ID in `VITE_GOOGLE_CLIENT_ID=`, then restart `npm run dev`.

The app asks only for the `drive.file` scope, which lets it see the files it created and nothing else in your Drive.

## Changing the standard test cases

All steps and test cases (IDs, wording, test type, optional cases) live in [src/lib/library.ts](src/lib/library.ts). Edit them there to match the team's test-case ID standard. The **Step library** page in the app shows the current set.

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
