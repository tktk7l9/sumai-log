import { env } from 'cloudflare:test'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'

import { channelVideos, vendorNews, vendors } from '../db/schema'
import { REQUEST_LIMIT, RETRY_DELAY_MS, runDailyJob } from './dailyJob'
import { upsertVendor } from './repository/candidates'
import { actor, db, reset } from './repository/test-helpers'

beforeEach(reset)

const JOB_ENV = { DB: env.DB, YOUTUBE_API_KEY: '' }

const FEED = `<rss version="2.0"><channel><item>
  <title>お知らせ</title><link>https://news.example.com/1</link>
  <pubDate>Sat, 12 Sep 2026 09:00:00 +0900</pubDate>
</item></channel></rss>`

const feed = () => new Response(FEED)
const down = () => new Response('', { status: 503 })

async function makeVendor(name: string, host: string) {
  return upsertVendor(
    db,
    {
      name,
      kind: 'koumuten',
      serviceAreas: [],
      newsUrl: `https://${host}.example.com/feed/`,
      newsSource: 'rss',
    },
    actor,
  )
}

async function makeChannel(channelId: string) {
  await db.insert(channelVideos).values({
    id: crypto.randomUUID(),
    videoId: `v-${channelId}`,
    channelId,
    channel: channelId,
    kind: 'video',
    title: '動画',
    sortOrder: 0,
  })
}

/**
 * Runs the job with each host answering from its own list, one answer per request (the last one
 * repeats). Returns the hosts asked before and after the wait, and the waits.
 */
async function run(answers: Record<string, (() => Response)[]>, jobEnv: typeof JOB_ENV = JOB_ENV) {
  const before: string[] = []
  const after: string[] = []
  const waits: number[] = []
  await runDailyJob(jobEnv, {
    fetchImpl: (async (input: string | URL) => {
      const host = new URL(String(input)).hostname.split('.')[0]
      const asked = waits.length === 0 ? before : after
      asked.push(host)
      const list = answers[host]
      const answer = list.length > 1 ? list.shift() : list[0]
      if (!answer) throw new Error(`no answer for ${host}`)
      return answer()
    }) as typeof fetch,
    wait: async (ms) => {
      waits.push(ms)
    },
  })
  return { before, after, waits }
}

const errorOf = async (id: string) =>
  (await db.select().from(vendors).where(eq(vendors.id, id)))[0].newsFetchError

describe('runDailyJob', () => {
  it('fetches everything once and does not wait when nothing failed', async () => {
    await makeVendor('業者1', 'a')
    expect(await run({ a: [feed] })).toEqual({ before: ['a'], after: [], waits: [] })
  })

  it('tries only the vendor that was down again, 5 minutes later, and clears its error', async () => {
    await makeVendor('業者1', 'a')
    const id = await makeVendor('業者2', 'b')

    expect(await run({ a: [feed], b: [down, feed] })).toEqual({
      before: ['a', 'b'],
      after: ['b'],
      waits: [RETRY_DELAY_MS],
    })
    expect(await errorOf(id)).toBeNull()
    expect(await db.select().from(vendorNews).where(eq(vendorNews.vendorId, id))).toHaveLength(1)
  })

  it('stops after the second try and keeps the reason', async () => {
    const id = await makeVendor('業者1', 'a')
    expect(await run({ a: [down] })).toMatchObject({ before: ['a'], after: ['a'] })
    expect(await errorOf(id)).toBe('HTTP 503')
  })

  it('does not ask again for a page that is gone', async () => {
    const id = await makeVendor('業者1', 'a')
    const gone = () => new Response('', { status: 404 })
    expect(await run({ a: [gone] })).toEqual({ before: ['a'], after: [], waits: [] })
    expect(await errorOf(id)).toBe('HTTP 404')
  })

  it('reads a channel again when YouTube was down, and none without the API key', async () => {
    await makeChannel('UCaaa')
    const empty = () => Response.json({ items: [] })
    const withKey = { ...JOB_ENV, YOUTUBE_API_KEY: 'k' }

    const { before, after } = await run({ www: [down, empty] }, withKey)
    expect(before).toEqual(['www'])
    expect(after).toEqual(['www', 'www', 'www'])

    expect(await run({ www: [down] })).toEqual({ before: [], after: [], waits: [] })
  })

  it('never asks for more than one invocation may', async () => {
    const vendorCount = 30
    for (let i = 0; i < vendorCount; i++) await makeVendor(`業者${i}`, `v${i}`)
    const { before, after } = await run(
      Object.fromEntries(Array.from({ length: vendorCount }, (_, i) => [`v${i}`, [down]])),
    )
    expect(before).toHaveLength(vendorCount)
    expect(after).toHaveLength(REQUEST_LIMIT - vendorCount)
  })
})
