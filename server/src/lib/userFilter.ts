// "Filter by user" on the Logs audit tabs: the query value is a user ID, or SYSTEM_USER for
// entries no user made (Collector, Excel import, background syncs), which are stored with a null
// changedBy/requestedBy. Returns the value for the where clause, or undefined for "no filter".
export const SYSTEM_USER = "SYSTEM";

export function userFilter(userId?: string): string | null | undefined {
  if (!userId) return undefined;
  return userId === SYSTEM_USER ? null : userId;
}
