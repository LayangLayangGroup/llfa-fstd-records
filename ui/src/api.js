// Bridge to the records core. In the desktop app this is a Tauri command;
// in development (browser + dev server) it is a POST to /call.

const T = typeof window !== 'undefined' ? window.__TAURI__ : undefined;
export const isDesktop = !!T;

export async function call(cmd, args = {}) {
  if (T) {
    try {
      return await T.core.invoke('frs_call', { cmd, args });
    } catch (e) {
      throw new Error(typeof e === 'string' ? e : e?.message || String(e));
    }
  }
  const r = await fetch('/call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cmd, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.data;
}

const invoke = (c, a) => T.core.invoke(c, a);

/** Opens a native file or folder picker. Returns a path, an array of paths, or null. */
export async function pick({ directory = false, multiple = false, title, filters, defaultPath } = {}) {
  if (T) {
    const options = { directory, multiple, title, filters, defaultPath };
    if (T.dialog?.open) return T.dialog.open(options);
    return invoke('plugin:dialog|open', { options });
  }
  const v = window.prompt(`${title || 'Path'}${multiple ? ' (separate several with |)' : ''}`);
  if (!v) return null;
  return multiple ? v.split('|').map((x) => x.trim()) : v.trim();
}

export async function openPath(path) {
  if (!T) return console.info('open', path);
  if (T.opener?.openPath) return T.opener.openPath(path);
  return invoke('plugin:opener|open_path', { path });
}

export async function reveal(path) {
  if (!T) return console.info('reveal', path);
  if (T.opener?.revealItemInDir) return T.opener.revealItemInDir(path);
  return invoke('plugin:opener|reveal_item_in_dir', { paths: [path] });
}

export async function notify(title, body) {
  try {
    if (T?.notification) {
      let ok = await T.notification.isPermissionGranted();
      if (!ok) ok = (await T.notification.requestPermission()) === 'granted';
      if (ok) T.notification.sendNotification({ title, body });
    }
  } catch {}
}

export async function autostart(enable) {
  if (!T?.autostart) return null;
  if (enable === undefined) return T.autostart.isEnabled();
  return enable ? T.autostart.enable() : T.autostart.disable();
}

export function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(s);
}

export async function asset(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`Missing app file: ${path}`);
  return new Uint8Array(await r.arrayBuffer());
}
