import { loadSettings, saveSettings, upsertAlias } from '../lib/aliases.js';
import {
  extractMeetDetails,
  getCalendarEvent,
  upsertCalendarEventSilently,
} from '../lib/calendarApi.js';
import {
  prepareInviteMessage,
  prepareRsvpMessage,
  type InvitePayload,
  type PreparedImipMessage,
} from '../lib/imip.js';
import type { ExtensionMessage, ExtensionResponse, StoredEventMeta } from '../lib/messages.js';

export const LAST_PREPARED_KEY = 'gca_last_prepared';
export const EVENT_META_KEY = 'gca_event_meta_v1';

async function loadEventMetaMap(): Promise<Record<string, StoredEventMeta>> {
  const stored = await chrome.storage.local.get(EVENT_META_KEY);
  const map = stored[EVENT_META_KEY] as Record<string, StoredEventMeta> | undefined;
  return map && typeof map === 'object' ? map : {};
}

async function saveEventMeta(eventId: string, meta: StoredEventMeta): Promise<void> {
  const map = await loadEventMetaMap();
  map[eventId] = meta;
  await chrome.storage.local.set({ [EVENT_META_KEY]: map });
}

async function getOAuthToken(interactive = true): Promise<string> {
  const manifest = chrome.runtime.getManifest();
  if (!manifest.oauth2?.client_id) {
    throw new Error(
      'Google API OAuth is not configured yet (missing oauth2.client_id in manifest.json).'
    );
  }
  const tokenResult = await chrome.identity.getAuthToken({ interactive });
  const token = tokenResult.token;
  if (!token) {
    throw new Error('Could not obtain Google OAuth token.');
  }
  return token;
}

async function sendViaGmailApi(prepared: PreparedImipMessage, token: string): Promise<string> {
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw: prepared.gmailRawBase64Url }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Gmail API send failed (${response.status}): ${body}`);
  }

  const json = (await response.json()) as { id?: string };
  return json.id ?? '';
}

interface GmailSendAsEntry {
  sendAsEmail?: string;
  displayName?: string;
  isPrimary?: boolean;
  verificationStatus?: string;
}

async function syncAliasesFromGmail(): Promise<{ syncedCount: number }> {
  const token = await getOAuthToken(true);
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Gmail sendAs fetch failed (${response.status}): ${body}`);
  }

  const json = (await response.json()) as { sendAs?: GmailSendAsEntry[] };
  const entries = json.sendAs ?? [];
  let settings = await loadSettings();
  let syncedCount = 0;

  for (const entry of entries) {
    if (!entry.sendAsEmail) continue;
    if (entry.isPrimary) {
      if (!settings.senderName && entry.displayName) {
        settings = { ...settings, senderName: entry.displayName.trim() };
      }
      continue;
    }
    if (entry.verificationStatus && entry.verificationStatus !== 'accepted') {
      continue;
    }
    settings = upsertAlias(settings, {
      email: entry.sendAsEmail,
      label: entry.displayName || entry.sendAsEmail.split('@')[1] || '',
    });
    syncedCount += 1;
  }

  await saveSettings(settings);
  return { syncedCount };
}

async function resolveEventMeta(
  calendarId: string,
  eventId: string
): Promise<StoredEventMeta | null> {
  const localMap = await loadEventMetaMap();
  const cached = localMap[eventId] ?? null;

  const settings = await loadSettings();
  if (settings.mode !== 'gmail-api') {
    return cached;
  }

  try {
    const token = await getOAuthToken(false);
    const remote = await getCalendarEvent(token, calendarId, eventId);
    if (!remote) return cached;
    const remoteAlias = remote.extendedProperties?.private?.gcaAlias;
    const { meetUrl, meetDialIn } = extractMeetDetails(remote);
    if (!remoteAlias && !cached) {
      return null;
    }
    const merged: StoredEventMeta = {
      aliasEmail: remoteAlias ?? cached?.aliasEmail ?? '',
      iCalUID: remote.iCalUID ?? cached?.iCalUID,
      sequence: Math.max(remote.sequence ?? 0, cached?.sequence ?? 0),
      meetUrl: meetUrl ?? cached?.meetUrl,
      meetDialIn: meetDialIn ?? cached?.meetDialIn,
    };
    if (merged.aliasEmail) {
      await saveEventMeta(eventId, merged);
    }
    return merged;
  } catch {
    return cached;
  }
}

async function handleMessage(message: ExtensionMessage): Promise<ExtensionResponse> {
  switch (message.type) {
    case 'GET_SETTINGS': {
      const settings = await loadSettings();
      return { ok: true, settings };
    }
    case 'SAVE_SETTINGS': {
      const settings = await saveSettings(message.settings);
      return { ok: true, settings };
    }
    case 'SYNC_GMAIL_ALIASES': {
      const { syncedCount } = await syncAliasesFromGmail();
      const settings = await loadSettings();
      return { ok: true, settings, syncedCount };
    }
    case 'GET_EVENT_META': {
      const eventMeta = await resolveEventMeta(message.calendarId, message.eventId);
      return { ok: true, eventMeta };
    }
    case 'SEND_INVITE': {
      const settings = await loadSettings();
      let payload: InvitePayload = { ...message.payload };
      let calendarEventId = message.existingEventId;

      if (message.existingEventId) {
        const localMap = await loadEventMetaMap();
        const prev = localMap[message.existingEventId];
        if (prev) {
          payload.uid = prev.iCalUID ?? payload.uid;
          payload.sequence = (prev.sequence ?? 0) + 1;
          payload.meetUrl = payload.meetUrl ?? prev.meetUrl;
          payload.meetDialIn = payload.meetDialIn ?? prev.meetDialIn;
        }
      }

      if (settings.mode === 'gmail-api') {
        const token = await getOAuthToken(true);
        if (message.saveToCalendar !== false) {
          const savedEvent = await upsertCalendarEventSilently({
            token,
            calendarId: message.calendarId,
            existingEventId: message.existingEventId,
            payload,
            createMeet: message.createMeet,
          });
          calendarEventId = savedEvent.id;
          const { meetUrl, meetDialIn } = extractMeetDetails(savedEvent);
          payload = {
            ...payload,
            uid: savedEvent.iCalUID ?? payload.uid,
            sequence: message.existingEventId
              ? Math.max((payload.sequence ?? 0), (savedEvent.sequence ?? 0) + 1)
              : (savedEvent.sequence ?? 0),
            meetUrl: meetUrl ?? payload.meetUrl,
            meetDialIn: meetDialIn ?? payload.meetDialIn,
            recurrence: savedEvent.recurrence ?? payload.recurrence,
          };
        }

        const prepared = prepareInviteMessage(payload);
        await chrome.storage.local.set({ [LAST_PREPARED_KEY]: prepared });
        const gmailMessageId = await sendViaGmailApi(prepared, token);

        if (calendarEventId) {
          await saveEventMeta(calendarEventId, {
            aliasEmail: payload.organizerEmail,
            iCalUID: payload.uid,
            sequence: payload.sequence ?? 0,
            meetUrl: payload.meetUrl,
            meetDialIn: payload.meetDialIn,
          });
        }

        return {
          ok: true,
          mode: 'gmail-api',
          prepared,
          gmailMessageId,
          calendarEventId,
          meetUrl: payload.meetUrl,
        };
      }

      // Dry-run mode: simulate Meet placeholder if requested and persist event->alias mapping
      if (message.createMeet && !payload.meetUrl) {
        payload.meetUrl = 'https://meet.google.com/new-on-save-preview';
      }
      const prepared = prepareInviteMessage(payload);
      await chrome.storage.local.set({ [LAST_PREPARED_KEY]: prepared });
      if (calendarEventId) {
        await saveEventMeta(calendarEventId, {
          aliasEmail: payload.organizerEmail,
          iCalUID: payload.uid,
          sequence: payload.sequence ?? 0,
          meetUrl: payload.meetUrl,
          meetDialIn: payload.meetDialIn,
        });
      }

      return { ok: true, mode: 'dry-run', prepared, calendarEventId, meetUrl: payload.meetUrl };
    }
    case 'SEND_RSVP': {
      const settings = await loadSettings();
      const prepared = prepareRsvpMessage(message.payload);
      await chrome.storage.local.set({ [LAST_PREPARED_KEY]: prepared });

      if (settings.mode === 'gmail-api') {
        const token = await getOAuthToken(true);
        const gmailMessageId = await sendViaGmailApi(prepared, token);
        return { ok: true, mode: 'gmail-api', prepared, gmailMessageId };
      }

      return { ok: true, mode: 'dry-run', prepared };
    }
    default: {
      return { ok: false, error: 'Unknown message type' };
    }
  }
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  handleMessage(message)
    .then(sendResponse)
    .catch((err: unknown) => {
      const errorMessage = err instanceof Error ? err.message : String(err);
      sendResponse({ ok: false, error: errorMessage } satisfies ExtensionResponse);
    });
  return true;
});
