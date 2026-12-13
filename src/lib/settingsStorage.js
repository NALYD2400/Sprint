// Les anciennes clés portly_ sont encore lues. Les écritures vont uniquement vers sprint_.
const KEYS = {
  auto_restart: 'cfg_autorestart',
  clean_ansi_logs: 'cfg_cleanansi',
  minimize_to_tray: 'cfg_minimizetotray',
  notif_windows: 'cfg_notif_windows',
  notif_app: 'cfg_notif_app',
  global_shortcut: 'cfg_shortcut',
  mcp_bridge_enabled: 'cfg_mcp_bridge',
  mcp_allow_control: 'cfg_mcp_control',
};

export const DEFAULT_SETTINGS = {
  auto_restart: false,
  clean_ansi_logs: true,
  minimize_to_tray: true,
  notif_windows: true,
  notif_app: true,
  global_shortcut: 'Ctrl+Alt+P',
  autostart: false,
  mcp_bridge_enabled: true,
  mcp_allow_control: true,
};

export function readStoredSetting(field, fallback = null) {
  const suffix = KEYS[field];
  if (!suffix) throw new Error('Réglage inconnu : ' + field);
  return localStorage.getItem('sprint_' + suffix) ?? localStorage.getItem('portly_' + suffix) ?? fallback;
}

export function writeStoredSetting(field, value) {
  const suffix = KEYS[field];
  if (!suffix) throw new Error('Réglage inconnu : ' + field);
  localStorage.setItem('sprint_' + suffix, String(value));
}

export function loadStoredSettings() {
  const settings = { ...DEFAULT_SETTINGS };
  for (const field of Object.keys(KEYS)) {
    const fallback = DEFAULT_SETTINGS[field];
    const value = readStoredSetting(field, String(fallback));
    if (typeof fallback === 'boolean') {
      settings[field] = fallback ? value !== 'false' : value === 'true';
    } else {
      settings[field] = value;
    }
  }
  return settings;
}

export function syncStoredSettings(settings) {
  for (const field of Object.keys(KEYS)) {
    if (settings[field] === undefined) continue;
    writeStoredSetting(field, settings[field]);
  }
  window.dispatchEvent(new Event('sprint-settings-changed'));
}
