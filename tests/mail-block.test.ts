// 拉黑 rules (lib/mail/block.ts): one address or a whole '@domain'. Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { blockTarget, isBlocked, ruleKeys } = await import('@/lib/mail/block')

test('a rule is a lowercase address or @domain, nothing else', () => {
  assert.equal(blockTarget(' Spam@Shop.COM '), 'spam@shop.com')
  assert.equal(blockTarget('mailto:a@b.io'), 'a@b.io')
  assert.equal(blockTarget('@Shop.com'), '@shop.com')
  assert.equal(blockTarget('@mail.shop.co.uk'), '@mail.shop.co.uk')
  for (const bad of ['', 'shop', 'shop.com', '@', '@shop', 'a@b', 'a b@c.com', '<a@b.com>', '@sh op.com']) assert.equal(blockTarget(bad), null, bad)
})

test('an address rule catches only that address; a domain rule catches the whole domain', () => {
  assert.deepEqual(ruleKeys('News@Shop.com'), ['news@shop.com', '@shop.com'])
  const one = new Set(['news@shop.com'])
  assert.equal(isBlocked('news@shop.com', one), true)
  assert.equal(isBlocked('deals@shop.com', one), false)
  const all = new Set(['@shop.com'])
  assert.equal(isBlocked('deals@shop.com', all), true)
  assert.equal(isBlocked('deals@notshop.com', all), false)
  assert.equal(isBlocked('deals@mail.shop.com', all), false) // subdomains are their own domain
})
