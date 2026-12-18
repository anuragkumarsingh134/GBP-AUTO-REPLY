# Google Business Profile Review Responder — NEW G K COLLECTIONS

Automated Node.js (ESM) service that monitors Google Business Profile reviews for **NEW G K COLLECTIONS** (`locations/18153665284936944751`), generates warm owner replies for 4- and 5-star reviews using Gemini (`gemini-3.5-flash-lite` via `@google/genai`), logs `[LOW_RATING_ALERT]` entries for 1- to 3-star reviews, and serves a local web dashboard on `http://localhost:3500`.

## Project Structure

- `index.js` — Main entry point (starts the web dashboard on port 3500 with auto-watching paused by default, plus the weekly profile health check cron `0 9 * * 1`)
- `src/config.js` — Environment validation and defaults (`PORT=3500`, `HOST=0.0.0.0`, `GEMINI_MODEL=gemini-3.5-flash-lite`, `DATA_DIR=./data`)
- `src/data-store.js` — Atomic JSON persistence under `./data/` (`settings.json`, `recent-replies.json`, `pending-approvals.json`, `analytics-cache.json`, `profile-baseline.json`, `profile-health.json`)
- `src/gbp-service.js` — GBP OAuth/review client, tone-rotating & language-matching Gemini reply engine, 4★ complaint detection, and approval queue
- `src/analytics-service.js` — Business Profile Performance API integration (daily metrics & monthly search keywords)
- `src/profile-service.js` — My Business Business Information API integration (special hours manager & weekly profile health check)
- `src/google-api-errors.js` — Shared Google Cloud API disabled-service error parser
- `src/server.js` — Built-in HTTP server and REST API for Reviews, Analytics, and Settings
- `public/` — Web dashboard UI (`index.html`, `styles.css`, `app.js`) with **Reviews**, **Analytics**, and **Settings** tabs
- `auth-setup.js` — One-time local OAuth 2.0 helper to obtain `GOOGLE_REFRESH_TOKEN` and `GBP_ACCOUNT_ID`
- `.env.example` / `.env` — Environment configuration
- `ecosystem.config.cjs` — PM2 process configuration
- `Dockerfile` & `.dockerignore` — Optional container deployment setup

## Prerequisites

1. **Node.js v20+** (built and verified on Node 24)
2. **Gemini API Key** from [Google AI Studio](https://aistudio.google.com/)
3. **Google Cloud Project (`984859794381`)** with:
   - **My Business Account Management API** (`mybusinessaccountmanagement.googleapis.com`) enabled
   - **Google My Business API (v4)** access enabled for your GBP account (reviews & replies)
   - **Business Profile Performance API** (`businessprofileperformance.googleapis.com`) enabled (for Analytics tab: daily metrics & search keywords)
   - **My Business Business Information API** (`mybusinessbusinessinformation.googleapis.com`) enabled (for Settings tab: special hours & profile health check)
   - An **OAuth 2.0 Client ID (Web application)** with Authorized Redirect URI set to:
     ```
     http://localhost:3000/oauth2callback
     ```

## Setup Instructions

### 1. Install dependencies

```bash
npm install
```

### 2. Configure initial `.env`

Copy `.env.example` to `.env` if needed, and fill in:
- `GEMINI_API_KEY`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`

`GBP_LOCATION_ID` is pre-filled with `locations/18153665284936944751`.

### 3. Run one-time OAuth setup

```bash
npm run auth
```

1. Open the printed Google authorization URL in your browser.
2. Sign in with the Google account that manages **NEW G K COLLECTIONS** and approve access.
3. The local callback server on `http://localhost:3000/oauth2callback` will exchange the code, fetch your account resource name, and print:
   ```env
   GOOGLE_REFRESH_TOKEN=...
   GBP_ACCOUNT_ID=accounts/...
   ```
4. Paste both lines into `.env`.

## Running the Service

Open the web dashboard at `http://localhost:3500` (or `http://<container-ip>:3500`) after starting the service to view fetched reviews, filter low-rating alerts (1–3★), draft/publish manual replies, and toggle **Start Watching** / **Stop Watching** for automatic replies.

### Standard Node.js

```bash
npm start
```

### PM2 (Recommended for VPS / Linux / Windows Server)

```bash
npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 logs gbp-review-responder
pm2 save
```

### Docker

Mount `./data` to `/app/data` so settings, analytics cache, pending approvals, recent anti-repetition replies, and profile baselines persist across container rebuilds:

```bash
mkdir -p data
docker build -t gbp-review-responder .
docker run -d \
  --name gbp-review-responder \
  --restart unless-stopped \
  -p 3500:3500 \
  --env-file .env \
  -v "$(pwd)/data:/app/data" \
  gbp-review-responder
```

## Review Routing Behavior

- **Unreplied 5-star & 4-star reviews (`reviewReply == null`)**:
  - Generates a plain-text, language-matched owner reply with `gemini-3.5-flash-lite`, rotating across 5 tone styles and passing the last 5 replies as negative examples to prevent repetitive phrasing.
  - Uses the reviewer's first name only when it looks like a real human name (skips alphanumeric handles like `Yamuna123`).
  - References concrete review details naturally, or warmly thanks star-only reviewers for visiting **NEW G K COLLECTIONS**.
  - When **Hold 4★ reviews with written complaints for approval** is enabled (default ON), 4-star reviews containing complaints/suggestions are drafted and held in **Pending Approval** instead of auto-posting.
  - Publishes approved/auto replies via `PUT https://mybusiness.googleapis.com/v4/{review.name}/reply`.
- **Unreplied 1-star, 2-star, & 3-star reviews**:
  - **Does not** auto-reply.
  - Invokes `notifyLowRating(review)` and logs `[LOW_RATING_ALERT]` with reviewer name, star rating, comment, and the direct review link (`https://business.google.com/n/18153665284936944751/reviews`).
  - Extend `notifyLowRating(review)` in `src/gbp-service.js` to send alerts via webhook, WhatsApp, Slack, or email.
