# Calendar Alias

> **Unofficial / Independent Project Notice**: Calendar Alias is an independent, open-source browser extension and is **not affiliated with, endorsed by, or sponsored by Google LLC**. "Google", "Google Calendar", "Google Workspace", "Google Meet", and "Gmail" are trademarks of Google LLC.

Chrome (Manifest V3) extension for sending calendar invitations and RSVP responses from a **Google Workspace email alias** instead of always exposing your primary account address.

## Why?

Google Calendar's web UI and Calendar API always send server-generated invites and RSVPs from your account's primary email address (even when you have verified "Send mail as" aliases in Gmail).

Calendar Alias works around that limitation using standard **iMIP** (RFC 5545 + RFC 6047) over the official Gmail API and silent Calendar API saves:

- **One-click invites (`METHOD:REQUEST`)**: Reads event details from Google Calendar's `/eventedit` form (title, date/time, all-day, local `TZID`, recurrence `RRULE`, Google Meet, location, description, guests), saves/updates the event silently on your calendar (`sendUpdates=none`, `conferenceDataVersion=1`) so no primary-address email is sent, and emails the RFC 5545 `.ics` invite via the official Gmail API from `"Your Name" <alias@yourdomain.com>`.
- **Maintained across edits**: Tags the event with `extendedProperties.private.gcaAlias` so reopening the event automatically selects the same alias, preserves `iCalUID`, bumps `SEQUENCE`, and emails an updated invite from that alias.
- **Alias RSVPs (`METHOD:REPLY`)**: Detects Google Calendar event detail popovers (`Respond Yes / No / Maybe`), auto-matches whichever alias was invited, and sends a `text/calendar; method=REPLY` response from that alias to the organizer.
- **Dry-run preview mode**: Defaults to `dry-run` so you can inspect, copy, or download the exact generated `.ics` / MIME payload without sending any email.

## Privacy & Responsible API Usage

- **100% client-side, zero telemetry**: No backend servers, analytics, or third-party data sharing. See [PRIVACY.md](PRIVACY.md) for full details, including adherence to the Google API Services User Data Policy (Limited Use).
- **Official APIs only, strictly user-initiated**: Uses only the official Gmail REST API and Google Calendar REST API. No background polling, no bulk/automated sending, and no undocumented internal endpoints.
- **Bring Your Own OAuth Client**: This repository ships no shared OAuth client ID or credentials. Each user/organization creates their own Google Cloud OAuth 2.0 Client ID (kept locally in gitignored `oauth.local.json`).

## Quick Start

```bash
npm install
npm run build
npm test
```

### Load Unpacked in Chrome

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `dist/` directory.
3. Click the extension icon to set **Your name (used in From header)** and add your Workspace aliases (or sync them automatically after setting up OAuth below).

## Enabling Live Gmail & Calendar API Sending

Because Gmail and Calendar OAuth scopes are sensitive, each user/organization should bring their own Google Cloud OAuth 2.0 Client ID (in Google Workspace, setting the OAuth Audience to **Internal** requires no external Google verification):

1. In [Google Cloud Console](https://console.cloud.google.com/), create or select a project and enable:
   - **Gmail API** (`gmail.googleapis.com`)
   - **Google Calendar API** (`calendar-json.googleapis.com`)
2. Under **Google Auth Platform -> Audience**, configure the consent screen (choose **Internal** for Google Workspace).
3. Under **Google Auth Platform -> Clients -> Create client**, choose **Chrome Extension**, enter your extension's 32-character Item ID (from `chrome://extensions`), and copy the generated Client ID.
4. Copy `oauth.example.json` to `oauth.local.json` (gitignored) and paste your `client_id` (and optional public `"key"` if you want to pin your unpacked extension ID).
5. Run `npm run build` (which merges `oauth.local.json` into `dist/manifest.json`), reload the extension in `chrome://extensions`, click **Connect & sync aliases from Gmail**, and switch **Delivery mode** to **Gmail API**.

## Development & Testing

```bash
npm run typecheck    # TypeScript check
npm run build        # Bundle MV3 extension into dist/
npm test             # Build + run Playwright E2E tests against real MV3 extension
npm run test:headed  # Run Playwright tests in visible Chromium
```

## License

MIT — see [LICENSE](LICENSE).
