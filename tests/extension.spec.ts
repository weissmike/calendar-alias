import { test, expect } from './fixtures.js';
import { decodeGoogleCalendarEventToken } from '../src/lib/calendarApi.js';
import { prepareInviteMessage, prepareRsvpMessage } from '../src/lib/imip.js';
import { parseGoogleCalendarRecurrence } from '../src/lib/recurrence.js';

const MOCK_CALENDAR_HTML = `<!doctype html>
<html lang="en">
  <head><title>Google Calendar (Mock)</title></head>
  <body>
    <section
      role="dialog"
      aria-label="Create event"
      data-gca-event-dialog
      data-gca-uid="evt-invite-001@example.com"
    >
      <input data-gca-field="summary" value="Project Walkthrough" />
      <input data-gca-field="start" value="2026-12-20T15:00:00Z" />
      <input data-gca-field="end" value="2026-12-20T16:00:00Z" />
      <input data-gca-field="location" value="Conference Room A" />
      <textarea data-gca-field="description">Review schedule and deliverables.</textarea>
      <input data-gca-field="attendees" value="client@example.org, partner@example.org" />
    </section>

    <section
      data-gca-rsvp-container
      data-gca-uid="evt-rsvp-002@example.com"
      data-gca-summary="Project Kickoff"
      data-gca-organizer="organizer@client.example"
      data-gca-start="2026-12-21T18:00:00Z"
      data-gca-end="2026-12-21T19:00:00Z"
      data-gca-attendees="other@client.example, billing@example.com"
    >
      <h2>Project Kickoff</h2>
    </section>
  </body>
</html>`;

test('builds RFC 5545 / RFC 6047 iMIP invite and RSVP payloads', () => {
  const invite = prepareInviteMessage({
    uid: 'unit-invite-1@example.com',
    summary: 'Site Visit',
    startIso: '2026-12-20T15:00:00Z',
    endIso: '2026-12-20T16:00:00Z',
    organizerEmail: 'sales@example.com',
    organizerName: 'Alex Rivera',
    attendees: ['client@example.org'],
    dtStampIso: '2026-12-18T12:00:00Z',
  });

  expect(invite.method).toBe('REQUEST');
  expect(invite.from).toBe('"Alex Rivera" <sales@example.com>');
  expect(invite.ics).toContain('METHOD:REQUEST');
  expect(invite.ics).toContain('ORGANIZER;CN="Alex Rivera":mailto:sales@example.com');
  expect(invite.mime).toContain('Content-Type: text/calendar; charset="UTF-8"; method=REQUEST');
  expect(invite.gmailRawBase64Url.length).toBeGreaterThan(50);

  const rsvp = prepareRsvpMessage({
    uid: 'unit-rsvp-1@example.com',
    summary: 'Kickoff',
    startIso: '2026-12-21T18:00:00Z',
    endIso: '2026-12-21T19:00:00Z',
    organizerEmail: 'host@client.example',
    attendeeEmail: 'billing@example.com',
    attendeeName: 'Alex Rivera',
    status: 'ACCEPTED',
    dtStampIso: '2026-12-18T12:00:00Z',
  });

  expect(rsvp.method).toBe('REPLY');
  expect(rsvp.ics).toContain('METHOD:REPLY');
  expect(rsvp.ics).toContain(
    'ATTENDEE;PARTSTAT=ACCEPTED;CN="Alex Rivera":mailto:billing@example.com'
  );
  expect(rsvp.mime).toContain('From: "Alex Rivera" <billing@example.com>');
  expect(rsvp.mime).toContain('To: host@client.example');
});

test('popup persists Workspace aliases and content script sends invite & RSVP from chosen alias', async ({
  context,
  extensionId,
}) => {
  // 1. Configure sender name and aliases in the extension popup
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);

  await popup.getByTestId('sender-name').fill('Alex Rivera');
  await popup.getByTestId('sender-name').dispatchEvent('change');

  await popup.getByTestId('alias-email').fill('sales@example.com');
  await popup.getByTestId('alias-name').fill('Acme Sales');
  await popup.getByTestId('add-alias-btn').click();

  await popup.getByTestId('alias-email').fill('billing@example.com');
  await popup.getByTestId('alias-name').fill('Acme Billing');
  await popup.getByTestId('add-alias-btn').click();

  await expect(popup.getByTestId('alias-list')).toContainText('sales@example.com');
  await expect(popup.getByTestId('alias-list')).toContainText('billing@example.com');

  // Verify persistence across popup reload
  await popup.reload();
  await expect(popup.getByTestId('sender-name')).toHaveValue('Alex Rivera');
  await expect(popup.getByTestId('alias-list')).toContainText('sales@example.com');
  await expect(popup.getByTestId('alias-list')).toContainText('billing@example.com');

  // 2. Load a mocked calendar.google.com page so the real MV3 content script injects
  await context.route('https://calendar.google.com/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: MOCK_CALENDAR_HTML,
    });
  });

  const calPage = await context.newPage();
  await calPage.goto('https://calendar.google.com/calendar/u/0/r');

  const inviteBar = calPage.getByTestId('gca-invite-bar');
  await expect(inviteBar).toBeVisible();
  await expect(inviteBar.getByTestId('gca-alias-select')).toHaveValue('sales@example.com');

  await inviteBar.getByTestId('gca-send-invite-btn').click();
  await expect(inviteBar.getByTestId('gca-status')).toContainText(
    'Dry-run invite prepared from "Alex Rivera" <sales@example.com>'
  );
  const previewModal = calPage.getByTestId('gca-preview-modal');
  await expect(previewModal).toBeVisible();
  await expect(previewModal.getByTestId('gca-preview-ics')).toContainText('METHOD:REQUEST');
  await previewModal.getByRole('button', { name: 'Close' }).click();
  await expect(previewModal).toBeHidden();

  // Verify the background worker stored the prepared invite payload
  const preparedInvite = await popup.evaluate(async () => {
    const res = await chrome.storage.local.get('gca_last_prepared');
    return res.gca_last_prepared as {
      method: string;
      from: string;
      to: string[];
      ics: string;
    };
  });
  expect(preparedInvite.method).toBe('REQUEST');
  expect(preparedInvite.from).toBe('"Alex Rivera" <sales@example.com>');
  expect(preparedInvite.to).toEqual(['client@example.org', 'partner@example.org']);
  expect(preparedInvite.ics).toContain('ORGANIZER;CN="Alex Rivera":mailto:sales@example.com');

  // 3. Verify RSVP bar auto-matched billing@example.com from the event attendees
  const rsvpBar = calPage.getByTestId('gca-rsvp-bar');
  await expect(rsvpBar).toBeVisible();
  await expect(rsvpBar.getByTestId('gca-alias-select')).toHaveValue('billing@example.com');

  await rsvpBar.getByTestId('gca-rsvp-accepted').click();
  await expect(rsvpBar.getByTestId('gca-rsvp-status')).toContainText(
    'Dry-run RSVP (ACCEPTED) prepared from "Alex Rivera" <billing@example.com> to organizer@client.example'
  );

  const preparedRsvp = await popup.evaluate(async () => {
    const res = await chrome.storage.local.get('gca_last_prepared');
    return res.gca_last_prepared as {
      method: string;
      from: string;
      to: string[];
      ics: string;
    };
  });
  expect(preparedRsvp.method).toBe('REPLY');
  expect(preparedRsvp.from).toBe('"Alex Rivera" <billing@example.com>');
  expect(preparedRsvp.to).toEqual(['organizer@client.example']);
  expect(preparedRsvp.ics).toContain(
    'ATTENDEE;PARTSTAT=ACCEPTED;CN="Alex Rivera":mailto:billing@example.com'
  );
});

test('injects into live Google Calendar DOM structure (/eventedit and Respond Yes/No/Maybe popover)', async ({
  context,
  extensionId,
}) => {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.getByTestId('sender-name').fill('Alex Rivera');
  await popup.getByTestId('sender-name').dispatchEvent('change');
  await popup.getByTestId('alias-email').fill('sales@example.com');
  await popup.getByTestId('alias-name').fill('Acme Sales');
  await popup.getByTestId('add-alias-btn').click();

  const liveShapeHtml = `<!doctype html>
  <html lang="en">
    <body>
      <main>
        <div><button aria-label="Save">Save</button></div>
        <input aria-label="Title" value="Live DOM Walkthrough" />
        <input aria-label="Start date" value="Dec 20, 2026" />
        <input aria-label="Start time" value="2:00pm" />
        <input aria-label="End date" value="Dec 20, 2026" />
        <input aria-label="End time" value="3:00pm" />
        <input aria-label="Add location" value="Main Office" />
        <div role="textbox" aria-label="Description">Testing real Google Calendar ARIA selectors.</div>
        <div role="treeitem" data-hovercard-id="primary@example.com">Alex Rivera Organizer</div>
        <input aria-label="Guests" value="prospect@client.example" />
      </main>
      <div role="dialog">
        <span id="rAECCd">Client Sync</span>
        <div role="treeitem" data-hovercard-id="host@client.example">Host Organizer</div>
        <div role="treeitem" data-hovercard-id="sales@example.com">Acme Sales</div>
        <button aria-label="Respond Yes">Yes</button>
        <button aria-label="Respond No">No</button>
        <button aria-label="Respond Maybe">Maybe</button>
      </div>
    </body>
  </html>`;

  await context.route('https://calendar.google.com/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: liveShapeHtml });
  });

  const calPage = await context.newPage();
  await calPage.goto('https://calendar.google.com/calendar/u/0/r/eventedit');

  const inviteBar = calPage.getByTestId('gca-invite-bar');
  await expect(inviteBar).toBeVisible();
  await inviteBar.getByTestId('gca-send-invite-btn').click();
  await expect(inviteBar.getByTestId('gca-status')).toContainText(
    'Dry-run invite prepared from "Alex Rivera" <sales@example.com> to prospect@client.example'
  );
  await expect(inviteBar.getByTestId('gca-status')).not.toContainText('primary@example.com');
  const previewModal = calPage.getByTestId('gca-preview-modal');
  await expect(previewModal).toBeVisible();
  await previewModal.getByRole('button', { name: 'Close' }).click();

  const rsvpBar = calPage.getByTestId('gca-rsvp-bar');
  await expect(rsvpBar).toBeVisible();
  await rsvpBar.getByTestId('gca-rsvp-tentative').click();
  await expect(rsvpBar.getByTestId('gca-rsvp-status')).toContainText(
    'Dry-run RSVP (TENTATIVE) prepared from "Alex Rivera" <sales@example.com> to host@client.example'
  );
  await expect(previewModal).toBeVisible();
  await expect(previewModal.getByTestId('gca-preview-ics')).toContainText('PARTSTAT=TENTATIVE');
});

test('parses Google Calendar recurrence, Meet link, all-day, and remembers alias on edit', async ({
  context,
  extensionId,
}) => {
  // Base64 of "evt1234567890 primary@example.com"
  const sampleEventToken = 'ZXZ0MTIzNDU2Nzg5MCBwcmltYXJ5QGV4YW1wbGUuY29t';

  expect(parseGoogleCalendarRecurrence('Does not repeat')).toBeNull();
  expect(parseGoogleCalendarRecurrence('Weekly on Friday')).toBe('RRULE:FREQ=WEEKLY;BYDAY=FR');
  expect(
    parseGoogleCalendarRecurrence('Every 2 weeks on Monday, Wednesday, until Mar 1, 2027')
  ).toBe('RRULE:FREQ=WEEKLY;BYDAY=MO,WE;INTERVAL=2;UNTIL=20270301T235959Z');
  expect(parseGoogleCalendarRecurrence('Monthly on the third Friday, 6 times')).toBe(
    'RRULE:FREQ=MONTHLY;BYDAY=3FR;COUNT=6'
  );
  expect(decodeGoogleCalendarEventToken(sampleEventToken)).toEqual({
    eventId: 'evt1234567890',
    calendarId: 'primary@example.com',
  });

  // Configure two aliases
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.getByTestId('sender-name').fill('Alex Rivera');
  await popup.getByTestId('sender-name').dispatchEvent('change');
  await popup.getByTestId('alias-email').fill('sales@example.com');
  await popup.getByTestId('alias-name').fill('Sales');
  await popup.getByTestId('add-alias-btn').click();
  await popup.getByTestId('alias-email').fill('consulting@example.org');
  await popup.getByTestId('alias-name').fill('Consulting');
  await popup.getByTestId('add-alias-btn').click();

  const editHtml = `<!doctype html>
  <html lang="en">
    <body>
      <main>
        <div><button aria-label="Save">Save</button></div>
        <input aria-label="Title" value="Weekly Standup" />
        <input aria-label="Start date" value="Dec 20, 2026" />
        <input aria-label="Start time" value="10:00am" />
        <input aria-label="End date" value="Dec 20, 2026" />
        <input aria-label="End time" value="10:30am" />
        <input type="checkbox" aria-label="All day" />
        <div role="combobox" aria-label="Recurrence">Weekly on Friday</div>
        <a href="https://meet.google.com/abc-defg-hij">Join with Google Meet</a>
        <input aria-label="Guests" value="partner@client.example" />
      </main>
    </body>
  </html>`;

  await context.route('https://calendar.google.com/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: editHtml });
  });

  const editUrl = `https://calendar.google.com/calendar/u/0/r/eventedit/${sampleEventToken}`;
  const calPage = await context.newPage();
  await calPage.goto(editUrl);

  const inviteBar = calPage.getByTestId('gca-invite-bar');
  await expect(inviteBar).toBeVisible();
  await expect(inviteBar.getByTestId('gca-include-meet')).toBeChecked();

  await inviteBar.getByTestId('gca-alias-select').selectOption('consulting@example.org');
  await inviteBar.getByTestId('gca-send-invite-btn').click();

  const preview = calPage.getByTestId('gca-preview-modal');
  await expect(preview).toBeVisible();
  await expect(preview.getByTestId('gca-preview-ics')).toContainText('RRULE:FREQ=WEEKLY;BYDAY=FR');
  await expect(preview.getByTestId('gca-preview-ics')).toContainText(
    'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij'
  );
  await expect(preview.getByTestId('gca-preview-ics')).toContainText('SEQUENCE:0');

  // Reopen the same event edit URL -> alias is remembered and next edit bumps SEQUENCE to 1
  await calPage.reload();
  const reloadedBar = calPage.getByTestId('gca-invite-bar');
  await expect(reloadedBar.getByTestId('gca-alias-select')).toHaveValue('consulting@example.org');
  await reloadedBar.getByTestId('gca-send-invite-btn').click();
  await expect(calPage.getByTestId('gca-preview-ics')).toContainText('SEQUENCE:1');
});
