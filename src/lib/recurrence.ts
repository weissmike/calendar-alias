const DAY_MAP: Record<string, string> = {
  sunday: 'SU',
  sun: 'SU',
  monday: 'MO',
  mon: 'MO',
  tuesday: 'TU',
  tue: 'TU',
  wednesday: 'WE',
  wed: 'WE',
  thursday: 'TH',
  thu: 'TH',
  friday: 'FR',
  fri: 'FR',
  saturday: 'SA',
  sat: 'SA',
};

const ORDINAL_MAP: Record<string, number> = {
  first: 1,
  '1st': 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  fourth: 4,
  '4th': 4,
  fifth: 5,
  '5th': 5,
  last: -1,
};

function formatUntilUtc(dateStr: string): string | null {
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${parsed.getUTCFullYear()}${pad(parsed.getUTCMonth() + 1)}${pad(parsed.getUTCDate())}T235959Z`;
}

function parseDaysList(text: string): string[] {
  const found: string[] = [];
  for (const [word, code] of Object.entries(DAY_MAP)) {
    const re = new RegExp(`\\b${word}\\b`, 'i');
    if (re.test(text) && !found.includes(code)) {
      found.push(code);
    }
  }
  return found;
}

/**
 * Parses Google Calendar's Recurrence combobox text (standard presets and common
 * custom summaries) into an RFC 5545 RRULE string (e.g. "RRULE:FREQ=WEEKLY;BYDAY=TU,TH").
 * Returns null for "Does not repeat" or unrecognized strings.
 */
export function parseGoogleCalendarRecurrence(text: string, startDate?: Date): string | null {
  const raw = text.trim();
  if (!raw || /^does not repeat$/i.test(raw)) {
    return null;
  }
  if (/^RRULE:/i.test(raw)) {
    return raw.toUpperCase();
  }

  const parts: string[] = [];
  let freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | null = null;
  let interval = 1;

  // Optional end conditions: ", until Mar 1, 2027" or ", 10 times"
  const untilMatch = raw.match(/,\s*until\s+([A-Za-z]+\s+\d{1,2},?\s+\d{4})/i);
  const countMatch = raw.match(/,\s*(\d+)\s+times?\b/i);
  const baseText = raw
    .replace(/,\s*until\s+[A-Za-z]+\s+\d{1,2},?\s+\d{4}/i, '')
    .replace(/,\s*\d+\s+times?\b/i, '')
    .trim();

  if (/^every weekday/i.test(baseText)) {
    freq = 'WEEKLY';
    parts.push('FREQ=WEEKLY', 'BYDAY=MO,TU,WE,TH,FR');
  } else if (/^daily$/i.test(baseText) || /^every\s+(\d+)\s+days?$/i.test(baseText)) {
    freq = 'DAILY';
    const m = baseText.match(/^every\s+(\d+)\s+days?$/i);
    if (m) interval = Number(m[1]);
    parts.push('FREQ=DAILY');
  } else if (/^weekly\b/i.test(baseText) || /^every\s+(\d+)\s+weeks?\b/i.test(baseText)) {
    freq = 'WEEKLY';
    const m = baseText.match(/^every\s+(\d+)\s+weeks?\b/i);
    if (m) interval = Number(m[1]);
    parts.push('FREQ=WEEKLY');
    const days = parseDaysList(baseText);
    if (days.length > 0) {
      parts.push(`BYDAY=${days.join(',')}`);
    }
  } else if (/^monthly\b/i.test(baseText) || /^every\s+(\d+)\s+months?\b/i.test(baseText)) {
    freq = 'MONTHLY';
    const m = baseText.match(/^every\s+(\d+)\s+months?\b/i);
    if (m) interval = Number(m[1]);
    parts.push('FREQ=MONTHLY');

    const dayNumMatch = baseText.match(/\bon\s+day\s+(\d{1,2})\b/i);
    const ordinalMatch = baseText.match(
      /\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last)\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i
    );
    if (dayNumMatch) {
      parts.push(`BYMONTHDAY=${Number(dayNumMatch[1])}`);
    } else if (ordinalMatch) {
      const ord = ORDINAL_MAP[ordinalMatch[1].toLowerCase()];
      const dayCode = DAY_MAP[ordinalMatch[2].toLowerCase()];
      if (ord && dayCode) {
        parts.push(`BYDAY=${ord}${dayCode}`);
      }
    } else if (startDate && !Number.isNaN(startDate.getTime())) {
      parts.push(`BYMONTHDAY=${startDate.getDate()}`);
    }
  } else if (/^(annually|yearly)\b/i.test(baseText) || /^every\s+(\d+)\s+years?\b/i.test(baseText)) {
    freq = 'YEARLY';
    const m = baseText.match(/^every\s+(\d+)\s+years?\b/i);
    if (m) interval = Number(m[1]);
    parts.push('FREQ=YEARLY');
  }

  if (!freq) {
    return null;
  }

  if (interval > 1) {
    parts.push(`INTERVAL=${interval}`);
  }
  if (countMatch) {
    parts.push(`COUNT=${Number(countMatch[1])}`);
  } else if (untilMatch) {
    const until = formatUntilUtc(untilMatch[1]);
    if (until) parts.push(`UNTIL=${until}`);
  }

  return `RRULE:${parts.join(';')}`;
}
