const { Platform } = require("react-native");
const { requireNativeModule } = require("expo-modules-core");

function loadNative() {
  if (Platform.OS !== "android") return null;
  try {
    return requireNativeModule("UniqpaySms");
  } catch {
    return null;
  }
}

const native = loadNative();

async function listRecentSms(limit = 40) {
  if (!native) throw new Error("SMS reading needs the AU-Getway Android build.");
  return native.listRecentSms(limit);
}

function batteryIgnored() {
  if (!native) return false;
  return native.batteryIgnored() === true;
}

function askBattery() {
  if (!native) throw new Error("Battery settings need the AU-Getway Android build.");
  native.askBattery();
}

function batteryLevel() {
  if (!native || typeof native.batteryLevel !== "function") return null;
  const value = Number(native.batteryLevel());
  if (!Number.isInteger(value) || value < 0 || value > 100) return null;
  return value;
}

/** A device ID that survives an uninstall: "aid_" and Android's ID for this app. null when there is none. */
function stableDeviceId() {
  if (!native || typeof native.androidId !== "function") return null;
  let id = "";
  try {
    id = String(native.androidId() || "").trim().toLowerCase();
  } catch {
    return null;
  }
  // The emulator bug value 9774d56d682e549c is shared by many phones, so it is not used.
  if (!/^[0-9a-f]{8,64}$/.test(id) || id === "9774d56d682e549c" || /^0+$/.test(id)) return null;
  return `aid_${id}`;
}

function startKeepAlive(base, token, uid, label) {
  if (!native) return;
  native.startKeepAlive(String(base), String(token), String(uid), String(label || "AU-Getway phone"));
}

function stopKeepAlive() {
  if (!native) return;
  native.stopKeepAlive();
}

function setSmsSync(spec) {
  if (!native) return;
  native.setSmsSync(JSON.stringify(spec || {}));
}

function syncedKeys() {
  if (!native) return [];
  const rows = native.syncedKeys();
  return Array.isArray(rows) ? rows.filter((key) => typeof key === "string") : [];
}

function rememberSynced(keys) {
  if (!native) return;
  native.rememberSynced((keys || []).filter((key) => typeof key === "string").slice(0, 80));
}

function clearSynced() {
  if (!native) return;
  native.clearSynced();
}

module.exports = {
  smsReady: native !== null,
  listRecentSms,
  batteryIgnored,
  askBattery,
  batteryLevel,
  stableDeviceId,
  startKeepAlive,
  stopKeepAlive,
  setSmsSync,
  syncedKeys,
  rememberSynced,
  clearSynced,
};
