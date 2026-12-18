import {
  getDefaultAlias,
  getSenderDisplayName,
  matchAliasFromAttendees,
  normalizeEmail,
  type AliasSettings,
  type WorkspaceAlias,
} from '../lib/aliases.js';
import { extractEventFromEditUrl } from '../lib/calendarApi.js';
import type { PreparedImipMessage, RsvpStatus } from '../lib/imip.js';
import type { ExtensionMessage, ExtensionResponse, StoredEventMeta } from '../lib/messages.js';
import { parseGoogleCalendarRecurrence } from '../lib/recurrence.js';

const INJECTED_ATTR = 'data-gca-injected';

async function sendMessage(message: ExtensionMessage): Promise<ExtensionResponse> {
  return chrome.runtime.sendMessage(message) as Promise<ExtensionResponse>;
}

async function fetchSettings(): Promise<AliasSettings> {
  const response = await sendMessage({ type: 'GET_SETTINGS' });
  if (response.ok && 'settings' in response) {
    return response.settings;
  }
  return { senderName: '', aliases: [], mode: 'dry-run' };
}

async function fetchEventMeta(calendarId: string, eventId: string): Promise<StoredEventMeta | null> {
  const response = await sendMessage({ type: 'GET_EVENT_META', calendarId, eventId });
  if (response.ok && 'eventMeta' in response) {
    return response.eventMeta;
  }
  return null;
}

function buildAliasSelect(
  aliases: WorkspaceAlias[],
  selectedAlias?: WorkspaceAlias
): HTMLSelectElement {
  const select = document.createElement('select');
  select.className = 'gca-alias-select';
  select.dataset.testid = 'gca-alias-select';

  if (aliases.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No aliases configured (open extension popup)';
    select.appendChild(opt);
    select.disabled = true;
    return select;
  }

  for (const alias of aliases) {
    const opt = document.createElement('option');
    opt.value = alias.email;
    opt.textContent = alias.label ? `${alias.label} (${alias.email})` : alias.email;
    if (selectedAlias && alias.email === selectedAlias.email) {
      opt.selected = true;
    }
    select.appendChild(opt);
  }

  return select;
}

function detectOrganizerEmail(container: Element): string {
  const explicit = container.getAttribute('data-gca-organizer');
  if (explicit) return explicit.trim();

  const emailNodes = container.querySelectorAll<HTMLElement>('[data-email], [data-hovercard-id]');
  for (const node of emailNodes) {
    const text = (node.textContent ?? '').toLowerCase();
    if (text.includes('organizer')) {
      const email = node.dataset.email ?? node.dataset.hovercardId ?? '';
      if (email.includes('@')) return email.trim();
    }
  }

  return '';
}

function extractEmailsFromContainer(
  container: Element,
  options?: { excludeOrganizer?: boolean; excludeEmails?: string[] }
): string[] {
  const excluded = new Set((options?.excludeEmails ?? []).map(normalizeEmail));
  if (options?.excludeOrganizer) {
    const organizer = detectOrganizerEmail(container);
    if (organizer) excluded.add(normalizeEmail(organizer));
  }

  const emails = new Set<string>();
  const maybeAdd = (raw: string) => {
    const trimmed = normalizeEmail(raw);
    if (trimmed.includes('@') && !excluded.has(trimmed)) {
      emails.add(trimmed);
    }
  };

  const dataList = container.getAttribute('data-gca-attendees');
  if (dataList) {
    for (const part of dataList.split(',')) {
      maybeAdd(part);
    }
  }

  const inputs = container.querySelectorAll<HTMLInputElement>(
    'input[data-gca-field="attendees"], input[aria-label="Guests"], input[aria-label*="guest" i], input[aria-label*="attendee" i]'
  );
  for (const input of inputs) {
    for (const part of input.value.split(/[,;\s]+/)) {
      maybeAdd(part);
    }
  }

  const emailNodes = container.querySelectorAll<HTMLElement>('[data-email], [data-hovercard-id]');
  for (const node of emailNodes) {
    const value = node.dataset.email ?? node.dataset.hovercardId ?? '';
    maybeAdd(value);
  }

  return [...emails];
}

function detectMeetUrlInDom(container: Element): string | undefined {
  const explicit = container.getAttribute('data-gca-meet-url');
  if (explicit?.trim()) return explicit.trim();

  const link = container.querySelector<HTMLAnchorElement>('a[href*="meet.google.com/"]');
  if (link?.href) return link.href;

  const text = container.textContent ?? '';
  const match = text.match(/https?:\/\/meet\.google\.com\/[a-z0-9-]+/i);
  if (match) return match[0];

  const shortMatch = text.match(/\bmeet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}\b/i);
  if (shortMatch) return `https://${shortMatch[0]}`;

  return undefined;
}

function openDryRunPreviewModal(prepared: PreparedImipMessage): void {
  document.querySelector('.gca-preview-backdrop')?.remove();

  const backdrop = document.createElement('div');
  backdrop.className = 'gca-preview-backdrop';
  backdrop.dataset.testid = 'gca-preview-modal';

  const modal = document.createElement('div');
  modal.className = 'gca-preview-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-label', 'Dry-run iMIP preview');

  const header = document.createElement('div');
  header.className = 'gca-preview-header';

  const title = document.createElement('h3');
  title.textContent =
    prepared.method === 'REQUEST'
      ? 'Dry-Run Invite Preview (Nothing Sent)'
      : 'Dry-Run RSVP Preview (Nothing Sent)';

  const closeTop = document.createElement('button');
  closeTop.type = 'button';
  closeTop.className = 'gca-btn';
  closeTop.textContent = 'Close';
  closeTop.addEventListener('click', () => backdrop.remove());

  header.append(title, closeTop);

  const meta = document.createElement('div');
  meta.className = 'gca-preview-meta';
  const rows: Array<[string, string]> = [
    ['From', prepared.from],
    ['To', prepared.to.join(', ')],
    ['Subject', prepared.subject],
    ['Method', `text/calendar; method=${prepared.method}`],
  ];
  for (const [label, value] of rows) {
    const row = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = `${label}: `;
    row.append(strong, document.createTextNode(value));
    meta.appendChild(row);
  }

  const code = document.createElement('pre');
  code.className = 'gca-preview-code';
  code.dataset.testid = 'gca-preview-ics';
  code.textContent = prepared.ics;

  let showingMime = false;

  const actions = document.createElement('div');
  actions.className = 'gca-preview-actions';

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'gca-btn';
  toggleBtn.textContent = 'Show raw MIME';
  toggleBtn.addEventListener('click', () => {
    showingMime = !showingMime;
    code.textContent = showingMime ? prepared.mime : prepared.ics;
    toggleBtn.textContent = showingMime ? 'Show .ics only' : 'Show raw MIME';
  });

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'gca-btn';
  copyBtn.textContent = 'Copy .ics';
  copyBtn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(showingMime ? prepared.mime : prepared.ics);
    copyBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyBtn.textContent = showingMime ? 'Copy MIME' : 'Copy .ics';
    }, 1500);
  });

  const downloadBtn = document.createElement('button');
  downloadBtn.type = 'button';
  downloadBtn.className = 'gca-btn gca-btn-primary';
  downloadBtn.textContent = 'Download .ics';
  downloadBtn.addEventListener('click', () => {
    const blob = new Blob([prepared.ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = prepared.method === 'REQUEST' ? 'invite.ics' : 'reply.ics';
    a.click();
    URL.revokeObjectURL(url);
  });

  actions.append(toggleBtn, copyBtn, downloadBtn);
  modal.append(header, meta, code, actions);
  backdrop.appendChild(modal);

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) backdrop.remove();
  });

  document.body.appendChild(backdrop);
}

function parseGoogleCalendarDateTime(dateStr: string, timeStr: string): string | null {
  const combined = `${dateStr} ${timeStr}`.trim();
  if (!combined) return null;
  const parsed = new Date(combined);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }
  return null;
}

function toExclusiveEndDate(dateStr: string): string {
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) {
    return new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
  }
  parsed.setDate(parsed.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`;
}

function toLocalDateYmd(dateStr: string): string | null {
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`;
}

function readField(container: Element, field: string, fallbackSelectors: string[]): string {
  const explicit = container.querySelector<HTMLElement>(`[data-gca-field="${field}"]`);
  if (explicit) {
    if (explicit instanceof HTMLInputElement || explicit instanceof HTMLTextAreaElement) {
      return explicit.value.trim();
    }
    return (explicit.textContent ?? '').trim();
  }

  for (const selector of fallbackSelectors) {
    const el = container.querySelector<HTMLElement>(selector);
    if (el) {
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        if (el.value.trim()) return el.value.trim();
      } else {
        const text = (el.textContent ?? '').trim();
        if (text) return text;
      }
    }
  }

  return '';
}

function isAllDayChecked(container: Element): boolean {
  const checkbox = container.querySelector<HTMLInputElement>(
    'input[data-gca-field="allDay"], input[type="checkbox"][aria-label="All day"]'
  );
  return Boolean(checkbox?.checked);
}

function readEventStartEnd(container: Element): {
  startIso: string;
  endIso: string;
  allDay: boolean;
  timeZone?: string;
} {
  const allDay = isAllDayChecked(container);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;

  const explicitStart = readField(container, 'start', []);
  const explicitEnd = readField(container, 'end', []);
  if (explicitStart && explicitEnd) {
    return { startIso: explicitStart, endIso: explicitEnd, allDay, timeZone: allDay ? undefined : timeZone };
  }

  const startDate = readField(container, 'startDate', ['input[aria-label="Start date"]']);
  const endDate = readField(container, 'endDate', ['input[aria-label="End date"]']) || startDate;

  if (allDay) {
    const startYmd = toLocalDateYmd(startDate) ?? new Date().toISOString().slice(0, 10);
    const endYmd = toExclusiveEndDate(endDate || startDate);
    return { startIso: startYmd, endIso: endYmd, allDay: true };
  }

  const startTime = readField(container, 'startTime', ['input[aria-label="Start time"]']);
  const endTime = readField(container, 'endTime', ['input[aria-label="End time"]']);

  const parsedStart = parseGoogleCalendarDateTime(startDate, startTime);
  const parsedEnd = parseGoogleCalendarDateTime(endDate, endTime);

  return {
    startIso: parsedStart ?? new Date(Date.now() + 3600_000).toISOString(),
    endIso: parsedEnd ?? new Date(Date.now() + 7200_000).toISOString(),
    allDay: false,
    timeZone,
  };
}

function readRecurrenceRules(container: Element, startIso: string): string[] | undefined {
  const recurrenceText = readField(container, 'recurrence', [
    '[role="combobox"][aria-label="Recurrence"]',
  ]);
  if (!recurrenceText) return undefined;
  const rule = parseGoogleCalendarRecurrence(recurrenceText, new Date(startIso));
  return rule ? [rule] : undefined;
}

async function injectInviteBar(
  container: Element,
  settings: AliasSettings,
  mountAnchor?: Element
): Promise<void> {
  if (container.hasAttribute(INJECTED_ATTR)) return;
  container.setAttribute(INJECTED_ATTR, 'invite');

  const decodedEdit = extractEventFromEditUrl(location.href);
  const existingMeta = decodedEdit
    ? await fetchEventMeta(decodedEdit.calendarId, decodedEdit.eventId)
    : null;

  const rememberedAlias = existingMeta?.aliasEmail
    ? settings.aliases.find((a) => normalizeEmail(a.email) === normalizeEmail(existingMeta.aliasEmail))
    : undefined;

  const bar = document.createElement('div');
  bar.className = 'gca-alias-bar';
  bar.dataset.testid = 'gca-invite-bar';

  const label = document.createElement('span');
  label.className = 'gca-alias-label';
  label.textContent = existingMeta ? 'Update invite from:' : 'Send invite from:';

  const selectedAlias = rememberedAlias ?? getDefaultAlias(settings);
  const select = buildAliasSelect(settings.aliases, selectedAlias);

  // Google Meet toggle (auto-checked if a Meet link is already present on the form or saved event)
  const detectedMeet = detectMeetUrlInDom(container) ?? existingMeta?.meetUrl;
  const meetLabel = document.createElement('label');
  meetLabel.style.display = 'inline-flex';
  meetLabel.style.alignItems = 'center';
  meetLabel.style.gap = '4px';
  meetLabel.style.cursor = 'pointer';

  const meetCheckbox = document.createElement('input');
  meetCheckbox.type = 'checkbox';
  meetCheckbox.dataset.testid = 'gca-include-meet';
  meetCheckbox.checked = Boolean(detectedMeet);
  meetLabel.append(meetCheckbox, document.createTextNode('Google Meet'));

  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'gca-btn gca-btn-primary';
  sendBtn.dataset.testid = 'gca-send-invite-btn';
  sendBtn.textContent =
    settings.mode === 'gmail-api'
      ? existingMeta
        ? 'Save & send update via alias'
        : 'Save & send invite via alias'
      : 'Send invite via alias';
  sendBtn.disabled = settings.aliases.length === 0;

  const statusEl = document.createElement('div');
  statusEl.className = 'gca-status';
  statusEl.dataset.testid = 'gca-status';

  sendBtn.addEventListener('click', async () => {
    const chosenEmail = select.value;
    const senderName = getSenderDisplayName(settings);
    const summary =
      readField(container, 'summary', [
        'input[aria-label="Title"]',
        'input[aria-label*="title" i]',
        'input[placeholder*="title" i]',
      ]) || 'Untitled Event';
    const { startIso, endIso, allDay, timeZone } = readEventStartEnd(container);
    const recurrence = readRecurrenceRules(container, startIso);
    const locationText =
      readField(container, 'location', [
        'input[aria-label="Add location"]',
        'input[aria-label*="location" i]',
      ]) || undefined;
    const description =
      readField(container, 'description', [
        '[role="textbox"][aria-label="Description"]',
        'textarea[aria-label*="description" i]',
      ]) || undefined;
    const attendees = extractEmailsFromContainer(container, {
      excludeOrganizer: true,
      excludeEmails: [chosenEmail],
    });
    const currentMeetUrl = detectMeetUrlInDom(container) ?? existingMeta?.meetUrl;

    if (attendees.length === 0) {
      statusEl.classList.add('gca-error');
      statusEl.textContent = 'Add at least one guest email before sending via alias.';
      return;
    }

    sendBtn.disabled = true;
    statusEl.classList.remove('gca-error');
    statusEl.textContent =
      settings.mode === 'gmail-api' ? 'Saving event silently & sending via alias...' : 'Preparing preview...';

    try {
      const response = await sendMessage({
        type: 'SEND_INVITE',
        calendarId: decodedEdit?.calendarId,
        existingEventId: decodedEdit?.eventId,
        createMeet: meetCheckbox.checked,
        saveToCalendar: settings.mode === 'gmail-api',
        payload: {
          uid:
            existingMeta?.iCalUID ??
            container.getAttribute('data-gca-uid') ??
            `${crypto.randomUUID()}@google-calendar-alias`,
          summary,
          description,
          location: locationText,
          startIso,
          endIso,
          allDay,
          timeZone,
          recurrence,
          meetUrl: meetCheckbox.checked ? currentMeetUrl : undefined,
          meetDialIn: meetCheckbox.checked ? existingMeta?.meetDialIn : undefined,
          organizerEmail: chosenEmail,
          organizerName: senderName,
          attendees,
        },
      });

      if (response.ok && 'prepared' in response) {
        statusEl.classList.remove('gca-error');
        const meetNote = response.meetUrl ? ` · Meet: ${response.meetUrl}` : '';
        statusEl.textContent =
          response.mode === 'dry-run'
            ? `Dry-run invite prepared from ${response.prepared.from} to ${response.prepared.to.join(', ')}${meetNote}`
            : `Saved & sent from ${response.prepared.from} to ${response.prepared.to.join(', ')}${meetNote}`;
        if (response.mode === 'dry-run') {
          openDryRunPreviewModal(response.prepared);
        }
      } else if (!response.ok) {
        statusEl.classList.add('gca-error');
        statusEl.textContent = `Error: ${response.error}`;
      }
    } finally {
      sendBtn.disabled = false;
    }
  });

  bar.append(label, select, meetLabel, sendBtn, statusEl);
  if (mountAnchor && mountAnchor.parentElement) {
    mountAnchor.parentElement.insertAdjacentElement('afterend', bar);
  } else {
    container.appendChild(bar);
  }
}

function injectRsvpBar(container: Element, settings: AliasSettings): void {
  if (container.hasAttribute(INJECTED_ATTR)) return;
  container.setAttribute(INJECTED_ATTR, 'rsvp');

  const attendees = extractEmailsFromContainer(container);
  const matchedAlias = matchAliasFromAttendees(settings, attendees) ?? getDefaultAlias(settings);

  const bar = document.createElement('div');
  bar.className = 'gca-alias-bar';
  bar.dataset.testid = 'gca-rsvp-bar';

  const label = document.createElement('span');
  label.className = 'gca-alias-label';
  label.textContent = 'RSVP from:';

  const select = buildAliasSelect(settings.aliases, matchedAlias);
  const statusEl = document.createElement('div');
  statusEl.className = 'gca-status';
  statusEl.dataset.testid = 'gca-rsvp-status';

  const buttons: Array<{ status: RsvpStatus; label: string; testId: string }> = [
    { status: 'ACCEPTED', label: 'Yes (alias)', testId: 'gca-rsvp-accepted' },
    { status: 'TENTATIVE', label: 'Maybe (alias)', testId: 'gca-rsvp-tentative' },
    { status: 'DECLINED', label: 'No (alias)', testId: 'gca-rsvp-declined' },
  ];

  bar.append(label, select);

  for (const btnSpec of buttons) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gca-btn';
    btn.dataset.testid = btnSpec.testId;
    btn.textContent = btnSpec.label;
    btn.disabled = settings.aliases.length === 0;

    btn.addEventListener('click', async () => {
      const chosenEmail = select.value;
      const senderName = getSenderDisplayName(settings);
      const organizerEmail = detectOrganizerEmail(container);
      const summary =
        container.getAttribute('data-gca-summary') ??
        container.querySelector('#rAECCd, [role="heading"]')?.textContent?.trim() ??
        'Calendar Event';
      const uid =
        container.getAttribute('data-gca-uid') ?? `${crypto.randomUUID()}@google-calendar-alias`;
      const startIso = container.getAttribute('data-gca-start') ?? new Date().toISOString();
      const endIso =
        container.getAttribute('data-gca-end') ?? new Date(Date.now() + 3600_000).toISOString();

      if (!organizerEmail) {
        statusEl.classList.add('gca-error');
        statusEl.textContent = 'Organizer email could not be detected on this event.';
        return;
      }

      const response = await sendMessage({
        type: 'SEND_RSVP',
        payload: {
          uid,
          summary,
          startIso,
          endIso,
          organizerEmail,
          attendeeEmail: chosenEmail,
          attendeeName: senderName,
          status: btnSpec.status,
        },
      });

      if (response.ok && 'prepared' in response) {
        statusEl.classList.remove('gca-error');
        statusEl.textContent =
          response.mode === 'dry-run'
            ? `Dry-run RSVP (${btnSpec.status}) prepared from ${response.prepared.from} to ${organizerEmail}`
            : `RSVP (${btnSpec.status}) sent from ${response.prepared.from}`;
        if (response.mode === 'dry-run') {
          openDryRunPreviewModal(response.prepared);
        }
      } else if (!response.ok) {
        statusEl.classList.add('gca-error');
        statusEl.textContent = `Error: ${response.error}`;
      }
    });

    bar.appendChild(btn);
  }

  bar.appendChild(statusEl);
  container.appendChild(bar);
}

async function scanAndInject(): Promise<void> {
  const inviteDialogs = Array.from(
    document.querySelectorAll('[data-gca-event-dialog], [role="dialog"][aria-label*="event" i]')
  );

  // Full-page Google Calendar /eventedit view (verified against live calendar.google.com)
  const eventEditTitle = document.querySelector('input[aria-label="Title"]');
  const eventEditGuests = document.querySelector('input[aria-label="Guests"]');
  const eventEditContainer =
    eventEditTitle && eventEditGuests
      ? (eventEditTitle.closest('main, [role="main"]') ?? document.body)
      : null;

  // Event detail popovers containing Google Calendar's Respond Yes/No/Maybe buttons
  const rsvpContainers = new Set<Element>(document.querySelectorAll('[data-gca-rsvp-container]'));
  for (const dialog of document.querySelectorAll('[role="dialog"]')) {
    if (dialog.querySelector('button[aria-label="Respond Yes"], [aria-label="Respond Yes"]')) {
      rsvpContainers.add(dialog);
    }
  }

  if (inviteDialogs.length === 0 && !eventEditContainer && rsvpContainers.size === 0) {
    return;
  }

  const settings = await fetchSettings();
  for (const dialog of inviteDialogs) {
    await injectInviteBar(dialog, settings);
  }
  if (eventEditContainer && !inviteDialogs.includes(eventEditContainer)) {
    const saveBtn = eventEditContainer.querySelector('button[aria-label="Save"]') ?? undefined;
    await injectInviteBar(eventEditContainer, settings, saveBtn);
  }
  for (const container of rsvpContainers) {
    injectRsvpBar(container, settings);
  }
}

const observer = new MutationObserver(() => {
  void scanAndInject();
});

observer.observe(document.documentElement, {
  childList: true,
  subtree: true,
});

void scanAndInject();
