/**
 * Whether the same request may succeed a few minutes later: a timeout, a rate limit, or a failure
 * on the server's side. A 403 or 404 gives the same answer again, so asking twice is no use.
 */
export function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}
