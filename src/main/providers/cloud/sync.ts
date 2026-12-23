// Cloud v3 API client.
import crypto from 'node:crypto'
import type {
  DashboardData,
  OverviewData,
  OverviewDurationDay,
  OverviewLearnDay,
  RemoteWordBook,
  StudyPlan,
  StudyPreferences
} from '@shared/types'

export const IV = Buffer.from('IscoolInitVector', 'utf8')
export const HOST = 'https://api.beingfine.cn'
export const OVERVIEW_BASE = 'https://learnywhere.cn/api/bb/dashboard/profile/search'
export const APP_ID = '600000001'
export const VERSION = '5.11.10'
export const CHANNEL = 'isCool'
export const FIXED_TOKEN = 'tk85bf4d7d70a4d5028187ba6dfb3649'
export const FIXED_SECRET = 'v3secret220815b14bce52a606b2d488'
// AES key used for parameter-level encryption (phone_number / sms_code / device)
export const API_SECRET = 'c9619820c2cf473559d1d763ca1a9496'
// H5 overview sid encryption constants (DES-CBC; des-ede3-cbc with 3x key on OpenSSL 3)
const SID_KEY = Buffer.from('iscooler'.repeat(3), 'utf8')
const SID_IV = Buffer.from([0x01, 0x71, 0x61, 0x7a, 0x02, 0x77, 0x73, 0x78])

export interface VirtualDeviceProfile {
  brand: string
  device: string
  model: string
  release: string
}

export const DEFAULT_DEVICE_PROFILE: VirtualDeviceProfile = {
  brand: 'Xiaomi',
  device: 'star',
  model: 'M2102K1G',
  release: '13'
}

// Per-install random 18-byte base64 (24 chars), matching Android App's udid format
export function generateUdid(): string {
  return crypto.randomBytes(18).toString('base64')
}

// device = base64(AES-256-CBC-PKCS7("brand|device|model|release", API_SECRET, IV))
export function encodeDeviceInfo(profile: VirtualDeviceProfile = DEFAULT_DEVICE_PROFILE): string {
  const plain = `${profile.brand}|${profile.device}|${profile.model}|${profile.release}`
  return aesEncB64(plain, API_SECRET)
}

export function decodeDeviceInfo(encoded: string): string {
  if (encoded.includes('|')) return encoded
  return aesDecB64(encoded, API_SECRET)
}

// H5 overview page sid parameter (returns already URL-encoded string; do NOT encode again)
export function makeSid(uid: string, udid: string, devicePlain: string): string {
  const plain =
    `umid=&installQT=0&user_id=${uid}&timezone=480&channel=${CHANNEL}&udid=${udid}` +
    `&app_id=${APP_ID}&device=${devicePlain}&version=${VERSION}&installLE=0`
  // Node 22 / OpenSSL 3 drops des-cbc; des-ede3-cbc with the 8-byte key repeated 3x is identical to single DES
  const cipher = crypto.createCipheriv('des-ede3-cbc', SID_KEY, SID_IV)
  const b64 = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]).toString('base64')
  return encodeURIComponent(b64.replace(/(.{60})/g, '$1 ').trim())
}

export interface V3Security {
  guest?: number
  token?: string
  secret?: string
}

export interface V3Response {
  result_code: number
  data_kind?: string
  data_version?: string
  data_body?: string
  data_encrypted?: number
  error_body?: {
    dev_info?: string
    user_msg?: string
  }
  v3_security?: V3Security
  v3_security_overwrite?: number
}

export interface ClientOptions {
  udid?: string
  umid?: string
  device?: string
  token?: string
  secret?: string
  uid?: string
  onSecurityOverwrite?: (sec: { token: string; secret: string }) => void
}

export function aesEncB64(plain: string, key: string): string {
  const k = Buffer.from(key, 'utf8')
  const cipher = crypto.createCipheriv(`aes-${k.length * 8}-cbc`, k, IV)
  return Buffer.concat([cipher.update(Buffer.from(plain, 'utf8')), cipher.final()]).toString(
    'base64'
  )
}

export function aesDecB64(b64: string, key: string): string {
  const k = Buffer.from(key, 'utf8')
  const decipher = crypto.createDecipheriv(`aes-${k.length * 8}-cbc`, k, IV)
  return Buffer.concat([decipher.update(Buffer.from(b64, 'base64')), decipher.final()]).toString(
    'utf8'
  )
}

function md5(buf: Buffer): string {
  return crypto.createHash('md5').update(buf).digest('hex')
}

// sign = md5( base64( AES-CBC-PKCS7( "&".join(sorted k=v), secret ) ) )
export function makeSign(params: Record<string, string>, secret: string): string {
  const base = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&')
  return md5(Buffer.from(aesEncB64(base, secret), 'utf8'))
}

const enc = (s: string): string =>
  encodeURIComponent(String(s)).replace(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
  )

export class LexisClient {
  udid: string
  umid: string
  device: string
  token: string
  secret: string
  uid: string
  private onSecurityOverwrite?: (sec: { token: string; secret: string }) => void

  constructor(opts: ClientOptions = {}) {
    this.udid = opts.udid || generateUdid()
    this.umid = opts.umid ?? ''
    this.device = opts.device || encodeDeviceInfo()
    this.token = opts.token || FIXED_TOKEN
    this.secret = opts.secret || FIXED_SECRET
    this.uid = opts.uid || '0'
    this.onSecurityOverwrite = opts.onSecurityOverwrite
  }

  private buildParams(type: string): Record<string, string> {
    const ts = Date.now()
    return {
      type,
      app_id: APP_ID,
      udid: this.udid,
      umid: this.umid,
      version: VERSION,
      channel: CHANNEL,
      user_id: this.uid,
      token: this.token,
      timestamp: String(ts),
      timezone: '480',
      pad: '0',
      device: this.device
    }
  }

  async call(
    type: string,
    extra: Record<string, string | number> = {},
    method: 'GET' | 'POST' = 'GET'
  ): Promise<V3Response> {
    const p = this.buildParams(type)
    for (const k of Object.keys(extra)) {
      p[k] = String(extra[k])
    }
    p.sign = makeSign(p, this.secret)
    const ts = p.timestamp
    const url = `${HOST}/v3/${type}/${ts}`
    const qs = Object.keys(p)
      .map((k) => `${enc(k)}=${enc(p[k])}`)
      .join('&')

    const baseHeaders: Record<string, string> = {
      Referer: 'https://app.bbdc.cn',
      'User-Agent': `okhttp/4.12.0 bbdc/${VERSION}`
    }

    const res =
      method === 'GET'
        ? await fetch(`${url}?${qs}`, {
            headers: baseHeaders,
            signal: AbortSignal.timeout(15_000)
          })
        : await fetch(url, {
            method: 'POST',
            body: qs,
            headers: {
              ...baseHeaders,
              'Content-Type': 'application/x-www-form-urlencoded'
            },
            signal: AbortSignal.timeout(15_000)
          })

    const text = await res.text()
    let json: V3Response
    try {
      json = JSON.parse(text) as V3Response
    } catch {
      throw new Error(`Invalid JSON response (${res.status}): ${text.slice(0, 120)}`)
    }

    if (json.v3_security_overwrite === 1 && json.v3_security?.token && json.v3_security?.secret) {
      this.token = json.v3_security.token
      this.secret = json.v3_security.secret
      this.onSecurityOverwrite?.({
        token: json.v3_security.token,
        secret: json.v3_security.secret
      })
    }

    return json
  }

  decode<T = Record<string, unknown>>(resp: V3Response): T {
    const body = resp?.data_body
    if (!body || typeof body !== 'string') return {} as T
    if (resp.data_encrypted) {
      const sec = resp.v3_security?.secret || this.secret
      return JSON.parse(aesDecB64(body, sec)) as T
    }
    return JSON.parse(body) as T
  }

  // Retry transient 30134 ("数据同步中") errors up to 3 times
  private async callWithRetry(
    type: string,
    extra: Record<string, string | number> = {},
    method: 'GET' | 'POST' = 'GET',
    retries = 3
  ): Promise<V3Response> {
    let resp = await this.call(type, extra, method)
    for (let i = 0; i < retries && resp.result_code === 30134; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2500))
      resp = await this.call(type, extra, method)
    }
    return resp
  }

  // ---------- Auth ----------
  async sendLoginCode(phone: string): Promise<V3Response> {
    return this.call('2/sms/send/by-login', { phone_number: aesEncB64(phone, API_SECRET) }, 'POST')
  }

  async loginBySms(phone: string, code: string): Promise<V3Response> {
    return this.call(
      '2/login/by-sms',
      {
        phone_number: aesEncB64(phone, API_SECRET),
        sms_code: aesEncB64(code, API_SECRET)
      },
      'POST'
    )
  }

  // ---------- Study Plan ----------
  async studyPlan(
    mainbookId: number,
    mainbookType = 0
  ): Promise<{
    rc: number
    plan: StudyPlan | null
    err?: V3Response['error_body']
  }> {
    const r = await this.callWithRetry('bb/studyplan', {
      mainbook_type: mainbookType,
      mainbook_id: mainbookId
    })
    const decoded = this.decode<{ studyplan?: StudyPlan }>(r)
    return { rc: r.result_code, plan: decoded.studyplan || null, err: r.error_body }
  }

  async updateStudyPlan(params: {
    mainbook_id: number
    mainbook_daily_learn: number
    mainbook_type?: number
    studymode?: number
    newword?: number
    matebook_id?: number
    matebook_daily_learn?: number
  }): Promise<{ rc: number; body: Record<string, unknown>; err?: V3Response['error_body'] }> {
    const r = await this.callWithRetry(
      'bb/studyplan/update',
      {
        newword: params.newword ?? 0,
        mainbook_daily_learn: params.mainbook_daily_learn,
        mainbook_id: params.mainbook_id,
        mainbook_type: params.mainbook_type ?? 0,
        studymode: params.studymode ?? 1,
        matebook_id: params.matebook_id ?? 0,
        matebook_daily_learn: params.matebook_daily_learn ?? 0
      },
      'POST'
    )
    return { rc: r.result_code, body: this.decode(r), err: r.error_body }
  }

  async finishDailyPlan(record: {
    date: string
    finish_time: string
    mainbook_daily_learn: number
    mainbook_id: number
    mainbook_learned: number
    mainbook_type?: number
    matebook_daily_learn?: number
    matebook_id?: number
    matebook_learned?: number
    newword?: number
  }): Promise<{ rc: number; body: Record<string, unknown>; err?: V3Response['error_body'] }> {
    const payload = [
      {
        date: record.date,
        finish_time: record.finish_time,
        mainbook_daily_learn: record.mainbook_daily_learn,
        mainbook_id: record.mainbook_id,
        mainbook_learned: record.mainbook_learned,
        mainbook_type: record.mainbook_type ?? 0,
        matebook_daily_learn: record.matebook_daily_learn ?? 0,
        matebook_id: record.matebook_id ?? 0,
        matebook_learned: record.matebook_learned ?? 0,
        newword: record.newword ?? 0
      }
    ]
    const r = await this.callWithRetry(
      'bb/studyplan/finish-daily',
      { stat: JSON.stringify(payload) },
      'POST'
    )
    return { rc: r.result_code, body: this.decode(r), err: r.error_body }
  }

  // ---------- Learning Sync ----------
  async uploadNewWords(
    records: Array<Record<string, unknown>>,
    mainbook: string,
    lastSync?: string
  ): Promise<{ rc: number; body: Record<string, unknown>; err?: V3Response['error_body'] }> {
    const r = await this.callWithRetry(
      'bb/user-stat/new-words',
      {
        stat: JSON.stringify(records),
        newword: 0,
        matebook: '',
        mainbook,
        last_sync_time: lastSync || '1999-01-01 01:01:01'
      },
      'POST'
    )
    return { rc: r.result_code, body: this.decode(r), err: r.error_body }
  }

  async pullNewWords(
    mainbook: string,
    lastSync?: string
  ): Promise<{
    rc: number
    body: { diff?: Array<Record<string, unknown>>; sync_time?: string }
    err?: V3Response['error_body']
  }> {
    const r = await this.callWithRetry(
      'bb/user-stat/new-words',
      {
        stat: '[]',
        newword: 0,
        matebook: '',
        mainbook,
        last_sync_time: lastSync || '1999-01-01 01:01:01'
      },
      'POST'
    )
    return {
      rc: r.result_code,
      body: this.decode<{ diff?: Array<Record<string, unknown>>; sync_time?: string }>(r),
      err: r.error_body
    }
  }

  async uploadProcess(
    records: Array<Record<string, unknown>>,
    mainbook: string,
    lastSync?: string
  ): Promise<{ rc: number; body: Record<string, unknown>; err?: V3Response['error_body'] }> {
    const r = await this.callWithRetry(
      'bb/user-stat/process',
      {
        stat: JSON.stringify(records),
        newword: 0,
        matebook: '',
        mainbook,
        last_sync_time: lastSync || '1999-01-01 01:01:01'
      },
      'POST'
    )
    return { rc: r.result_code, body: this.decode(r), err: r.error_body }
  }

  async pullProcess(mainbook: string): Promise<{
    rc: number
    body: { diff?: Array<Record<string, unknown>>; sync_time?: string }
    err?: V3Response['error_body']
  }> {
    const r = await this.callWithRetry(
      'bb/user-stat/process',
      {
        stat: '[]',
        newword: 0,
        matebook: '',
        mainbook,
        last_sync_time: '1999-01-01 01:01:01'
      },
      'POST'
    )
    return {
      rc: r.result_code,
      body: this.decode<{ diff?: Array<Record<string, unknown>>; sync_time?: string }>(r),
      err: r.error_body
    }
  }

  async uploadDuration(rec: Record<string, unknown>): Promise<{
    rc: number
    body: Record<string, unknown>
    err?: V3Response['error_body']
  }> {
    const r = await this.callWithRetry(
      '2/bb/user-stat/learn-duration',
      { stat: JSON.stringify([rec]) },
      'POST'
    )
    return { rc: r.result_code, body: this.decode(r), err: r.error_body }
  }

  async studyDuration(day: string): Promise<{
    rc: number
    body: Record<string, unknown>
    err?: V3Response['error_body']
  }> {
    const r = await this.callWithRetry('2/bb/user-stat/learn-duration', { day }, 'POST')
    return { rc: r.result_code, body: this.decode(r), err: r.error_body }
  }

  // ---------- Dashboard & Sign-in ----------
  async dashboard(): Promise<{
    rc: number
    data: DashboardData | null
    err?: V3Response['error_body']
  }> {
    const r = await this.callWithRetry('bb/dashboard', {}, 'GET')
    if (r.result_code !== 200) {
      return { rc: r.result_code, data: null, err: r.error_body }
    }
    const decoded = this.decode<DashboardData>(r)
    return { rc: r.result_code, data: { ...decoded, fetchedAt: Date.now() }, err: r.error_body }
  }

  // ---------- H5 Overview (learnywhere.cn) ----------
  async overview(): Promise<{
    ok: boolean
    data?: OverviewData
    error?: string
  }> {
    if (!this.uid || this.uid === '0') {
      return { ok: false, error: '未登录' }
    }
    let devicePlain = `${DEFAULT_DEVICE_PROFILE.brand}|${DEFAULT_DEVICE_PROFILE.device}|${DEFAULT_DEVICE_PROFILE.model}|${DEFAULT_DEVICE_PROFILE.release}`
    if (this.device) {
      try {
        devicePlain = decodeDeviceInfo(this.device)
      } catch {
        // fall back to generic Android profile string
      }
    }
    const sid = makeSid(this.uid, this.udid, devicePlain)
    const headers = {
      Referer: 'https://learnywhere.cn/bb/dashboard/profile/index',
      'User-Agent': 'Mozilla/5.0'
    }

    interface OverviewApiResponse {
      result_code?: number
      data_body?: {
        learnList?: Array<{ date?: unknown; learnNum?: unknown; reviewNum?: unknown }>
        durationList?: Array<{ date?: unknown; duration?: unknown }>
        total_duration_num?: unknown
        currentTimeMillis?: unknown
      }
      error_body?: { user_msg?: string; dev_info?: string }
    }

    const fetchPart = async (type?: string): Promise<OverviewApiResponse['data_body']> => {
      const url = type
        ? `${OVERVIEW_BASE}?sid=${sid}&type=${encodeURIComponent(type)}`
        : `${OVERVIEW_BASE}?sid=${sid}`
      const res = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(15000)
      })
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`)
      }
      const json = (await res.json()) as OverviewApiResponse
      if (json.result_code !== 200 || !json.data_body) {
        throw new Error(json.error_body?.user_msg || `rc ${json.result_code ?? 'unknown'}`)
      }
      return json.data_body
    }

    const toLearnList = (
      raw?: Array<{ date?: unknown; learnNum?: unknown; reviewNum?: unknown }>
    ): OverviewLearnDay[] =>
      Array.isArray(raw)
        ? raw.map((item) => ({
            date: String(item.date ?? ''),
            learnNum: Number(item.learnNum) || 0,
            reviewNum: Number(item.reviewNum) || 0
          }))
        : []

    const toDurationList = (
      raw?: Array<{ date?: unknown; duration?: unknown }>
    ): OverviewDurationDay[] =>
      Array.isArray(raw)
        ? raw.map((item) => ({
            date: String(item.date ?? ''),
            duration: Number(item.duration) || 0
          }))
        : []

    try {
      const [weekBody, learnMonthBody, durationMonthBody] = await Promise.all([
        fetchPart(),
        fetchPart('learnByMonth'),
        fetchPart('durationByMonth')
      ])
      const data: OverviewData = {
        week: {
          learnList: toLearnList(weekBody?.learnList),
          durationList: toDurationList(weekBody?.durationList),
          totalDurationNum: Number(weekBody?.total_duration_num) || 0,
          currentTimeMillis: Number(weekBody?.currentTimeMillis) || Date.now()
        },
        month: {
          learnList: toLearnList(learnMonthBody?.learnList),
          durationList: toDurationList(durationMonthBody?.durationList)
        },
        fetchedAt: Date.now()
      }
      return { ok: true, data }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  async signIn(): Promise<{
    rc: number
    body: Record<string, unknown>
    err?: V3Response['error_body']
  }> {
    const r = await this.callWithRetry('bb/reward/by-sign-in', {}, 'GET')
    return { rc: r.result_code, body: this.decode(r), err: r.error_body }
  }

  // ---------- Preferences ----------
  async reportPreference(prefs: StudyPreferences): Promise<{
    rc: number
    body: Record<string, unknown>
    err?: V3Response['error_body']
  }> {
    const extra: Record<string, string> = {}
    for (const [k, v] of Object.entries(prefs)) {
      extra[k] = String(v)
    }
    const r = await this.call('2/report/bb/preference', extra, 'POST')
    return { rc: r.result_code, body: this.decode(r), err: r.error_body }
  }

  // ---------- Speech Synthesizer (Official Chinese TTS) ----------
  async synthesizeTts(
    type: 1 | 2,
    content: string,
    word: string
  ): Promise<{ rc: number; path?: string; err?: V3Response['error_body'] }> {
    const r = await this.callWithRetry('speech/synthesizer', { type, content, word }, 'GET')
    const body = this.decode<{ path?: string }>(r)
    return { rc: r.result_code, path: body.path, err: r.error_body }
  }

  // ---------- Wordbooks ----------
  async addUserWordbook(
    bookCode: string,
    bookVersion = 1
  ): Promise<{ rc: number; body: Record<string, unknown>; err?: V3Response['error_body'] }> {
    const r = await this.callWithRetry(
      'bb/user/wordbooks',
      { book_code: bookCode, book_version: bookVersion },
      'POST'
    )
    return { rc: r.result_code, body: this.decode(r), err: r.error_body }
  }

  async wordbooks(isLoggedIn: boolean): Promise<{
    rc: number
    books: RemoteWordBook[]
    studiedCodes?: string[]
    customCodes?: string[]
    err?: V3Response['error_body']
  }> {
    if (isLoggedIn) {
      const r = await this.call('bb/wordbooks/by-update-time', {
        newword: 0,
        matebook: '',
        mainbook: '',
        from: 0
      })
      const body = this.decode<{
        my_tab?: {
          lvl2Tags?: Array<{ name?: string; codeList?: string[] }>
        }
        books?: RemoteWordBook[]
      }>(r)
      const tagMap = new Map<string, string[]>()
      let studiedCodes: string[] = []
      let customCodes: string[] = []
      for (const l2 of body.my_tab?.lvl2Tags || []) {
        const tagName = l2.name || ''
        if (!tagName) continue
        const codes = (l2.codeList || []).map((c) => String(c))
        if (tagName === '学过') studiedCodes = codes
        if (tagName === '自制') customCodes = codes
        for (const key of codes) {
          const existing = tagMap.get(key) || []
          if (!existing.includes(tagName)) existing.push(tagName)
          tagMap.set(key, existing)
        }
      }
      const books: RemoteWordBook[] = (body.books || []).map((b) => {
        const tags = tagMap.get(String(b.code)) || []
        if (b.src === 1 && !tags.includes('自制') && !tags.includes('口令')) {
          tags.push('自制')
        }
        return {
          id: b.id,
          code: String(b.code),
          name: b.name || '',
          desc: b.desc || '',
          count: Number(b.count) || 0,
          url: b.url,
          version: b.version,
          forSale: b.forSale,
          purchased: b.purchased,
          src: b.src,
          myTags: tags
        }
      })
      // Prioritize user's self-made / studied / my_tab books first
      books.sort((a, b) => {
        const score = (item: RemoteWordBook): number => {
          const tags = item.myTags || []
          if (tags.includes('自制')) return 3
          if (tags.includes('学过') || tags.includes('口令')) return 2
          if (tags.length > 0) return 1
          return 0
        }
        return score(b) - score(a)
      })
      return { rc: r.result_code, books, studiedCodes, customCodes, err: r.error_body }
    }
    const r = await this.call('3/bb/wordbooks/for-guest', {}, 'GET')
    const body = this.decode<{
      books?: RemoteWordBook[]
      tabs?: Array<{ lvl2Tags?: Array<{ books?: RemoteWordBook[] }> }>
    }>(r)
    if (Array.isArray(body.books)) {
      return { rc: r.result_code, books: body.books, err: r.error_body }
    }
    const flat: RemoteWordBook[] = []
    const seen = new Set<number>()
    for (const tab of body.tabs || []) {
      for (const l2 of tab.lvl2Tags || []) {
        for (const b of l2.books || []) {
          if (b.id && !seen.has(b.id)) {
            seen.add(b.id)
            flat.push(b)
          }
        }
      }
    }
    return { rc: r.result_code, books: flat, err: r.error_body }
  }

  // ---------- Dictionary ZPK Lookup (works with guest or logged-in token) ----------
  async zpksByWords(words: string[]): Promise<{
    rc: number
    zpks: Array<{ word_id: number; word: string; zpk: string }>
    err?: V3Response['error_body']
  }> {
    const clean = Array.from(
      new Set(words.map((w) => w.trim().toLowerCase()).filter(Boolean))
    ).slice(0, 8)
    if (!clean.length) return { rc: 200, zpks: [] }
    const r = await this.call('bb/zpks/by-words', { words: clean.join(';') }, 'GET')
    const body = this.decode<{
      zpks?: Array<{ word_id?: number; word?: string; zpk?: string }>
    }>(r)
    const list = (body.zpks || [])
      .filter((x) => x.word && x.zpk)
      .map((x) => ({
        word_id: Number(x.word_id) || 0,
        word: String(x.word),
        zpk: String(x.zpk)
      }))
    return { rc: r.result_code, zpks: list, err: r.error_body }
  }
}
