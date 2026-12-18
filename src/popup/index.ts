import {
  loadSettings,
  removeAlias,
  saveSettings,
  setDefaultAlias,
  upsertAlias,
  type AliasSettings,
} from '../lib/aliases.js';

import type { ExtensionResponse } from '../lib/messages.js';

const senderNameInput = document.getElementById('sender-name') as HTMLInputElement;
const modeSelect = document.getElementById('mode-select') as HTMLSelectElement;
const syncGmailBtn = document.getElementById('sync-gmail-btn') as HTMLButtonElement;
const syncStatus = document.getElementById('sync-status') as HTMLParagraphElement;
const aliasForm = document.getElementById('alias-form') as HTMLFormElement;
const aliasEmailInput = document.getElementById('alias-email') as HTMLInputElement;
const aliasNameInput = document.getElementById('alias-name') as HTMLInputElement;
const aliasList = document.getElementById('alias-list') as HTMLUListElement;
const formError = document.getElementById('form-error') as HTMLParagraphElement;

let currentSettings: AliasSettings = { senderName: '', aliases: [], mode: 'dry-run' };

function showError(message: string | null): void {
  if (!message) {
    formError.hidden = true;
    formError.textContent = '';
    return;
  }
  formError.hidden = false;
  formError.textContent = message;
}

function render(): void {
  senderNameInput.value = currentSettings.senderName;
  modeSelect.value = currentSettings.mode;
  aliasList.replaceChildren();

  if (currentSettings.aliases.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-state';
    empty.textContent = 'No Workspace aliases configured yet.';
    aliasList.appendChild(empty);
    return;
  }

  for (const alias of currentSettings.aliases) {
    const item = document.createElement('li');
    item.className = 'alias-item';
    item.dataset.aliasEmail = alias.email;

    const meta = document.createElement('div');
    meta.className = 'alias-meta';

    const emailEl = document.createElement('div');
    emailEl.className = 'alias-email';
    emailEl.textContent = alias.email;
    meta.appendChild(emailEl);

    if (alias.label) {
      const nameEl = document.createElement('div');
      nameEl.className = 'alias-name';
      nameEl.textContent = alias.label;
      meta.appendChild(nameEl);
    }

    const actions = document.createElement('div');
    actions.className = 'alias-actions';

    const defaultBtn = document.createElement('button');
    defaultBtn.type = 'button';
    defaultBtn.textContent = alias.isDefault ? 'Default' : 'Set default';
    defaultBtn.className = alias.isDefault ? 'is-default' : '';
    defaultBtn.dataset.testid = `set-default-${alias.email}`;
    defaultBtn.addEventListener('click', async () => {
      currentSettings = await saveSettings(setDefaultAlias(currentSettings, alias.id));
      render();
    });

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.textContent = 'Remove';
    removeBtn.dataset.testid = `remove-${alias.email}`;
    removeBtn.addEventListener('click', async () => {
      currentSettings = await saveSettings(removeAlias(currentSettings, alias.id));
      render();
    });

    actions.append(defaultBtn, removeBtn);
    item.append(meta, actions);
    aliasList.appendChild(item);
  }
}

senderNameInput.addEventListener('change', async () => {
  currentSettings = await saveSettings({
    ...currentSettings,
    senderName: senderNameInput.value.trim(),
  });
});

modeSelect.addEventListener('change', async () => {
  const mode = modeSelect.value === 'gmail-api' ? 'gmail-api' : 'dry-run';
  currentSettings = await saveSettings({ ...currentSettings, mode });
  render();
});

syncGmailBtn.addEventListener('click', async () => {
  syncStatus.hidden = false;
  syncStatus.style.color = '#6b7280';
  syncStatus.textContent = 'Connecting to Gmail API...';
  const response = (await chrome.runtime.sendMessage({
    type: 'SYNC_GMAIL_ALIASES',
  })) as ExtensionResponse;
  if (response.ok && 'settings' in response) {
    currentSettings = response.settings;
    render();
    syncStatus.style.color = '#137333';
    syncStatus.textContent = `Connected! Synced ${response.syncedCount ?? 0} alias(es) from Gmail.`;
  } else if (!response.ok) {
    syncStatus.style.color = '#b91c1c';
    syncStatus.textContent = response.error;
  }
});

aliasForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(null);
  try {
    currentSettings = await saveSettings(
      upsertAlias(currentSettings, {
        email: aliasEmailInput.value,
        label: aliasNameInput.value,
      })
    );
    aliasEmailInput.value = '';
    aliasNameInput.value = '';
    render();
  } catch (err: unknown) {
    showError(err instanceof Error ? err.message : String(err));
  }
});

async function init(): Promise<void> {
  currentSettings = await loadSettings();
  render();
}

void init();
