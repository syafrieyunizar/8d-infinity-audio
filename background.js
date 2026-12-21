/* 8D Infinity Audio: service worker. Keeps the toolbar icon in step with the
 * on/off setting and handles the Alt+8 shortcut. */
importScripts('src/shared.js');
const { STORAGE_KEY, DEFAULTS, clampSettings } = self.I8D;

async function getSettings() {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  return clampSettings(res[STORAGE_KEY] || {});
}

async function paint(enabled) {
  const sizes = [16, 32];
  const path = {};
  for (const s of sizes) path[s] = `icons/icon${enabled ? '' : '-off'}-${s}.png`;
  await chrome.action.setIcon({ path });
  await chrome.action.setBadgeText({ text: enabled ? '8D' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#ffffff' });
  if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#030303' });
  await chrome.action.setTitle({ title: `8D Infinity Audio: ${enabled ? 'on' : 'off'} (Alt+8)` });
}

chrome.runtime.onInstalled.addListener(async () => {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  if (!res[STORAGE_KEY]) await chrome.storage.local.set({ [STORAGE_KEY]: Object.assign({}, DEFAULTS) });
  paint((await getSettings()).enabled);
});

chrome.runtime.onStartup.addListener(async () => paint((await getSettings()).enabled));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEY]) paint(clampSettings(changes[STORAGE_KEY].newValue || {}).enabled);
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-8d') return;
  const s = await getSettings();
  await chrome.storage.local.set({ [STORAGE_KEY]: Object.assign(s, { enabled: !s.enabled }) });
});
