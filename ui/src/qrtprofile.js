// QRT inside FRS keeps its profile in this window's storage ('qrt.profile'),
// separate from the QRT desktop app. FRS loads the LLFA profile (bundled from
// QRT's own export) whenever that storage has no usable LLFA profile, so the
// quarter allocation is always there.
import { QTG_PLAN as BUNDLED_PLAN } from './qtgplan.js';

const KEY = 'qrt.profile';

function usable(p) {
  return p && p.schema === 'qrt-profile/1' && p.devices && Object.values(p.devices).some((d) => d.quarters && Object.keys(d.quarters).length);
}

export function currentQrtProfile() {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || 'null');
    return usable(p) ? p : null;
  } catch {
    return null;
  }
}

/** Makes sure QRT has the LLFA profile. force=true replaces whatever is there. Returns the profile. */
export async function ensureQrtProfile(force = false) {
  const cur = currentQrtProfile();
  if (cur && !force) return cur;
  const r = await fetch('qrt/LLFA_profile.json');
  if (!r.ok) throw new Error('The LLFA QRT profile is missing from this FRS build');
  const p = await r.json();
  if (!usable(p)) throw new Error('The bundled LLFA QRT profile has no quarter allocation');
  localStorage.setItem(KEY, JSON.stringify(p));
  return p;
}

/** Quarter test plan for a simulator, from the profile QRT is using (falls back to the bundled copy). */
export function qtgPlan(simId) {
  const p = currentQrtProfile();
  const key = String(simId).split('-')[0];
  const q = p?.devices?.[key]?.quarters;
  if (q) {
    const out = {};
    for (const [k, v] of Object.entries(q)) out[k] = v.map((x) => (Array.isArray(x) ? { ref: x[0], test: x[1] } : { ref: x.ref, test: x.test || x.description }));
    return out;
  }
  return BUNDLED_PLAN[simId] || {};
}
