// The garage and the code editor serve pages on this computer that can save files and run
// your bot. Only those pages may use them: not other websites open in the same browser.

import type { IncomingMessage } from "node:http";

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * True if the request comes from a page served by this local server.
 * Checks the Host header (against DNS rebinding) and, when the browser sends one,
 * the Origin header (against other websites posting to localhost).
 */
export function isLocalRequest(req: IncomingMessage): boolean {
  const host = req.headers.host ?? "";
  if (!LOCAL_HOST.test(host)) return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
