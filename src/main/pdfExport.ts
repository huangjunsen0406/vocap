// Native A4 printable dictation worksheet PDF generator using Electron's built-in Chromium PDF engine (zero external deps).
import { BrowserWindow } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export interface DictationPdfWord {
  w: string
  us?: string
  uk?: string
  meaning: string
}

export interface DictationPdfPayload {
  title: string
  subtitle?: string
  words: DictationPdfWord[]
  includeAnswers?: boolean
  showPhonetics?: boolean
}

const MAX_PDF_WORDS = 3000

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatToday(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function buildDictationWorksheetHtml(payload: DictationPdfPayload): string {
  const totalProvided = payload.words.length
  const words = payload.words.slice(0, MAX_PDF_WORDS)
  const truncated = totalProvided > words.length
  const title = escapeHtml(payload.title || 'Vocap 单词默写纸')
  const includeAnswers = payload.includeAnswers !== false
  const showPhonetics = !!payload.showPhonetics

  const subParts = [
    truncated
      ? `导出前 ${words.length} 词（原列表共 ${totalProvided} 词）`
      : `共 ${words.length} 词`,
    showPhonetics ? '含音标提示' : '纯中文提示',
    includeAnswers ? '含参考答案页' : '不含答案页'
  ]
  const today = formatToday()
  const subtitle = escapeHtml(
    payload.subtitle ? `${payload.subtitle} · ${subParts[0]}` : subParts.join(' · ')
  )

  const promptRows = words
    .map((item, idx) => {
      const phonetic = showPhonetics ? item.us || item.uk || '' : ''
      const meaning = escapeHtml(item.meaning || '（暂无中文释义）')
      return `
        <div class="row">
          <div class="row-top">
            <span class="idx">${idx + 1}.</span>
            <span class="meaning">${meaning}</span>
            ${phonetic ? `<span class="ph">/${escapeHtml(phonetic.replace(/^\/+|\/+$/g, ''))}/</span>` : ''}
          </div>
          <div class="write-line"></div>
        </div>
      `
    })
    .join('')

  const answerRows = words
    .map((item, idx) => {
      const phonetic = item.us || item.uk || ''
      return `
        <tr>
          <td class="ans-idx">${idx + 1}</td>
          <td class="ans-word">${escapeHtml(item.w)}</td>
          <td class="ans-ph">${phonetic ? `/${escapeHtml(phonetic.replace(/^\/+|\/+$/g, ''))}/` : ''}</td>
          <td class="ans-zh">${escapeHtml(item.meaning || '')}</td>
        </tr>
      `
    })
    .join('')

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>${title}</title>
<style>
  @page { size: A4; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
    color: #18181b;
    background: #ffffff;
    font-size: 11.5px;
    line-height: 1.45;
  }
  .header {
    margin-bottom: 14px;
  }
  .header-top {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 12px;
    padding-bottom: 8px;
  }
  .brand {
    font-size: 9px;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: #d97706;
    margin-bottom: 2px;
  }
  h1 {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
    color: #09090b;
    line-height: 1.25;
  }
  .sub {
    font-size: 10px;
    color: #52525b;
    white-space: nowrap;
    flex-shrink: 0;
    padding-bottom: 2px;
  }
  .meta-bar {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
    padding: 7px 10px;
    background: #f8fafc;
    border-top: 1.5px solid #18181b;
    border-bottom: 1px solid #d4d4d8;
    font-size: 10.5px;
    color: #3f3f46;
  }
  .meta-item {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    white-space: nowrap;
  }
  .meta-label {
    color: #52525b;
    font-weight: 500;
  }
  .meta-value {
    color: #18181b;
    font-variant-numeric: tabular-nums;
  }
  .meta-line {
    display: inline-block;
    width: 64px;
    border-bottom: 1px solid #71717a;
    height: 12px;
  }
  .meta-line-sm {
    width: 50px;
  }
  /* Strictly equal 50/50 columns via minmax(0, 1fr) so long meanings NEVER overflow or shrink the page */
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    column-gap: 18px;
    row-gap: 12px;
    width: 100%;
  }
  .row {
    min-width: 0;
    overflow: hidden;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .row-top {
    display: flex;
    align-items: baseline;
    gap: 4px;
    min-width: 0;
    width: 100%;
    min-height: 17px;
    overflow: hidden;
  }
  .idx {
    font-weight: 700;
    color: #71717a;
    min-width: 24px;
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }
  .meaning {
    color: #18181b;
    font-size: 11.5px;
    flex: 1 1 0%;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ph {
    font-size: 9.5px;
    color: #71717a;
    flex: 0 1 auto;
    max-width: 96px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: right;
  }
  .write-line {
    height: 26px;
    margin-left: 28px;
    border-bottom: 1px solid #94a3b8;
  }
  .answer-page {
    page-break-before: always;
    break-before: page;
  }
  .ans-title {
    font-size: 14px;
    font-weight: 700;
    margin: 0 0 10px 0;
    padding-bottom: 6px;
    border-bottom: 1px solid #d4d4d8;
    color: #09090b;
  }
  table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-size: 10.5px;
  }
  tr {
    break-inside: avoid;
    page-break-inside: avoid;
    border-bottom: 0.5px solid #e4e4e7;
  }
  td {
    padding: 4.5px 6px;
    vertical-align: top;
    word-break: break-word;
  }
  .ans-idx {
    width: 36px;
    color: #71717a;
    font-variant-numeric: tabular-nums;
  }
  .ans-word {
    width: 132px;
    font-weight: 700;
    color: #09090b;
  }
  .ans-ph {
    width: 112px;
    color: #71717a;
    font-size: 9.5px;
  }
  .ans-zh {
    color: #3f3f46;
  }
</style>
</head>
<body>
  <div class="header">
    <div class="header-top">
      <div>
        <div class="brand">VOCAP · DICTATION WORKSHEET</div>
        <h1>${title}</h1>
      </div>
      <div class="sub">${subtitle}</div>
    </div>
    <div class="meta-bar">
      <span class="meta-item">
        <span class="meta-label">姓名：</span>
        <span class="meta-line"></span>
      </span>
      <span class="meta-item">
        <span class="meta-label">日期：</span>
        <span class="meta-value">${today}</span>
      </span>
      <span class="meta-item">
        <span class="meta-label">用时：</span>
        <span class="meta-line meta-line-sm"></span>
        <span class="meta-label">分钟</span>
      </span>
      <span class="meta-item">
        <span class="meta-label">得分：</span>
        <span class="meta-line meta-line-sm"></span>
        <span class="meta-value">/ ${words.length}</span>
      </span>
    </div>
  </div>
  <div class="grid">${promptRows}</div>
  ${
    includeAnswers
      ? `<div class="answer-page">
    <h2 class="ans-title">参考答案（Answer Key）· ${title}</h2>
    <table><tbody>${answerRows}</tbody></table>
  </div>`
      : ''
  }
</body>
</html>`
}

export async function exportWorksheetPdf(
  payload: DictationPdfPayload,
  targetPath: string
): Promise<void> {
  if (!payload.words?.length) {
    throw new Error('当前列表中没有可导出的单词')
  }
  const html = buildDictationWorksheetHtml(payload)
  const tmpHtml = path.join(
    os.tmpdir(),
    `vocap-worksheet-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.html`
  )
  const safeHeaderTitle = escapeHtml(payload.title || 'Vocap 单词默写纸')
  let pdfWin: BrowserWindow | null = null
  try {
    await fs.promises.writeFile(tmpHtml, html, 'utf-8')
    pdfWin = new BrowserWindow({
      show: false,
      width: 794,
      height: 1123,
      webPreferences: {
        javascript: false,
        sandbox: true
      }
    })
    await pdfWin.loadFile(tmpHtml)
    const pdfBuf = await pdfWin.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: `<div style="width:100%;padding:0 12mm;font-size:8px;color:#71717a;font-family:-apple-system,PingFang SC,Microsoft YaHei,sans-serif;display:flex;justify-content:space-between;"><span>VOCAP 单词默写纸 · ${safeHeaderTitle}</span><span>${formatToday()}</span></div>`,
      footerTemplate: `<div style="width:100%;padding:0 12mm;font-size:8px;color:#71717a;font-family:-apple-system,PingFang SC,Microsoft YaHei,sans-serif;display:flex;justify-content:space-between;"><span>Vocap</span><span>第 <span class="pageNumber"></span> / <span class="totalPages"></span> 页</span></div>`,
      margins: { top: 0.55, bottom: 0.55, left: 0.45, right: 0.45 }
    })
    await fs.promises.writeFile(targetPath, pdfBuf)
  } finally {
    if (pdfWin && !pdfWin.isDestroyed()) {
      pdfWin.destroy()
    }
    await fs.promises.unlink(tmpHtml).catch(() => {})
  }
}
