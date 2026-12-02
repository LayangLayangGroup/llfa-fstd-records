// The LLFA QTG configuration: for each simulator, the approved MQTG fingerprints (SHA-256 of every
// reference data file and test-definition file, with the flap, mass and CG of each test), the
// NyaPlane data format and the allocation of the MQTG tests to the four quarters.
// Source: the LLFA profile exported from QRT (Desktop\LLFA works\QTG Review Tool\LLFA_profile.json,
// SHA-256 68495a26...), built into FRS so FRS needs nothing else.
import PROFILE from './llfa_qtg_profile.json';

export const QTG_PROFILE = PROFILE;
export const PROFILE_SHA = '68495a2634741fcb8049f3ad3d723b899aae3dcd3e37a00a89b7e68b63070d77';

/** Device entry for a simulator id ("TRC5000-P2834-014" -> devices.TRC5000). */
export function devFor(simId) {
  const key = String(simId || '').split('-')[0];
  const d = PROFILE.devices[key];
  return d ? { key, dev: d } : { key, dev: null };
}

/** Quarter test plan for a simulator: { Q1: [{ref, test}], ... }. */
export function qtgPlan(simId) {
  const { dev } = devFor(simId);
  const out = {};
  for (const [q, list] of Object.entries(dev?.quarters || {})) out[q] = list.map((t) => ({ ref: t[0], test: t[1] }));
  return out;
}
