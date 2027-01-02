// The apps' first look at the saved copy (iCloud on Apple devices).

/**
 * Nothing of the person's here yet: the planner's own starting plans, unchanged.
 * `start` is a fresh set of starting plans, brought up to date the same way as `s`.
 */
export function untouchedPlans(s, start) {
  if (s.targets.length || s.rigs.length !== 1 || (s.folders || []).length || (s.lists || []).length > 1) return false;
  const bare = (rig) => JSON.stringify(Object.entries(rig).filter(([k, v]) => k !== 'id' && v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));
  return bare(s.rigs[0]) === bare(start.rigs[0]);
}
