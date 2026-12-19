# Privacy Policy — Calendar Alias

**Calendar Alias** is an open-source, 100% client-side Chrome extension.

## Data Collection & Storage
- **No external servers or telemetry**: Calendar Alias does not operate any backend server, analytics, crash reporting, or tracking of any kind.
- **Local browser storage only**: Your configured sender name, email aliases, delivery mode, and per-event alias mappings are stored exclusively in your browser via `chrome.storage.local`.
- **Direct communication with official Google APIs**: When **Gmail API** mode is enabled with your own Google Cloud OAuth 2.0 Client ID, the extension communicates directly from your browser to official Google REST APIs (`https://gmail.googleapis.com` and `https://www.googleapis.com/calendar/v3`) solely to perform actions you explicitly initiate (syncing your "Send mail as" aliases, saving/updating an event on your calendar, or sending an iMIP invite/RSVP email).

## Google API Services User Data Policy (Limited Use)
Calendar Alias's use and transfer of information received from Google APIs strictly adheres to the [Google API Services User Data Policy](https://developers.google.com/workspace/workspace-api-user-data-policy), including the Limited Use requirements:
- Data is accessed only to provide the user-facing calendar alias functionality you trigger.
- Data is never sold, shared with third parties, used for advertising, or used to train AI/ML models.
- No human other than you ever sees your calendar events, contacts, or email content.

## Revoking Access & Deleting Data
- You can revoke OAuth access at any time from your [Google Account Permissions](https://myaccount.google.com/permissions) page.
- Removing the extension from `chrome://extensions` immediately deletes all locally stored settings.
