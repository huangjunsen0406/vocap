// 「概览 / 学习轨迹」导出 JSON 的组装逻辑（纯函数，便于单独测试）
import type { OverviewData } from '@shared/types'

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function localDateISO(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function isoWithOffset(d: Date): string {
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const abs = Math.abs(off)
  return (
    `${localDateISO(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}` +
    `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`
  )
}

/** 生成「概览 / 学习轨迹」导出 JSON */
export function buildOverviewExport(data: OverviewData, uid: string): Record<string, unknown> {
  const now = new Date()
  const learnW = data.week.learnList || []
  const durW = data.week.durationList || []
  let weekLabelsOk = true
  const week = learnW.map((row, i) => {
    const back = learnW.length - 1 - i
    const d = new Date(now)
    d.setDate(d.getDate() - back)
    const expectedPadded = back === 0 ? '今日' : localDateISO(d).slice(5)
    const expectedUnpadded = back === 0 ? '今日' : `${d.getMonth() + 1}-${d.getDate()}`
    if (row.date !== expectedPadded && row.date !== expectedUnpadded) weekLabelsOk = false
    const out: Record<string, unknown> = {
      date: row.date,
      learn: row.learnNum ?? 0,
      review: row.reviewNum ?? 0,
      date_iso: localDateISO(d)
    }
    if (durW[i]?.date === row.date) out.duration_minutes = durW[i].duration ?? 0
    return out
  })

  const learnM = data.month.learnList || []
  const durM = data.month.durationList || []
  let monthLabelsOk = true
  const month = learnM.map((row, i) => {
    const back = learnM.length - 1 - i
    let y = now.getFullYear()
    let m = now.getMonth() - back
    while (m < 0) {
      m += 12
      y -= 1
    }
    const expectedPadded = back === 0 ? '本月' : pad2(m + 1)
    const expectedLocal = back === 0 ? '本月' : `${m + 1}月`
    if (row.date !== expectedPadded && row.date !== expectedLocal) monthLabelsOk = false
    const out: Record<string, unknown> = {
      index: i,
      date: row.date,
      learn: row.learnNum ?? 0,
      review: row.reviewNum ?? 0,
      month_iso: `${y}-${pad2(m + 1)}`
    }
    if (durM[i]?.date === row.date) out.duration_minutes = durM[i].duration ?? 0
    return out
  })

  const todayLearn = learnW[learnW.length - 1]
  const todayDur = durW[durW.length - 1]
  const info: Record<string, unknown> = {
    exported_at: isoWithOffset(now),
    uid,
    source:
      uid === 'local' ? 'local-sqlite' : 'https://learnywhere.cn/api/bb/dashboard/profile/search',
    today: {
      learn: todayLearn?.learnNum ?? 0,
      review: todayLearn?.reviewNum ?? 0,
      duration_minutes: todayDur?.duration ?? 0
    },
    total: {
      duration_minutes: data.week.totalDurationNum ?? 0,
      learn_last_48_months: learnM.reduce((s, r) => s + (r.learnNum ?? 0), 0)
    },
    week,
    month,
    raw: {
      week: {
        learnList: data.week.learnList,
        durationList: data.week.durationList,
        total_duration_num: data.week.totalDurationNum,
        currentTimeMillis: data.week.currentTimeMillis
      },
      learnByMonth: { learnList: data.month.learnList },
      durationByMonth: { durationList: data.month.durationList }
    }
  }
  if (!weekLabelsOk) {
    for (const r of week) delete r.date_iso
    info.week_labels_note = '接口 label 与本地日期推算不一致，已省略 date_iso'
  }
  if (!monthLabelsOk) {
    for (const r of month) delete r.month_iso
    info.month_labels_note = '接口 label 与本地月份推算不一致，已省略 month_iso'
  }
  return info
}
