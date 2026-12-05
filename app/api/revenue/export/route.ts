import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { currentMode } from '@/lib/revenue/config'
import { entriesIn, parsePeriod } from '@/lib/revenue/report'
import { addMonths, dayOf, monthStart, periodMonths } from '@/lib/revenue/time'

// GET /api/revenue/export?period=…&anchor=… — every entry of the period as CSV, for taxes.
// Owner only. Amounts in dollars; sales tax in its own column and never inside 总额 / 到手.

export const runtime = 'nodejs'

const CAT: Record<string, string> = { project: '建站项目', care: '月费维护', app: 'App 收入', fee: '平台费' }
const KIND: Record<string, string> = {
  deposit: '定金', final: '尾款', addon: '加购', payment: '付款', subscription: '月费', refund: '退款',
  dispute: '争议扣款', app_month: '月度结算', platform_fee: '平台服务费',
}

/** A text cell: quoted, and never read as a formula by a spreadsheet. */
function text(v: string | null | undefined): string {
  let s = String(v ?? '')
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}
const usd = (c: number) => (c / 100).toFixed(2)

export async function GET(req: NextRequest) {
  if (!(await requireOwner())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const mode = currentMode()
  if (!mode) return NextResponse.json({ error: 'Not configured' }, { status: 404 })
  const { period, anchor } = parsePeriod(req.nextUrl.searchParams.get('period'), req.nextUrl.searchParams.get('anchor'))
  const months = periodMonths(period, anchor)
  const rows = (await entriesIn(mode, monthStart(months[0]), monthStart(addMonths(months[months.length - 1], 1)))).reverse()

  const head = ['日期', '来源', '类别', '类型', '客户/App', '项目', '说明', '币种', '总额(不含税)', '销售税', '手续费', '到手净额', '参考号']
  const lines = [head.map(text).join(',')]
  const sum = { gross: 0, tax: 0, fee: 0, net: 0 }
  for (const r of rows) {
    sum.gross += r.gross
    sum.tax += r.tax
    sum.fee += r.fee
    sum.net += r.net
    lines.push(
      [
        text(dayOf(r.occurredAt)), text(r.source === 'stripe' ? 'Stripe' : 'RevenueCat'), text(CAT[r.category] ?? r.category),
        text(KIND[r.kind] ?? r.kind), text(r.party), text(r.project), text(r.description), text(r.currency.toUpperCase()),
        usd(r.gross), usd(r.tax), usd(r.fee), usd(r.net), text(r.ref),
      ].join(','),
    )
  }
  lines.push([text('合计'), '', '', '', '', '', '', '', usd(sum.gross), usd(sum.tax), usd(sum.fee), usd(sum.net), ''].join(','))

  const name = `revenue-${period}-${anchor}${mode === 'live' ? '' : `-${mode}`}.csv`
  // BOM so Excel opens the Chinese headers as UTF-8
  return new NextResponse('﻿' + lines.join('\r\n') + '\r\n', {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${name}"`,
      'cache-control': 'no-store',
    },
  })
}
