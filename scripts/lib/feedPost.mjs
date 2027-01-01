/**
 * scripts/lib/feedPost.mjs — writes a price alert from checked facts.
 *
 * No AI writes any part of it. The old alerts gave the model news headlines and
 * asked it to name the cause, and it invented causes, levels and records. An
 * alert now says what moved, what moved with it, how unusual that is, and what
 * is scheduled next. It says so when no cause is confirmed.
 */

const inr = (n, d) => `₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })}`
const usd = n => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const pct = n => `${Math.abs(n).toFixed(2)}%`
const FLAT = 0.05 // % — smaller than this is "little changed"
const move = n => (Math.abs(n) < FLAT ? 'little changed' : `${n > 0 ? 'up' : 'down'} ${pct(n)}`)

const ist = (date, opts) => date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', ...opts })
const time = date => ist(date, { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase()
const day = date => ist(date, { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')

function whatMoved(f) {
  const gap = Math.abs(f.gapPts)
  if (gap < 0.5) return `The world price and the rupee together account for almost all of the ${f.name} move.`
  const side = Math.abs(f.pct) > Math.abs(f.worldInRupeesPct) ? 'more' : 'less'
  return `${f.name} has moved ${gap.toFixed(2)} points ${side} than the world price in rupees. MCX and the US market close at different times, so a small gap is normal.`
}

function howUnusual({ rank }) {
  if (!rank) return null
  const { sessions, bigger } = rank
  if (bigger === 0) return `None of the ${sessions} recent sessions we compared ended with a bigger move, up or down.`
  return `Of the ${sessions} recent sessions we compared, ${bigger} ended with a bigger move, up or down.`
}

function whatIsNext(f) {
  const lines = f.calendar.next.map(e => `- ${e.name}: ${day(e.at)}, ${time(e.at)} IST`)
  const expiry = new Date(`${f.expiry}T12:00:00+05:30`)
  if (expiry - f.at < 8 * 86_400_000) lines.push(`- This ${f.name} contract expires on ${day(expiry)}`)
  return lines
}

export function postTitle(f) {
  return `${f.name} ${move(f.pct)} to ${inr(f.price, f.decimals)}, ${f.world.name} ${move(f.world.pct)}`
}

/** The complete MDX file for one alert. */
export function writePost(f, now) {
  const due = f.calendar.dueToday.map(e => `The ${e.name} was due today at ${time(e.at)} IST. `).join('')
  const unusual = howUnusual(f)
  const next = whatIsNext(f)
  const description = `${f.name} is at ${inr(f.price, f.decimals)} per ${f.perWord}, ${move(f.pct)} today. ${f.world.name} is ${move(f.world.pct)} and the dollar is ${move(f.rupee.pct)} against the rupee.`

  return `---
title: "${postTitle(f)}"
description: "${description}"
date: "${now.toISOString()}"
time: "${time(now).toLowerCase()}"
edition: "${f.isHawk ? 'hawk-scan' : 'flash'}"
commodity: "${f.name}"
tags: ["${f.name}"]
priceAtPublish: ${f.price}
source: "BhaavBrief"
---

**What happened**

${f.name} is trading at **${inr(f.price, f.decimals)}** per ${f.perWord}, **${move(f.pct)}** from its previous close of ${inr(f.prevClose, f.decimals)}. That is ${inr(f.change, f.decimals)} per ${f.perWord}, or ${inr(f.perLot, 0)} on one lot of ${f.lotName}.

**What moved with it**

- ${f.world.name}: ${move(f.world.pct)} at ${usd(f.world.price)}/${f.world.per}
- US dollar against the rupee: ${move(f.rupee.pct)} at ${inr(f.rupee.price, 2)}
- World price in rupees: ${move(f.worldInRupeesPct)}

${whatMoved(f)}

**Why it moved**

${due}We have not confirmed a cause for this move, so we are not naming one.
${unusual ? `\n**How unusual is it**\n\n${unusual}\n` : ''}${next.length ? `\n**What comes next**\n\n${next.join('\n')}\n` : ''}
[See the live ${f.name} price](/commodities/${f.page})

*Prices at ${time(f.at)} IST. The MCX and world prices come from separate sources and were checked against each other before publishing. This is information, not advice.*
`
}
