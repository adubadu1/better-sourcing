# Better Sourcing — AI-assisted RFQ Assistant (MVP)

This repository contains a minimal Chrome extension and a Node.js backend to generate AI-written RFQs, match suppliers from a CSV database, and send RFQs via Gmail.

## Contents
- `extension/` — Chrome extension (Manifest V3)
  - `popup.html`, `popup.css`, `popup.js`, `manifest.json`
- `server/` — Node/Express backend with AI and email endpoints
  - `index.js`, `models/`, `scripts/import_csv.js`
- `.gitignore` — excludes secrets, logs, large data

## Features
- Describe a product in the extension and generate a structured RFQ draft using OpenAI.
- Find matching suppliers from a CSV (fallback) or MongoDB if configured.
- Open a personalized Gmail compose per supplier (placeholders replaced) or send programmatically using an OAuth token.

## Quick setup (server)
1. Install dependencies

```bash
cd server
npm install
```

2. Copy the example env and fill in secrets

```bash
cp .env.example .env
# Edit server/.env and set at minimum:
# OPENAI_API_KEY=sk-...
# Optionally set OPENAI_MODEL, MONGO_URI, CSV_PATH, GOOGLE_OAUTH_CLIENT_ID
```

3. Start the server

```bash
node index.js
# or use your dev runner: npm run dev
```

## Extension setup (Chrome)
1. Edit `extension/manifest.json` and set the `oauth2.client_id` to your Google OAuth Client ID (no secret in the manifest).
2. In Chrome: `chrome://extensions` → Enable Developer mode → Load unpacked → select the `extension/` folder.
3. Note the extension ID shown on the extension card.

## Google Cloud Console (GCP) for Gmail send
1. Create OAuth credentials
   - APIs & Services → Credentials → Create Credentials → OAuth client ID → Web application.
   - Add an authorized redirect URI:
     - `https://<EXTENSION_ID>.chromiumapp.org/` (replace `<EXTENSION_ID>` from chrome://extensions)
2. Enable the Gmail API (APIs & Services → Library → Gmail API → Enable).
3. Configure the OAuth consent screen and add test users if the app is in testing.

## How to use the extension
1. Open the popup, enter a product description and click "Prepare RFQ".
2. The backend returns an AI draft and a list of matching suppliers.
3. Fill "Your Info" (optional) to personalize emails.
4. Select suppliers and click "Open Gmail Compose" to open one personalized compose tab per supplier — then click Send manually.
5. Or click "Send Now" to programmatically send via the server (Chrome will request Gmail send consent the first time).

## Testing and debugging
- Health: `GET http://localhost:3000/api/health`
- Prepare RFQ: `POST http://localhost:3000/api/prepare-rfq` with JSON `{ "description": "...", "maxSuppliers": 5 }`
- Send via Gmail: `POST http://localhost:3000/api/send-via-gmail` with `{ "accessToken": "ya29...", "draft": "...", "subject": "...", "to": ["supplier@example.com"] }`

## Security notes
- Never commit `server/.env` or other secrets. `.gitignore` is included to help but verify before pushing.
- If secrets are accidentally committed, remove them from the history and rotate the keys immediately.

## Next improvements
- Add chrome.identity caching and user-friendly sign-in button.
- Add more robust CSV header mapping and supplier deduplication.
- Add unit tests for the OpenAI helper and CSV parsing.

If you want, I can create a local commit for this README and prepare the repository to push to GitHub (I will check for tracked env files before committing).

---
Generated for the Better Sourcing MVP
# Better Sourcing — MVP

This repository contains an MVP Chrome extension and a Node.js backend to generate and send RFQs (Request For Quotation) using AI.

Overview
- Chrome extension (`extension/`) — popup UI to describe the product, generate RFQ draft (calls backend), list matching suppliers and send RFQ.
- Backend (`server/`) — Express server with endpoints: `/api/generate-rfq`, `/api/suppliers`, `/api/send-rfq`, `/api/track/:id`.

Quick start (server)
1. cd server
2. cp .env.example .env and fill in values (MONGO_URI, OPENAI_API_KEY, optional SENDGRID_API_KEY)
3. npm install
4. npm run dev

Load extension in Chrome
1. Open chrome://extensions
2. Enable Developer mode
3. Click "Load unpacked" and select the `extension/` folder

Notes
- This is a minimal scaffold. AI and email sending require valid API keys.
- For production: secure the API endpoints (auth), move keys into secret manager, validate and sanitize inputs, add robust error handling and monitoring.

Importing your CSV database

1. Place your CSV file (for example `database.csv`) at `server/data/database.csv`, or keep it anywhere and pass the path to the import script.
2. Ensure `MONGO_URI` is set in `server/.env` and MongoDB is reachable.
3. From the `server/` folder run:

```bash
npm install        # ensure csv-parser is installed
npm run import:csv -- /path/to/database.csv
```

Or with the default path:

```bash
npm run import:csv
```

The import script attempts to map common CSV headers (supplier, supplier_name, name, email, location, product, products, certifications, rating) and upserts suppliers into MongoDB, aggregating products for each supplier.
