export interface WorkspaceAlias {
  id: string;
  email: string;
  label: string;
  isDefault: boolean;
}

export interface AliasSettings {
  senderName: string;
  aliases: WorkspaceAlias[];
  mode: 'dry-run' | 'gmail-api';
}

export const STORAGE_KEY = 'gca_settings_v1';

export const DEFAULT_SETTINGS: AliasSettings = {
  senderName: '',
  aliases: [],
  mode: 'dry-run',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(normalizeEmail(email));
}

export function upsertAlias(
  settings: AliasSettings,
  input: { email: string; label?: string; isDefault?: boolean }
): AliasSettings {
  const email = normalizeEmail(input.email);
  if (!isValidEmail(email)) {
    throw new Error(`Invalid alias email: ${input.email}`);
  }

  const label = (input.label ?? '').trim();
  const existingIndex = settings.aliases.findIndex((a) => normalizeEmail(a.email) === email);
  const shouldBeDefault = input.isDefault ?? settings.aliases.length === 0;

  const nextAliases = settings.aliases.map((a) => ({
    ...a,
    isDefault: shouldBeDefault ? false : a.isDefault,
  }));

  if (existingIndex >= 0) {
    nextAliases[existingIndex] = {
      ...nextAliases[existingIndex],
      email,
      label: label || nextAliases[existingIndex].label,
      isDefault: shouldBeDefault || nextAliases[existingIndex].isDefault,
    };
  } else {
    nextAliases.push({
      id: crypto.randomUUID(),
      email,
      label,
      isDefault: shouldBeDefault,
    });
  }

  if (!nextAliases.some((a) => a.isDefault) && nextAliases.length > 0) {
    nextAliases[0] = { ...nextAliases[0], isDefault: true };
  }

  return {
    ...settings,
    aliases: nextAliases,
  };
}

export function removeAlias(settings: AliasSettings, aliasId: string): AliasSettings {
  const remaining = settings.aliases.filter((a) => a.id !== aliasId);
  if (remaining.length > 0 && !remaining.some((a) => a.isDefault)) {
    remaining[0] = { ...remaining[0], isDefault: true };
  }
  return {
    ...settings,
    aliases: remaining,
  };
}

export function setDefaultAlias(settings: AliasSettings, aliasId: string): AliasSettings {
  return {
    ...settings,
    aliases: settings.aliases.map((a) => ({
      ...a,
      isDefault: a.id === aliasId,
    })),
  };
}

export function getDefaultAlias(settings: AliasSettings): WorkspaceAlias | undefined {
  return settings.aliases.find((a) => a.isDefault) ?? settings.aliases[0];
}

export function matchAliasFromAttendees(
  settings: AliasSettings,
  attendees: string[]
): WorkspaceAlias | undefined {
  const normalized = new Set(attendees.map(normalizeEmail));
  return settings.aliases.find((a) => normalized.has(normalizeEmail(a.email)));
}

export function getSenderDisplayName(settings: AliasSettings): string | undefined {
  const trimmed = settings.senderName.trim();
  return trimmed || undefined;
}

type StoredAlias = Partial<WorkspaceAlias> & { displayName?: string };

export async function loadSettings(): Promise<AliasSettings> {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const value = stored[STORAGE_KEY] as
    | { senderName?: unknown; mode?: unknown; aliases?: StoredAlias[] }
    | undefined;
  if (!value) {
    return { ...DEFAULT_SETTINGS, aliases: [] };
  }
  const rawAliases: StoredAlias[] = Array.isArray(value.aliases) ? value.aliases : [];
  const aliases: WorkspaceAlias[] = rawAliases
    .filter((a): a is StoredAlias & { email: string } => typeof a?.email === 'string')
    .map((a) => ({
      id: a.id ?? crypto.randomUUID(),
      email: normalizeEmail(a.email),
      label: (a.label ?? a.displayName ?? '').trim(),
      isDefault: Boolean(a.isDefault),
    }));
  return {
    senderName: typeof value.senderName === 'string' ? value.senderName : '',
    aliases,
    mode: value.mode === 'gmail-api' ? 'gmail-api' : 'dry-run',
  };
}

export async function saveSettings(settings: AliasSettings): Promise<AliasSettings> {
  await chrome.storage.local.set({ [STORAGE_KEY]: settings });
  return settings;
}
