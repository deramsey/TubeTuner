/** Client clock sync (MVP.md §6.3): offset = serverNow + rtt/2 - Date.now(). */
export function computeOffset(serverNow: number, rttMs: number, clientNow: number): number {
  return serverNow + rttMs / 2 - clientNow;
}
export function serverTime(offset: number, clientNow: number = Date.now()): number {
  return clientNow + offset;
}
