/** Notes in the visit counter (GoatCounter, public/count.js) that a feature was used. Nothing about the layout is sent. */
export function noteUse(what: 'generate' | 'close-circuit' | 'print' | 'room-created') {
  try { (window as { goatcounter?: { count?: (o: object) => void } }).goatcounter?.count?.({ path: what, title: what, event: true }) } catch { /* the counter never gets in the way */ }
}
