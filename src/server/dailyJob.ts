/**
 * The work of the daily Cron (06:00 JST, `scheduled` in src/server.ts): vendor news, the cleanup of
 * the inbound mail log, new channel videos, and then one more try for what failed for a reason that
 * may pass by itself (a timeout, a 5xx, a D1 hiccup). Without it a site that was down for a minute
 * at 6 stayed a day behind.
 *
 * The second try is part of the same invocation because the free plan's 5 Cron Triggers of the
 * account are all in use. It therefore comes last, so that it cannot take requests away from the
 * first pass, and only as far as the 50 external requests of an invocation reach. An invocation
 * may last 15 minutes; waiting costs no CPU time.
 *
 * Nothing thrown here leaves `runDailyJob`: nobody would catch it, and the log line is enough.
 */
import { drizzle } from 'drizzle-orm/d1'

import * as schema from '../db/schema'
import { refreshChannelVideos } from './channelVideosFetcher'
import { fetchAllVendorNews } from './newsFetcher'
import { cleanupInboundMails } from './repository/mails'

/** Long enough for a restart or a short outage on the other side */
export const RETRY_DELAY_MS = 5 * 60_000
/** External requests per invocation on the free plan (D1 is not counted among them) */
export const REQUEST_LIMIT = 50
/** One channel: 3 playlists and the details of up to 150 videos, 50 at a time */
export const REQUESTS_PER_CHANNEL = 6
/** Rejected and system rows of the inbound log are deleted after this (design 2026-09-19 §4) */
const INBOUND_RETENTION_DAYS = 30

type JobEnv = Pick<Env, 'DB' | 'YOUTUBE_API_KEY'>
type JobOptions = {
  fetchImpl?: typeof fetch
  wait?: (ms: number) => Promise<unknown>
}

const NOTHING: ReadonlySet<string> = new Set()
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Fetches the news of every vendor (or `only` these) and returns the ids worth another try */
async function newsPass(
  env: JobEnv,
  fetchImpl: typeof fetch,
  only?: ReadonlySet<string>,
): Promise<ReadonlySet<string>> {
  const label = only ? 'retry' : 'scheduled fetch'
  try {
    const db = drizzle(env.DB, { schema })
    const results = await fetchAllVendorNews(db, fetchImpl, only)
    const added = results.reduce((sum, r) => sum + r.added, 0)
    const errors = results.filter((r) => r.error !== null).length
    console.log(`news: ${label} done vendors=${results.length} added=${added} errors=${errors}`)
    return new Set(results.filter((r) => r.retryable).map((r) => r.vendorId))
  } catch (e) {
    console.log(`news: ${label} failed error=${messageOf(e)}`)
    return NOTHING
  }
}

/**
 * New videos of the vendors' channels (YouTube Data API). Skipped without the secret
 * YOUTUBE_API_KEY. Returns the channel ids worth another try
 */
async function channelsPass(
  env: JobEnv,
  fetchImpl: typeof fetch,
  only?: ReadonlySet<string>,
): Promise<ReadonlySet<string>> {
  if (!env.YOUTUBE_API_KEY) {
    console.log('channel-videos: skipped, no YOUTUBE_API_KEY')
    return NOTHING
  }
  const label = only ? 'retried' : 'refreshed'
  try {
    const db = drizzle(env.DB, { schema })
    const { channels, linked } = await refreshChannelVideos(
      db,
      env.YOUTUBE_API_KEY,
      fetchImpl,
      only,
    )
    const added = channels.reduce((sum, c) => sum + c.added, 0)
    const failed = channels.filter((c) => c.error !== null)
    console.log(
      `channel-videos: ${label} channels=${channels.length} added=${added} linked=${linked} errors=${failed.length}` +
        failed.map((c) => ` [${c.error}]`).join(''),
    )
    return new Set(channels.filter((c) => c.retryable).map((c) => c.channelId))
  } catch (e) {
    console.log(`channel-videos: ${label} failed error=${messageOf(e)}`)
    return NOTHING
  }
}

/** Imported and unassigned rows of the inbound log are kept */
async function runInboundCleanup(env: JobEnv): Promise<void> {
  try {
    const db = drizzle(env.DB, { schema })
    const cutoff = new Date(Date.now() - INBOUND_RETENTION_DAYS * 86400000).toISOString()
    const removed = await cleanupInboundMails(db, cutoff)
    console.log(`mail: cleanup removed=${removed}`)
  } catch (e) {
    console.log(`mail: cleanup failed error=${messageOf(e)}`)
  }
}

export async function runDailyJob(
  env: JobEnv,
  { fetchImpl = fetch, wait = (ms) => scheduler.wait(ms) }: JobOptions = {},
): Promise<void> {
  let requests = 0
  const counted: typeof fetch = (input, init) => {
    requests++
    return fetchImpl(input, init)
  }
  /** The first of `ids` that the remaining requests are enough for */
  const affordable = (ids: ReadonlySet<string>, each: number): ReadonlySet<string> =>
    new Set([...ids].slice(0, Math.max(0, Math.floor((REQUEST_LIMIT - requests) / each))))

  const news = await newsPass(env, counted)
  await runInboundCleanup(env)
  const channels = await channelsPass(env, counted)
  if (news.size === 0 && channels.size === 0) return

  await wait(RETRY_DELAY_MS)
  const newsAgain = affordable(news, 1)
  if (newsAgain.size > 0) await newsPass(env, counted, newsAgain)
  const channelsAgain = affordable(channels, REQUESTS_PER_CHANNEL)
  if (channelsAgain.size > 0) await channelsPass(env, counted, channelsAgain)
  const skipped = news.size + channels.size - newsAgain.size - channelsAgain.size
  if (skipped > 0) console.log(`daily: not retried, out of requests count=${skipped}`)
}
