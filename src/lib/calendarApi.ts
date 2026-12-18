import type { InvitePayload } from './imip.js';

export interface DecodedCalendarEventId {
  eventId: string;
  calendarId: string;
}

export interface GoogleCalendarEventResource {
  id: string;
  iCalUID?: string;
  sequence?: number;
  summary?: string;
  description?: string;
  location?: string;
  hangoutLink?: string;
  recurrence?: string[];
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  conferenceData?: {
    entryPoints?: Array<{
      entryPointType?: string;
      uri?: string;
      label?: string;
      pin?: string;
    }>;
  };
  extendedProperties?: {
    private?: Record<string, string>;
  };
}

export function decodeGoogleCalendarEventToken(token: string): DecodedCalendarEventId | null {
  const cleaned = token.trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!cleaned) return null;
  const padded = cleaned + '='.repeat((4 - (cleaned.length % 4)) % 4);
  try {
    const decoded = atob(padded);
    const spaceIdx = decoded.indexOf(' ');
    if (spaceIdx <= 0) return null;
    const eventId = decoded.slice(0, spaceIdx).trim();
    const calendarId = decoded.slice(spaceIdx + 1).trim();
    if (!eventId || !calendarId) return null;
    return { eventId, calendarId };
  } catch {
    return null;
  }
}

export function extractEventFromEditUrl(url: string): DecodedCalendarEventId | null {
  const match = url.match(/\/eventedit\/([A-Za-z0-9_-]+)/);
  if (!match) return null;
  return decodeGoogleCalendarEventToken(match[1]);
}

export function extractMeetDetails(event: GoogleCalendarEventResource): {
  meetUrl?: string;
  meetDialIn?: string;
} {
  const entryPoints = event.conferenceData?.entryPoints ?? [];
  const video = entryPoints.find((e) => e.entryPointType === 'video' && e.uri);
  const phone = entryPoints.find((e) => e.entryPointType === 'phone' && e.label);

  const meetUrl = video?.uri ?? event.hangoutLink;
  const meetDialIn = phone?.label
    ? `Or dial: ${phone.label}${phone.pin ? ` PIN: ${phone.pin}#` : ''}`
    : undefined;

  return { meetUrl, meetDialIn };
}

function toAllDayDate(isoOrDate: string): string {
  const match = isoOrDate.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const d = new Date(isoOrDate);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export async function getCalendarEvent(
  token: string,
  calendarId: string,
  eventId: string
): Promise<GoogleCalendarEventResource | null> {
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Calendar API fetch failed (${response.status}): ${body}`);
  }
  return (await response.json()) as GoogleCalendarEventResource;
}

export async function upsertCalendarEventSilently(params: {
  token: string;
  calendarId?: string;
  existingEventId?: string;
  payload: InvitePayload;
  createMeet?: boolean;
}): Promise<GoogleCalendarEventResource> {
  const calendarId = params.calendarId || 'primary';
  const { payload } = params;

  const body: Record<string, unknown> = {
    summary: payload.summary,
    description: payload.description ?? '',
    location: payload.location ?? '',
    start: payload.allDay
      ? { date: toAllDayDate(payload.startIso) }
      : {
          dateTime: payload.startIso,
          ...(payload.timeZone ? { timeZone: payload.timeZone } : {}),
        },
    end: payload.allDay
      ? { date: toAllDayDate(payload.endIso) }
      : {
          dateTime: payload.endIso,
          ...(payload.timeZone ? { timeZone: payload.timeZone } : {}),
        },
    attendees: payload.attendees.map((email) => ({ email })),
    extendedProperties: {
      private: {
        gcaAlias: payload.organizerEmail,
      },
    },
  };

  if (payload.recurrence && payload.recurrence.length > 0) {
    body.recurrence = payload.recurrence;
  }

  if (params.createMeet && !payload.meetUrl) {
    body.conferenceData = {
      createRequest: {
        requestId: `gca-${crypto.randomUUID()}`,
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    };
  }

  const isUpdate = Boolean(params.existingEventId);
  const endpoint = isUpdate
    ? `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(params.existingEventId!)}?sendUpdates=none&conferenceDataVersion=1`
    : `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?sendUpdates=none&conferenceDataVersion=1`;

  const response = await fetch(endpoint, {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${params.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Calendar API save failed (${response.status}): ${text}`);
  }

  return (await response.json()) as GoogleCalendarEventResource;
}
