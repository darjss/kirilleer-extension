import browser from "webextension-polyfill";

const ENABLED_KEY = "enabled";

async function getEnabled(): Promise<boolean> {
  const { [ENABLED_KEY]: enabled } = await browser.storage.local.get(ENABLED_KEY);
  return Boolean(enabled);
}

async function setEnabled(value: boolean): Promise<void> {
  await browser.storage.local.set({ [ENABLED_KEY]: value });
}

browser.runtime.onInstalled.addListener(async () => {
  const hasValue = Object.prototype.hasOwnProperty.call(
    await browser.storage.local.get(null),
    ENABLED_KEY
  );
  if (!hasValue) {
    await setEnabled(false);
  }
});

browser.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-enabled") return;
  const current = await getEnabled();
  await setEnabled(!current);
});
