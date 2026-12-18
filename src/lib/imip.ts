import { normalizeEmail } from './aliases.js';

export type RsvpStatus = 'ACCEPTED' | 'DECLINED' | 'TENTATIVE';

export interface InvitePayload {
  uid: string;
  summary: string;
  description?: string;
  location?: string;
  startIso: string;
  endIso: string;
  allDay?: boolean;
  timeZone?: string;
  recurrence?: string[];
  meetUrl?: string;
  meetDialIn?: string;
  organizerEmail: string;
  organizerName?: string;
  attendees: string[];
  sequence?: number;
  method?: 'REQUEST' | 'CANCEL';
  dtStampIso?: string;
}

export interface RsvpPayload {
  uid: string;
  summary: string;
  startIso: string;
  endIso: string;
  organizerEmail: string;
  attendeeEmail: string;
  attendeeName?: string;
  status: RsvpStatus;
  comment?: string;
  sequence?: number;
  dtStampIso?: string;
}

export interface PreparedImipMessage {
  method: 'REQUEST' | 'REPLY' | 'CANCEL';
  from: string;
  to: string[];
  subject: string;
  ics: string;
  mime: string;
  gmailRawBase64Url: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatUtcIcsDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ISO date: ${iso}`);
  }
  return (
    `${date.getUTCFullYear()}` +
    `${pad2(date.getUTCMonth() + 1)}` +
    `${pad2(date.getUTCDate())}T` +
    `${pad2(date.getUTCHours())}` +
    `${pad2(date.getUTCMinutes())}` +
    `${pad2(date.getUTCSeconds())}Z`
  );
}

function formatLocalIcsDateInTimeZone(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ISO date: ${iso}`);
  }
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const map = new Map(formatter.formatToParts(date).map((p) => [p.type, p.value]));
  const hour = map.get('hour') === '24' ? '00' : (map.get('hour') ?? '00');
  return `${map.get('year')}${map.get('month')}${map.get('day')}T${hour}${map.get('minute')}${map.get('second')}`;
}

function formatDateOnly(isoOrDate: string): string {
  const dateOnlyMatch = isoOrDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    return `${dateOnlyMatch[1]}${dateOnlyMatch[2]}${dateOnlyMatch[3]}`;
  }
  const date = new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date: ${isoOrDate}`);
  }
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}`;
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function escapeIcsParam(value: string): string {
  return value.replace(/["\r\n]/g, '').trim();
}

function formatAddress(email: string, displayName?: string): string {
  const cleanEmail = normalizeEmail(email);
  const cleanName = (displayName ?? '').replace(/["\r\n]/g, '').trim();
  return cleanName ? `"${cleanName}" <${cleanEmail}>` : cleanEmail;
}

function base64EncodeUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function toBase64Url(input: string): string {
  return base64EncodeUtf8(input)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function buildDescriptionWithMeet(payload: InvitePayload): string | undefined {
  const sections: string[] = [];
  if (payload.description?.trim()) {
    sections.push(payload.description.trim());
  }
  if (payload.meetUrl?.trim()) {
    const meetLines = [`Join with Google Meet: ${payload.meetUrl.trim()}`];
    if (payload.meetDialIn?.trim()) {
      meetLines.push(payload.meetDialIn.trim());
    }
    sections.push(meetLines.join('\n'));
  }
  return sections.length > 0 ? sections.join('\n\n') : undefined;
}

export function buildInviteIcs(payload: InvitePayload): string {
  const method = payload.method ?? 'REQUEST';
  const dtStamp = formatUtcIcsDate(payload.dtStampIso ?? new Date().toISOString());
  const organizerEmail = normalizeEmail(payload.organizerEmail);
  const organizerCn = payload.organizerName ? `;CN="${escapeIcsParam(payload.organizerName)}"` : '';

  const dtStartLine = payload.allDay
    ? `DTSTART;VALUE=DATE:${formatDateOnly(payload.startIso)}`
    : payload.timeZone
      ? `DTSTART;TZID=${escapeIcsParam(payload.timeZone)}:${formatLocalIcsDateInTimeZone(payload.startIso, payload.timeZone)}`
      : `DTSTART:${formatUtcIcsDate(payload.startIso)}`;

  const dtEndLine = payload.allDay
    ? `DTEND;VALUE=DATE:${formatDateOnly(payload.endIso)}`
    : payload.timeZone
      ? `DTEND;TZID=${escapeIcsParam(payload.timeZone)}:${formatLocalIcsDateInTimeZone(payload.endIso, payload.timeZone)}`
      : `DTEND:${formatUtcIcsDate(payload.endIso)}`;

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'PRODID:-//Google Calendar Alias Extension//EN',
    'VERSION:2.0',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    'BEGIN:VEVENT',
    `UID:${payload.uid}`,
    `DTSTAMP:${dtStamp}`,
    dtStartLine,
    dtEndLine,
    `SEQUENCE:${payload.sequence ?? 0}`,
    `SUMMARY:${escapeIcsText(payload.summary)}`,
    `ORGANIZER${organizerCn}:mailto:${organizerEmail}`,
  ];

  if (payload.recurrence && payload.recurrence.length > 0) {
    for (const rule of payload.recurrence) {
      const cleaned = rule.trim();
      if (cleaned) {
        lines.push(/^(RRULE|EXDATE|RDATE):/i.test(cleaned) ? cleaned : `RRULE:${cleaned}`);
      }
    }
  }

  const fullDescription = buildDescriptionWithMeet(payload);
  if (fullDescription) {
    lines.push(`DESCRIPTION:${escapeIcsText(fullDescription)}`);
  }

  const effectiveLocation = payload.location?.trim() || payload.meetUrl?.trim();
  if (effectiveLocation) {
    lines.push(`LOCATION:${escapeIcsText(effectiveLocation)}`);
  }

  if (payload.meetUrl?.trim()) {
    lines.push(`X-GOOGLE-CONFERENCE:${payload.meetUrl.trim()}`);
  }

  for (const rawAttendee of payload.attendees) {
    const attendee = normalizeEmail(rawAttendee);
    if (!attendee) continue;
    lines.push(
      `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${attendee}`
    );
  }

  lines.push(
    `STATUS:${method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR'
  );
  return `${lines.join('\r\n')}\r\n`;
}

export function buildRsvpIcs(payload: RsvpPayload): string {
  const dtStamp = formatUtcIcsDate(payload.dtStampIso ?? new Date().toISOString());
  const dtStart = formatUtcIcsDate(payload.startIso);
  const dtEnd = formatUtcIcsDate(payload.endIso);
  const organizerEmail = normalizeEmail(payload.organizerEmail);
  const attendeeEmail = normalizeEmail(payload.attendeeEmail);
  const attendeeCn = payload.attendeeName ? `;CN="${escapeIcsParam(payload.attendeeName)}"` : '';

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'PRODID:-//Google Calendar Alias Extension//EN',
    'VERSION:2.0',
    'CALSCALE:GREGORIAN',
    'METHOD:REPLY',
    'BEGIN:VEVENT',
    `UID:${payload.uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SEQUENCE:${payload.sequence ?? 0}`,
    `SUMMARY:${escapeIcsText(payload.summary)}`,
    `ORGANIZER:mailto:${organizerEmail}`,
    `ATTENDEE;PARTSTAT=${payload.status}${attendeeCn}:mailto:${attendeeEmail}`,
  ];

  if (payload.comment) {
    lines.push(`COMMENT:${escapeIcsText(payload.comment)}`);
  }

  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export function buildImipMime(params: {
  method: 'REQUEST' | 'REPLY' | 'CANCEL';
  from: string;
  to: string[];
  subject: string;
  plainBody: string;
  ics: string;
  boundary?: string;
}): string {
  const boundary = params.boundary ?? `gca_${Date.now().toString(36)}`;
  const filename =
    params.method === 'REQUEST'
      ? 'invite.ics'
      : params.method === 'CANCEL'
        ? 'cancel.ics'
        : 'reply.ics';
  const icsBase64 = base64EncodeUtf8(params.ics);

  const lines = [
    `From: ${params.from}`,
    `To: ${params.to.join(', ')}`,
    `Subject: ${params.subject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 7bit',
    '',
    params.plainBody,
    '',
    `--${boundary}`,
    `Content-Type: text/calendar; charset="UTF-8"; method=${params.method}`,
    'Content-Transfer-Encoding: 7bit',
    '',
    params.ics.trimEnd(),
    '',
    `--${boundary}`,
    `Content-Type: application/ics; name="${filename}"`,
    `Content-Disposition: attachment; filename="${filename}"`,
    'Content-Transfer-Encoding: base64',
    '',
    icsBase64,
    '',
    `--${boundary}--`,
  ];

  return `${lines.join('\r\n')}\r\n`;
}

export function prepareInviteMessage(payload: InvitePayload): PreparedImipMessage {
  const method = payload.method ?? 'REQUEST';
  const ics = buildInviteIcs(payload);
  const from = formatAddress(payload.organizerEmail, payload.organizerName);
  const to = payload.attendees.map(normalizeEmail).filter(Boolean);
  const prefix =
    method === 'CANCEL'
      ? 'Cancelled'
      : (payload.sequence ?? 0) > 0
        ? 'Updated invitation'
        : 'Invitation';
  const subject = `${prefix}: ${payload.summary}`;
  const fullDescription = buildDescriptionWithMeet(payload);
  const plainBody = [
    `${prefix}: ${payload.summary}`,
    payload.allDay
      ? `Date: ${formatDateOnly(payload.startIso)} (All day)`
      : `Start: ${payload.startIso}${payload.timeZone ? ` (${payload.timeZone})` : ''}`,
    payload.allDay ? '' : `End: ${payload.endIso}`,
    payload.recurrence?.length ? `Repeats: ${payload.recurrence.join(', ')}` : '',
    payload.location ? `Location: ${payload.location}` : '',
    payload.meetUrl ? `Google Meet: ${payload.meetUrl}` : '',
    fullDescription ? `\n${fullDescription}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const mime = buildImipMime({
    method,
    from,
    to,
    subject,
    plainBody,
    ics,
  });

  return {
    method,
    from,
    to,
    subject,
    ics,
    mime,
    gmailRawBase64Url: toBase64Url(mime),
  };
}

export function prepareRsvpMessage(payload: RsvpPayload): PreparedImipMessage {
  const ics = buildRsvpIcs(payload);
  const from = formatAddress(payload.attendeeEmail, payload.attendeeName);
  const to = [normalizeEmail(payload.organizerEmail)];
  const statusLabel =
    payload.status === 'ACCEPTED'
      ? 'Accepted'
      : payload.status === 'DECLINED'
        ? 'Declined'
        : 'Tentative';
  const subject = `${statusLabel}: ${payload.summary}`;
  const plainBody = [
    `${from} responded ${statusLabel} to: ${payload.summary}`,
    payload.comment ? `Note: ${payload.comment}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const mime = buildImipMime({
    method: 'REPLY',
    from,
    to,
    subject,
    plainBody,
    ics,
  });

  return {
    method: 'REPLY',
    from,
    to,
    subject,
    ics,
    mime,
    gmailRawBase64Url: toBase64Url(mime),
  };
}
