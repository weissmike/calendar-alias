import type { AliasSettings } from './aliases.js';
import type { InvitePayload, PreparedImipMessage, RsvpPayload } from './imip.js';

export interface StoredEventMeta {
  aliasEmail: string;
  iCalUID?: string;
  sequence: number;
  meetUrl?: string;
  meetDialIn?: string;
}

export type ExtensionMessage =
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; settings: AliasSettings }
  | { type: 'SYNC_GMAIL_ALIASES' }
  | { type: 'GET_EVENT_META'; calendarId: string; eventId: string }
  | {
      type: 'SEND_INVITE';
      payload: InvitePayload;
      calendarId?: string;
      existingEventId?: string;
      createMeet?: boolean;
      saveToCalendar?: boolean;
    }
  | { type: 'SEND_RSVP'; payload: RsvpPayload };

export type ExtensionResponse =
  | { ok: true; settings: AliasSettings; syncedCount?: number }
  | { ok: true; eventMeta: StoredEventMeta | null }
  | {
      ok: true;
      mode: 'dry-run' | 'gmail-api';
      prepared: PreparedImipMessage;
      gmailMessageId?: string;
      calendarEventId?: string;
      meetUrl?: string;
    }
  | { ok: false; error: string };
