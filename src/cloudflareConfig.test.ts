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
