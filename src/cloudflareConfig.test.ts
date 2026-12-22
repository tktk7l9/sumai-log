import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import config from '../cloudflare.config'

type Binding = { type: string; value?: string }

function envOf(mode: string | undefined, isPreview = false): Record<string, Binding> {
  const { worker } = config({ mode, isPreview })
  return worker.env as unknown as Record<string, Binding>
}

describe('cloudflare.config.ts', () => {
  it.each([
    ['a production build', 'production', false],
    ['a preview build', 'production', true],
    ['a tool that sets no mode', undefined, false],
    ['a mode nobody uses', 'staging', false],
  ])('%s is always ENVIRONMENT=production and knows no dev identity', (_, mode, isPreview) => {
    const env = envOf(mode, isPreview)
    expect(env.ENVIRONMENT).toEqual({ type: 'text', value: 'production' })
    expect(env.ACCESS_TEAM_DOMAIN).toMatchObject({ type: 'text' })
    expect(env.ACCESS_POLICY_AUD).toMatchObject({ type: 'text' })
    expect(env).not.toHaveProperty('DEV_IDENTITY_EMAIL')
  })

  it('has no preview hostname, which Cloudflare Access would not cover', () => {
    for (const isPreview of [false, true]) {
      expect(config({ mode: 'production', isPreview }).worker.previewUrls).toBe(false)
    }
  })

  it('takes the local values from .dev.vars only, never from the config', () => {
    const env = envOf('development')
    const fromFile = { type: 'secret' }
    expect(env.ENVIRONMENT).toEqual(fromFile)
    expect(env.DEV_IDENTITY_EMAIL).toEqual(fromFile)
    expect(env.ACCESS_ALLOWED_EMAILS).toEqual(fromFile)
  })

  it('declares everything .dev.vars.example sets, or the Worker would not get it', () => {
    const example = readFileSync(new URL('../.dev.vars.example', import.meta.url), 'utf8')
    const names = [...example.matchAll(/^([A-Z_]+)=/gm)].map((m) => m[1])
    expect(names).toContain('ENVIRONMENT')
    const env = envOf('development')
    expect(names.filter((n) => env[n]?.type !== 'secret')).toEqual([])
  })
})

/** wrangler.jsonc: comments and trailing commas removed (a `//` inside a string, as in a URL, stays) */
function readWranglerConfig() {
  const text = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8')
  return JSON.parse(
    text
      .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '$1')
      .replace(/,(\s*[}\]])/g, '$1'),
  ) as {
    name: string
    main: string
    compatibility_date: string
    compatibility_flags: string[]
    preview_urls?: boolean
    vars: Record<string, string>
    d1_databases: { binding: string; database_name: string; database_id: string }[]
    r2_buckets?: { binding: string; bucket_name: string }[]
  }
}

describe('wrangler.jsonc (D1 migrations and the tests on real D1)', () => {
  it('describes the same Worker as cloudflare.config.ts, which is what gets deployed', () => {
    const wrangler = readWranglerConfig()
    const { worker } = config({ mode: 'production', isPreview: false })
    expect({
      name: worker.name,
      main: worker.entrypoint,
      date: worker.compatibilityDate,
      flags: worker.compatibilityFlags,
      previewUrls: worker.previewUrls,
    }).toEqual({
      name: wrangler.name,
      main: wrangler.main,
      date: wrangler.compatibility_date,
      flags: wrangler.compatibility_flags,
      previewUrls: wrangler.preview_urls,
    })

    const fromWrangler: Record<string, unknown> = {}
    for (const [name, value] of Object.entries(wrangler.vars)) {
      fromWrangler[name] = { type: 'text', value }
    }
    for (const db of wrangler.d1_databases) {
      fromWrangler[db.binding] = { type: 'd1', name: db.database_name, id: db.database_id }
    }
    for (const bucket of wrangler.r2_buckets ?? []) {
      fromWrangler[bucket.binding] = { type: 'r2', name: bucket.bucket_name }
    }
    expect(worker.env).toEqual(fromWrangler)
  })
})
