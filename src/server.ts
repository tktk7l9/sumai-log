/**
 * The Worker entry. `entrypoint` in cloudflare.config.ts points here.
 *
 * `fetch` uses the default TanStack Start handler as is (the same thing the default export of
 * `@tanstack/react-start/server-entry` builds internally: `createServerEntry({ fetch:
 * createStartHandler(defaultStreamHandler) })`. Previously the configuration pointed
 * directly at the entry of that package, but adding Cron (`scheduled`) requires an entry file
 * of our own.
 *
 * `scheduled` runs src/server/dailyJob.ts every morning at 6 (JST. triggers = "0 21 * * *" in
 * cloudflare.config.ts): the vendor news as design.md §1 says, then the new channel videos. It does
 * not pass through authentication, but it accepts no external input (only the D1 of env).
 */
import {
  createStartHandler,
  defaultStreamHandler,
  defineHandlerCallback,
} from '@tanstack/react-start/server'
import { createServerEntry } from '@tanstack/react-start/server-entry'
import { drizzle } from 'drizzle-orm/d1'

import * as schema from './db/schema'
import { parseAllowlist } from './lib/access'
import { renderErrorLines } from './lib/errorLog'
import { applyScriptNonce } from './lib/scriptNonce'
import { runDailyJob } from './server/dailyJob'
import { handleInboundMail } from './server/mailHandler'

/**
 * The default stream handler, with one addition: a loader that failed during the server render
 * is written to the log before the page (with its error screen and status 500) streams out.
 * Without this the Workers log held only `GET https://…/` for the 500s of 2026-10-05
 */
const streamHandler = defineHandlerCallback((ctx) => {
  for (const line of renderErrorLines(ctx.router.state.matches, ctx.request.url)) {
    console.error(line)
  }
  return defaultStreamHandler(ctx)
})

// Named startFetch so as not to shadow the global fetch (this avoids calling the SSR handler
// by carelessly writing fetch(...) inside this module).
const startFetch = createStartHandler(streamHandler)
const entry = createServerEntry({ fetch: startFetch })

/**
 * The type of `entry.fetch` is `(request, opts?) => Promise<Response>` (`RequestHandler<Register>`
 * on the TanStack Start side), and the type of its 2nd argument differs from the Workers
 * `ExportedHandlerFetchHandler<Env>` (`(request, env, ctx) => ...`). Under `strictFunctionTypes`
 * these 2 are not treated as structurally compatible (the types of the 2nd argument are
 * unrelated), so an adapter is inserted that matches only the type to the Workers shape while
 * keeping the runtime behaviour (env/ctx are not used; bindings are read from the env of
 * `cloudflare:workers`) as is.
 *
 * Every HTML page gets a fresh script nonce and the script policy here (src/lib/scriptNonce.ts),
 * after the request middleware has set the other security headers. Do not bypass this wrapper.
 */
const workerFetch: ExportedHandlerFetchHandler<Env> = async (request) =>
  applyScriptNonce(await entry.fetch(request))

/**
 * Mail delivered to the forwarding address (secret MAIL_INBOX_ADDRESS) (Email Routing -> this
 * Worker). Design 2026-09-19 §3.
 * Exceptions are caught and turned into 1 log line (throwing causes a resend or bounce on the
 * Routing side).
 * The body and full addresses are never written to the log.
 */
async function onEmail(message: ForwardableEmailMessage, env: Env): Promise<void> {
  const db = drizzle(env.DB, { schema })
  try {
    // Mail authorisation accepts, in addition to the login allowlist, the forwarding Gmail
    // addresses (secret MAIL_ALLOWED_SENDERS, comma separated). The address that can log in and
    // the address that receives newsletters may differ
    const allowlist = parseAllowlist(
      [env.ACCESS_ALLOWED_EMAILS, env.MAIL_ALLOWED_SENDERS].filter(Boolean).join(','),
    )
    const r = await handleInboundMail(message, db, allowlist, {
      inboxAddress: env.MAIL_INBOX_ADDRESS,
    })
    // The subject of system mail (Gmail forwarding address confirmation) contains the
    // confirmation code, so it is not written to the log
    const subject = r.status === 'system' ? '' : ` subject=${r.subject.slice(0, 40)}`
    console.log(`mail: ${r.status} domain=${r.fromDomain ?? '-'}${subject}`)
  } catch (e) {
    console.log(`mail: failed error=${e instanceof Error ? e.message : String(e)}`)
  }
}

export default {
  fetch: workerFetch,
  // Awaited, not ctx.waitUntil: the runtime waits up to 15 minutes for the handler itself, while
  // waitUntil is documented as 30 seconds past the end of an invocation
  scheduled: (_controller: ScheduledController, env: Env) => runDailyJob(env),
  email: onEmail,
} satisfies ExportedHandler<Env>
