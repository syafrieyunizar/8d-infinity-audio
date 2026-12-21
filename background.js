/* 8D Infinity Audio: service worker. Opens the side panel from the toolbar
 * icon, keeps the icon in step with the on/off setting and handles the shortcuts. */
importScripts('src/shared.js');
const { STORAGE_KEY, DEFAULTS, clampSettings } = self.I8D;

// Clicking the toolbar icon opens the side panel (there is no popup).
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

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
  await chrome.action.setBadgeBackgroundColor({ color: '#202020' });
  if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  await chrome.action.setTitle({ title: `8D Infinity Audio: ${enabled ? 'on' : 'off'} (Alt+Shift+8)` });
}

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') });
  const res = await chrome.storage.local.get(STORAGE_KEY);
  if (!res[STORAGE_KEY]) await chrome.storage.local.set({ [STORAGE_KEY]: Object.assign({}, DEFAULTS) });
  await chrome.storage.local.remove('memory');   // per-song memory was removed in 1.3.0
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
