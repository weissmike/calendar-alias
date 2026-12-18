import { test as base, chromium, type BrowserContext } from '@playwright/test';
import { resolve } from 'node:path';

export interface ExtensionFixtures {
  context: BrowserContext;
  extensionId: string;
}

const extensionPath = resolve(import.meta.dirname, '..', 'dist');

export const test = base.extend<ExtensionFixtures>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use, testInfo) => {
    const isHeaded = testInfo.project.use.headless === false;
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: !isHeaded,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
      ],
    });
    await use(context);
    await context.close();
  },

  extensionId: async ({ context }, use) => {
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker');
    }
    const extensionId = serviceWorker.url().split('/')[2];
    await use(extensionId);
  },
});

export const expect = test.expect;
