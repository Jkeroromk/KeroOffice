// 拉黑 (block) a sender: a MailSenderRule with action 'trash'. Its fromAddr is either one address
// (spam@shop.com) or a whole domain written as '@shop.com'. Mail from a blocked sender is put in the
// trash as it arrives (app/api/mail/ingest), so it never shows up in a list, a push or the AI's work.
//
// Senders rotate addresses and subdomains (promo@shop.com, news@em.shop.com, @e.shop.com...), so
// matching walks up to the parent domain: mail from @em.shop.com is also caught by an '@shop.com'
// rule. The exception is public mailbox providers — blocking one gmail.com sender must never
// become blocking all of gmail.com, so those only ever match the exact address.

const ADDRESS = /^[^\s@<>()",;:]+@[a-z0-9.-]+\.[a-z]{2,}$/
const DOMAIN = /^@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/

/** Domains where many unrelated people share the domain: never widen a block to these. */
const PUBLIC_MAILBOX_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'yahoo.ca', 'yahoo.com.au',
  'ymail.com', 'hotmail.com', 'hotmail.co.uk', 'outlook.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com',
  'qq.com', '163.com', '126.com', 'sina.com', 'sohu.com', 'foxmail.com',
])

/** What a rule may hold: a lowercase address or '@domain'. Anything else is null. */
export function blockTarget(raw: string): string | null {
  const v = raw.trim().toLowerCase().replace(/^mailto:/, '')
  if (v.length > 320) return null
  if (ADDRESS.test(v) || DOMAIN.test(v)) return v
  return null
}

export const isDomainRule = (target: string) => target.startsWith('@')

/**
 * The registrable parent of a domain, as far as we can tell without a public-suffix list:
 * drop leading labels until two remain (em.shop.com -> shop.com). Two-label public suffixes
 * (shop.co.uk) would over-widen to co.uk, so keep three labels for those.
 */
const TWO_LABEL_SUFFIX = /\.(co|com|org|net|ac|gov|edu)\.[a-z]{2}$/
export function parentDomain(domain: string): string {
  const labels = domain.split('.')
  const keep = TWO_LABEL_SUFFIX.test(domain) ? 3 : 2
  return labels.length > keep ? labels.slice(labels.length - keep).join('.') : domain
}

/**
 * The rule keys that would catch mail from this address: itself, its exact domain, and its
 * parent domain (so '@shop.com' catches @em.shop.com). Public mailbox domains only ever
 * produce the exact address — a domain rule for them is never generated or matched.
 */
export function ruleKeys(fromAddr: string): string[] {
  const a = fromAddr.toLowerCase()
  const at = a.lastIndexOf('@')
  if (at <= 0) return [a]
  const domain = a.slice(at + 1)
  if (PUBLIC_MAILBOX_DOMAINS.has(domain) || PUBLIC_MAILBOX_DOMAINS.has(parentDomain(domain))) return [a]
  const keys = [a, `@${domain}`]
  const parent = parentDomain(domain)
  if (parent !== domain) keys.push(`@${parent}`)
  return keys
}

/**
 * The domain-level rule to create when blocking/unsubscribing this address, or null when the
 * address is on a public mailbox domain (exact-address rule only). This is what stops the
 * same sender coming back from promo@ / @em. / @e. variants.
 */
export function domainRuleFor(fromAddr: string): string | null {
  const a = fromAddr.toLowerCase()
  const at = a.lastIndexOf('@')
  if (at <= 0) return null
  const domain = a.slice(at + 1)
  const parent = parentDomain(domain)
  if (PUBLIC_MAILBOX_DOMAINS.has(domain) || PUBLIC_MAILBOX_DOMAINS.has(parent)) return null
  return `@${parent}`
}

/** Is mail from this address blocked by any of these rule keys? */
export const isBlocked = (fromAddr: string, rules: Set<string>) => ruleKeys(fromAddr).some((k) => rules.has(k))
