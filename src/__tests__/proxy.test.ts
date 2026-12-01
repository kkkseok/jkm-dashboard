import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { config, proxy } from '../proxy'

const req = (auth?: string) =>
  new NextRequest('http://localhost/group-sources', auth ? { headers: { authorization: auth } } : undefined)
const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`

describe('proxy 기본 인증', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('맞는 아이디·비밀번호면 통과', () => {
    vi.stubEnv('DASHBOARD_USER', 'jkm')
    vi.stubEnv('DASHBOARD_PASSWORD', 'test-pass')
    const res = proxy(req(basic('jkm', 'test-pass')))
    expect(res.status).toBe(200)
    expect(res.headers.get('x-middleware-next')).toBe('1')
  })

  it('인증 헤더가 없거나 틀리면 401 + 브라우저 로그인 창', () => {
    vi.stubEnv('DASHBOARD_USER', 'jkm')
    vi.stubEnv('DASHBOARD_PASSWORD', 'test-pass')
    for (const r of [req(), req(basic('jkm', 'wrong')), req(basic('other', 'test-pass')), req('Bearer x'), req('Basic !!!')]) {
      const res = proxy(r)
      expect(res.status).toBe(401)
      expect(res.headers.get('www-authenticate')).toMatch(/^Basic /)
    }
  })

  it('비밀번호에 콜론이 있어도 첫 콜론만 구분자로 쓴다', () => {
    vi.stubEnv('DASHBOARD_USER', 'jkm')
    vi.stubEnv('DASHBOARD_PASSWORD', 'a:b')
    expect(proxy(req(basic('jkm', 'a:b'))).status).toBe(200)
  })

  it('운영에서 환경변수가 없으면 전부 막는다', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DASHBOARD_USER', '')
    vi.stubEnv('DASHBOARD_PASSWORD', '')
    expect(proxy(req(basic('jkm', 'x'))).status).toBe(503)
  })

  it('로컬 개발에서 환경변수가 없으면 통과', () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('DASHBOARD_USER', '')
    vi.stubEnv('DASHBOARD_PASSWORD', '')
    expect(proxy(req()).status).toBe(200)
  })

  it('정적 파일과 배치 중계만 제외하고 나머지 경로는 모두 검사한다', () => {
    const re = new RegExp(`^${config.matcher[0]}$`)
    for (const p of ['/', '/minus', '/group-sources', '/api/other', '/_next/data/x.json']) expect(re.test(p)).toBe(true)
    for (const p of ['/_next/static/a.js', '/_next/image', '/favicon.ico', '/api/match/gs-page']) expect(re.test(p)).toBe(false)
  })
})
