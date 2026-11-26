// Settings kept in userData/config.json. API keys are encrypted with Windows DPAPI via safeStorage.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const file = () => path.join(app.getPath('userData'), 'config.json');

const defaults = {
  overrides: {},   // app id -> manual path
  custom: [],      // { id, name, path }
  icons: {},       // id -> image file the user picked
  seen: null,      // ids installed at the last scan (null = never scanned)
  newIds: [],      // ids to show the 新 badge for
  keys: {},        // provider -> base64 ciphertext
  hotkey: 'Control+Alt+Space',
};

let data = null;

function load() {
  if (data) return data;
  try {
    data = { ...defaults, ...JSON.parse(fs.readFileSync(file(), 'utf8')) };
  } catch {
    data = { ...defaults };
  }
  return data;
}

function save() {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = file() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file());
}

function get() { return load(); }
function update(fn) { load(); fn(data); save(); return data; }

function setKey(provider, key) {
  update((d) => {
    if (!key) delete d.keys[provider];
    else d.keys[provider] = safeStorage.encryptString(key).toString('base64');
  });
}
function getKey(provider) {
  const enc = load().keys[provider];
  if (!enc) return null;
  try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { return null; }
}
function hasKey(provider) { return Boolean(load().keys[provider]); }

module.exports = { get, update, setKey, getKey, hasKey };
