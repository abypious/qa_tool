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
npm run dev        # http://localhost:5173
npm test           # unit tests (flow detection, masking, export)
```

Your QA sheets are stored in this browser (IndexedDB). Clearing site data deletes them, but anything saved to Drive stays in Drive.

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
  - `store.ts` – local storage
  - `checks.ts` – the "ready to share?" checklist
- `src/pages/`, `src/components/` – the UI

## Next steps

- **Mapping Check**: import the client mapping sheet using the OIP Mapping Studio importer (`~/Documents/Mapping/shared`), list every destination field in its own tab, compare it with the actual payload (`comparePayloads`), and turn filter, grouping and sum rules into TC_REQ cases.
- **Redmine**: fetch the ticket subject, description and comments by ticket number through the Redmine REST API, using an API key.
- **OIP**: once the dev team confirms an API, read step settings, job settings and run logs, so the token, SFTP and job checks can be filled in automatically.
- **Shared storage / multi-user**: when other team members start using the tool.
