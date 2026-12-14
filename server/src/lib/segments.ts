// Filters shared by the Overview tiles and the list routes they link to, so the number on a tile
// is the number of rows the click shows.

// eSIMs / physical SIMs by Received At. Either end may be open; no range = no filter.
// -> /inventory, /sim-inventory ?receivedRange= / ?receivedFrom=&receivedTo=.
export function receivedInPeriodWhere(from?: string, to?: string): { receivedAt?: { gte?: Date; lte?: Date } } {
  if (!from && !to) return {};
  return { receivedAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } };
}
