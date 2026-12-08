// 拉黑 (block) a sender: a MailSenderRule with action 'trash'. Its fromAddr is either one address
// (spam@shop.com) or a whole domain written as '@shop.com'. Mail from a blocked sender is put in the
// trash as it arrives (app/api/mail/ingest), so it never shows up in a list, a push or the AI's work.

const ADDRESS = /^[^\s@<>()",;:]+@[a-z0-9.-]+\.[a-z]{2,}$/
const DOMAIN = /^@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/

/** What a rule may hold: a lowercase address or '@domain'. Anything else is null. */
export function blockTarget(raw: string): string | null {
  const v = raw.trim().toLowerCase().replace(/^mailto:/, '')
  if (v.length > 320) return null
  if (ADDRESS.test(v) || DOMAIN.test(v)) return v
  return null
}

export const isDomainRule = (target: string) => target.startsWith('@')

/** The rule keys that would catch mail from this address: itself and its domain. */
export function ruleKeys(fromAddr: string): string[] {
  const a = fromAddr.toLowerCase()
  const at = a.lastIndexOf('@')
  return at > 0 ? [a, a.slice(at)] : [a]
}

/** Is mail from this address blocked by any of these rule keys? */
export const isBlocked = (fromAddr: string, rules: Set<string>) => ruleKeys(fromAddr).some((k) => rules.has(k))
