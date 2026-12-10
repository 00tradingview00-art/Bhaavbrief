# BhaavBrief — Execution Plan v2 (Verified + Expanded)

> Repo: `00tradingview00-art/bhaavbrief` (Next.js 15 App Router, TypeScript, Vercel).
> v1 generated 2026-12-10 from a live GA4 audit + repo inspection. **This v2 supersedes v1**: every claim in v1 was re-verified directly against the repo at commit `5ee2991` (2026-12-09), two factual errors were found and fixed, one claim could not be substantiated and is flagged, and several gaps not covered by v1 have been added. Read Section 0 first — it lists exactly what changed from v1 so nothing gets re-chased or silently dropped.
> **WhatsApp/Telegram, in any form — consumer distribution channel or the G-12/monitoring alert wiring in old Section 3.3 — is out of scope right now per explicit user decision (2026-12-10).** Do not revisit either until the user raises it. This plan does not spend any further effort there.

---

## 0. What changed from v1 — corrections and additions

**Corrections (v1 was wrong or stale on these):**

1. **M-08 naming collision.** v1's proposed new price-parity check was called "M-08." M-08 already exists in `synthetic-monitor.mjs` (pipeline heartbeat via `/api/health`). Renamed to **M-09** everywhere below.
2. **Section 4.2's Pro-value framing was wrong.** v1 sold live Black-76 Greeks as the Pro differentiator. In the actual code (`components/mcx/OptionChain.tsx`), Greeks are **free for everyone** — `showGreeks` is a plain UI toggle, not gated by `isPro`. Only the **IV Skew** and **Volatility** tabs are genuinely Pro-gated. Section 4 below is corrected to build conversion messaging around what's actually paywalled: Strategy Builder, Basis Dashboard, Weekly Catalyst research, and those two gated analytics tabs — not Greeks.
3. **`lib/prices.ts` consumer list was stale.** v1 listed 13 files; the actual count is 14 — it omitted `LivePricesProvider.tsx` and `visuals/MarketPulse.tsx`. The M-09 price-parity check (3.1) must be scoped from a fresh grep at implementation time, not copied from either list.
4. **"Alert fatigue is a named concern in the repo's own postmortem culture" is overstated.** No such text exists in `docs/postmortems/`. There *is* real tolerance-band discipline in code (`synthetic-monitor.mjs`'s gold-price spread tolerance), which is the actual basis for 3.1/M-09's conservative-threshold instruction — just not a documented incident.

**Flagged, not corrected — needs your input, not mine:**

5. **"33-firm broker outreach database, already built" (old 6.3) could not be found anywhere in the repo** — no file under `data/`, `scripts/`, or `docs/` matches. It may live outside the repo (a spreadsheet, Notion, CRM) — in which case fine, just point future-Claude at it when the task starts — or it may be a leftover from the "written from memory" problem v1's own Section 2 says it already corrected elsewhere. **Treat the task in 6.3 as pending confirmation, not ready to execute**, until you've located it or decided it needs to be built from scratch.

**New, not in v1 at all (added based on what the verification pass surfaced):**

6. **Pro churn/renewal rate is untracked.** v1's entire conversion section is acquisition-only (0.1% signup rate). Nothing measures whether people who go Pro actually renew. See 4.0.
7. **PostHog session replay is wired but unused for diagnosis.** v1's own verification checklist asks whether a live PostHog project exists, then proceeds to plan CTA changes from aggregate `trackSectionSeen` data alone. If a live project exists, watch real replay sessions first. See 4.1.
8. **No split between "doesn't reach checkout" and "reaches checkout, abandons payment."** Both `trackBeginCheckout` and `trackProPurchase` already fire — this is a free query against existing data, not new instrumentation. See 4.2.
9. **No technical SEO / Core Web Vitals baseline**, despite organic being 57% of sessions and the GEO/AEO bet in Section 6 depending on the same crawl surface. See 3.5.
10. **No compliance-monitoring cadence** paired with the editorial-voice recommendation (old 6.2), given SEBI's tightening posture on financial influencers in India. See 6.2.
11. **No rollout/rollback gate for the "ship one at a time" experiments.** Direct-to-main pushes every change to 100% of traffic immediately; nothing defines when to revert a CTA/trial experiment that makes conversion worse. See Section 1.

---

## 1. Sequencing rule — non-negotiable

**Production → Conversion → Retention → Distribution. Never the reverse, never in parallel.**

Proof this matters: a late-November traffic spike (up to 248 sessions/day) converted *worse* than baseline. Pushing more people into a broken funnel doesn't fix the funnel — it wastes the traffic. Distribution is the last layer to scale, not the first thing to try. Don't start Priority 2 work until Priority 1 is clear; don't start Priority 4 until Priority 2 is shipped and measured.

**No new scanners, dashboards, or terminal features until the Priority 1 defect count is zero.** Six months of tooling (VOLSCAN, JARVIS, Bhaav Terminal, the 3-Day Exhaustion scanner) already shipped while conversion sat at 0.1% — don't repeat that pattern.

**Rollback gate for every conversion/retention experiment (new in v2):** before shipping any change from Section 4 or 5 to 100% of traffic, define in advance the metric and threshold that triggers a revert (e.g., "if 7-day Pro conversion drops below current baseline for 3 consecutive days, revert"). Direct-to-main means there is no staged rollout to fall back on — the revert trigger has to be a decision made *before* shipping, not improvised after a bad week.

---

## 2. Retracted / corrected claims from the original draft — do not re-investigate these

All six re-verified true as of commit `5ee2991` (2026-12-09):

| Original claim | Verified status | What's actually true |
|---|---|---|
| "USDINR hardcode bug corrupting prices" | **False** | `lib/prices.ts:315` has `USDINR_MIN=82 / USDINR_MAX=110` sanity bounds. Retracted. |
| "Auto-commit to main is unwired" | **False** | Direct-to-main commits are deliberate, documented design (`CLAUDE.md`), not a gap. |
| "Publication Gate needs to become a hard CI gate" | **False** | Hard exit-code contract confirmed (`validate-brief.mjs`), backed by G-12 human-approval (`scripts/apply-human-gate.mjs`), synthetic monitors, and `post-deploy-smoke.yml`. |
| "Conversion funnel isn't instrumented" | **False** | Fully wired in production — confirmed by call-site grep, not just function definitions. The 0.1% figure is real, accurately measured data. |
| "Telegram first for distribution" | **Superseded by direction, and now entirely out of scope** | User decided against WhatsApp/Telegram as a distribution channel *and* has deferred the separate alerting-wiring question (old 3.3) indefinitely. No further work here until raised again. |
| "Add a daily self-grading `/track-record` page" | **Already tried, already failed** | Confirmed via git log: removed 2026-08-31, commit `4a1bd8e7`, "thin sample was undermining credibility." Don't rebuild the same shape (see Section 5 for the correct version). |

---

## 3. Priority 1 — Production (fix before any feature work)

### 3.1 Reconcile the two live-price paths (real ownership-map gap)
- `lib/snapshot.ts` is the canonical source used by brief generation, the Publication Gate, and `/api/health`.
- `lib/prices.ts` is a **second, independent fetch path**, read by **14 confirmed consumers** (re-derive the exact list via `grep -rl "lib/prices" app components lib` at implementation time — don't copy either the v1 or v2 list, both will drift).
- Nothing currently checks that the two agree — they can silently drift (ticker shows a different number than the brief text generated minutes earlier).
- **Task:** Add `scripts/lib/priceParityCheck.mjs` as synthetic-monitor check **M-09** (not M-08 — that slot is taken), following the exact pattern of the existing checks. Per-instrument diff between the two sources; alert past a tolerance band. Tighter band for gold/silver, wider for volatile MCX contracts — keep it conservative; `synthetic-monitor.mjs`'s existing gold-spread tolerance is the right model to copy.

### 3.2 Live risk-free rate for Black-76 Greeks — investigated 2026-12-10, deprioritized
- `lib/options.ts:38` has an explicit in-code TODO (`D-11`) for this — currently defaults to the RBI repo rate (`lib/rbiRepoRate.js`), manually updated after each MPC decision (~6x/year), with staleness already monitored by M-05. No live MIBOR/T-bill feed.
- **Investigated and found infeasible as a clean automated fetch:**
  - Neither FBIL's overnight MIBOR nor RBI's own 91-day T-bill cutoff yield has a documented JSON/API endpoint — both are published only as HTML tables or PDFs.
  - RBI's own site has no stable "latest issue" URL for either the Weekly Statistical Supplement or individual T-bill auction results — every page/PDF is keyed by an ID that changes week to week and isn't predictable in advance.
  - **Confirmed by direct fetch attempt:** RBI's auction-result PDFs (`rbidocs.rbi.org.in/.../PR*.PDF`) are CAPTCHA-gated — a fetch against the most recent (Dec 9, 2026) 91-day result returned RBI's bot-check challenge page instead of PDF content, not a parsing-format problem but an automation block at the document layer. Not viable for a weekly GitHub Actions cron job without defeating RBI's own anti-automation measure, which this plan will not do.
  - A paid-vendor path (Twelve Data, already used elsewhere in this repo) was considered but needs a real symbol confirmed against a live `TWELVE_DATA_API_KEY` before any code gets built on it — unconfirmed as of this writing.
- **Decision (2026-12-10):** deprioritized. The current RBI-repo-rate constant stays, already correctly wired and already monitored for staleness by M-05. Revisit only if a real, documented, non-CAPTCHA data source is confirmed later (e.g. the Twelve Data symbol check above) — don't re-attempt scraping RBI's own site.

### 3.3 ~~Telegram secrets wiring~~ — deferred, out of scope
Removed from this plan per 2026-12-10 user decision. Do not investigate or implement until explicitly re-opened.

### 3.4 Clear the 16 open defects by tier, not all at once
- **S1 (site-breaking):** this week.
- **S2 (functional but degraded):** within two weeks.
- **S3 (cosmetic):** batch into one monthly cleanup sprint — explicitly deprioritized.
- (Defect count/tiering is tracked externally — GitHub Issues — and wasn't re-verifiable from the repo alone; confirm current count before committing to the weekly schedule.)

### 3.5 Technical health baseline (new in v2)
- Neither Core Web Vitals nor crawlability has a baseline anywhere in the repo or plan, despite organic search being 57% of sessions and the entire GEO/AEO bet in Section 6 riding on the same crawl surface.
- **Task:** Run a Lighthouse/PageSpeed Insights pass on the brief page and `/pro`, and a crawl-error check (Search Console coverage report) before investing further in either the CTA work (4.x) or the SEO niche-down work (6.3) — a slow or poorly-indexed page undercuts both independent of any copy or pricing change made on top of it. One-time baseline, re-check quarterly, not a new ongoing system.

---

## 4. Priority 2 — Conversion (the 0.1% is the real emergency)

**Current funnel (live GA4 data, last 30 days):** Sessions 4,049 → Engaged Sessions 1,758 (43.4%) → Pro Conversions 4 (**0.1%**). 57% of sessions engage with the content; almost none convert. The break sits between "reads the brief" and "becomes Pro," not in getting people to the site.

### 4.0 Diagnose revenue retention before spending on acquisition (new in v2)
- v1's entire conversion section is acquisition-only. Nothing in it asks whether people who *do* convert stick around. If churn on existing Pro subscribers is high, every fix below just fills a leakier bucket faster.
- **Task:** Pull Cashfree subscription data for renewal/churn rate on the ₹333/month and ₹2,999/year tiers — this is existing payment-provider data, not new instrumentation. Add as a scorecard row (Section 7) alongside the acquisition conversion rate. If churn turns out to be the bigger problem, it reorders everything below it.

### 4.1 Diagnose before hypothesizing — use session replay, not just aggregates (new in v2)
- Confirmed: `PostHogProvider` is wired into `app/layout.tsx`, `SubscribeForm.tsx`, and `CopyLinkButton.tsx`. If a live `NEXT_PUBLIC_POSTHOG_KEY` project exists (per the Section 9 checklist item), watch actual replay sessions of users who engaged (43.4%) but didn't convert — this is a faster, more concrete diagnostic than inferring intent from `trackSectionSeen` aggregates alone, and it's data that's already being collected either way.
- **Task:** Do this *before* committing to the CTA-placement hypothesis in 4.5 — it may change where the CTA should actually go, or surface a UX problem the aggregate data can't show (e.g., a confusing step, not just a missing prompt).

### 4.2 Split "never reaches checkout" from "abandons at payment" (new in v2)
- `trackBeginCheckout` and `trackProPurchase` both already fire in production (`ProCheckout.tsx` / `ProPaidPoller.tsx`) — pulling the ratio between them is a GA4 query against existing data, zero new engineering.
- **Task:** Get this number before deciding between the CTA-placement fix (4.5) and the trial-mechanic fix (4.5) — they solve different problems. A low begin-checkout rate means the funnel's problem is upstream (CTA/messaging, matches 4.5's first task). A high begin-checkout-but-low-purchase rate means the problem is at the payment step itself (card friction, trust signals, Cashfree UX — not something either of 4.5's current tasks fixes).

### 4.3 Confirmed: funnel instrumentation is already fully wired — don't rebuild it
Verified by checking actual call sites, not just function definitions in `lib/analytics.ts`:
- `ProCheckout.tsx` → `trackViewItem`, `trackAddToCart`, `trackBeginCheckout`, `trackProPurchase`
- `ProPaidPoller.tsx` → `trackProPurchase` (fires only on confirmed `isPro:true`, never on the bare `/pro?paid=1` redirect — de-duped via sessionStorage keyed on Cashfree `merchantSubId`)
- `EmailCaptureModal.tsx` → `trackSubscribeShown`
- `SubscribeForm.tsx` → `trackSubscribe`, `trackSubscribeCompleted`
- `BriefScrollTracker.tsx` → `trackSectionSeen` (per-section), `trackBriefReadComplete`

All five funnel stages are live in production. **The 0.1% is real, accurately measured data — treat it as ground truth, not as a tracking artifact.**

### 4.4 What Pro already is — corrected value prop (v1 had this wrong)
- `/pro` page is fully built: Cashfree checkout, JSON-LD Service/Offer schema already implemented.
- **Pricing (live, confirmed):** ₹33/day · ₹333/month (save ₹657) · ₹2,999/year (save ₹997).
- **Free (confirmed in code):** daily auto-generated brief, live prices, event calendar, full option chain **including Greeks** (the toggle is free for everyone, not Pro-gated), educational library.
- **Pro (actually gated, confirmed in `OptionChain.tsx`):** IV Skew tab, Volatility tab, 12-template Strategy Builder, Basis Dashboard, Weekly Catalyst research. **Greeks are not a Pro differentiator as the code stands today — do not write conversion copy around them.**

### 4.5 Tasks — ship one at a time, measure in between, never bundle
- [ ] **CTA placement.** Use the 4.0/4.1/4.2 diagnostics above to find where readers actually drop off and whether the gap is upstream or at payment, then place one specific, high-contrast CTA accordingly — not the generic top-nav "Subscribe" link converting at 0.1% today.
- [ ] **Remove the card-first barrier.** Add a 7-day free trial that asks only for an email, not a card, before the Cashfree flow — only if 4.2's diagnostic shows the drop-off is at the payment step, not upstream.
- [ ] **Reframe pricing context (no price change needed).** Commodity tip/advisory services in this market run ₹500–₹2,000/month — ₹333/month and ₹2,999/year already undercut that. Build this copy around the *corrected* 4.4 value prop (Strategy Builder / Basis Dashboard / Weekly Catalyst / gated analytics), not Greeks.
- **Ship order:** diagnostics (4.0–4.2) first → CTA change alone → measure two weeks against the rollback trigger defined in Section 1 → then the trial mechanic (only if payment-step friction is confirmed) → measure again.

---

## 5. Priority 3 — Retention (measure what's happening in the inbox)

The daily brief is consumed in Brevo, not on the website — site sessions are the wrong primary retention signal.

- [ ] **Segment the Brevo list by engagement, not just size.** Active (opened last 7 days) / lapsing (14–30 days no open) / dead (30+ days). Add a day-14 re-send and a day-30 list-hygiene pass.
- [ ] **Read Brevo campaign performance — currently write-only.** Confirmed: neither `send-newsletter.js` nor `send-edge-scoreboard.mjs` calls `GET /emailCampaigns/{id}`. Add `scripts/fetch-email-stats.mjs` on a daily cron, writing into the existing flat-JSON `data/` layer, surfaced in the weekly scorecard (Section 7).
- [ ] **Add a public `/scoreboard` page — do not rebuild `/track-record`.** Confirmed removed 2026-08-31 for sample-size reasons. The already-built weekly "Edge Scoreboard" email (`weekly-scoreboard.yml`, confirmed exists) is the right-sized version — render it as a static, indexable page showing **only the rolling 90-day aggregate, never per-call detail.**

---

## 6. Priority 4 — Distribution (website + AI-visible surfaces, not community channels)

**User's direction (2026-12-10, reaffirmed):** no WhatsApp, no Telegram consumer channel, and no further time on the Telegram alerting-wiring question either. Both are fully out of scope for this plan.

### 6.1 GEO/AEO — the actual distribution bet
- GA4's "AI Assistant" referral channel is small but outperforms every other channel: 143 sessions/30 days, 60.8% engagement, 1 of 4 total conversions — highest per-session conversion rate of any channel.
- `app/llms.txt/route.ts` confirmed to exist (158 lines, FAQ-structured, pricing included) — infrastructure is ahead of where this channel is being treated strategically. (The "25 education guides" figure in v1 wasn't independently confirmed from the route file — low-stakes, re-check against `content/learn` if it matters for copy.)
- [ ] Keep `llms.txt` current as the site grows.
- [ ] Restructure brief opening paragraphs to be fact-dense and directly quotable — writing-convention change, not a redesign. Depends on the 3.5 technical-health baseline being clean first (a crawlable-but-slow or poorly-indexed page undercuts this regardless of copy quality).
- [ ] Track "AI Assistant" sessions as its own scorecard line and treat it as a channel to deliberately grow.

### 6.2 Website / content fixes
- [ ] **TL;DR block.** A genuinely standalone 3-bullet, 15-second summary at the top of every brief, serving the low-intent scroller segment without sacrificing depth for the high-intent reader. Verify with `trackSectionSeen` data whether readers currently reach section two before building further on this.
- [ ] **Consistent editorial voice.** A consistent, named (pseudonymous is fine) editorial voice recognizable across days — cheap relative to the trust gain, given only ~6% of Indian finfluencers are SEBI-registered yet 82% of retail investors act on their content anyway.
- [ ] **Compliance check paired with the above (new in v2).** As the voice gets more personal/recognizable, pair it with a periodic check (suggest quarterly) that the "not SEBI registered" disclosure stays prominent and the content doesn't drift toward anything that reads as individualized advice. SEBI's posture on financial influencers in India has been tightening — this is cheap insurance against a strategy that otherwise deliberately builds personality-driven trust.

### 6.3 Remaining distribution tasks
- [ ] **Redirect Instagram Reels toward proof, not commentary.** Post self-graded Perfect Setup result screenshots (from Section 5's scoreboard data) instead of generic market commentary.
- [ ] **Niche down SEO, don't widen it.** Target long-tail, high-intent terms tied to BhaavBrief's own terminology rather than broad "commodity news" terms (Moneycontrol/ET are structurally unwinnable there near-term — see Appendix).
- [ ] **Broker outreach database — status unconfirmed (see Section 0, item 5).** v1 claimed a "33-firm broker outreach database, already built." This could not be located anywhere in the repo. **Do not commit to the 5-contacts/week cadence until you've confirmed where this actually lives** (external spreadsheet/CRM, or needs to be built from scratch). If it needs building, that's a real task to add here, not a zero-effort one.

### 6.4 Explicitly not doing
A native app, a WhatsApp or Telegram subscriber channel (or further alerting-wiring work there — fully deferred), chasing Instagram follower count as a goal in itself, or competing with Moneycontrol/ET on broad commodity-news terms.

---

## 7. Weekly scorecard — metrics to track/wire up

| Metric | Source | Current | Trigger | If breached |
|---|---|---|---|---|
| Pro conversion rate (acquisition) | GA4 | 0.1% | Below 1% at week 8 | Revisit CTA, then trial, then pricing — in that order |
| **Pro renewal/churn rate** *(new)* | Cashfree | Not yet tracked (4.0) | Churn above a to-be-set baseline | Prioritize retention fix over further acquisition spend |
| **Checkout abandonment (begin→purchase)** *(new)* | GA4 | Not yet pulled (4.2) | — | Determines whether CTA or payment-UX fix is the right next move |
| Organic sessions / month | GA4 | ~2,300 | Any month-over-month drop | Audit for indexing/ranking changes within 48 hours |
| Email open rate | Brevo | Not yet tracked (Section 5) | Below 35% once tracked | Fix subject lines and sender reputation first |
| AI Assistant channel sessions | GA4 | 143/30 days, 60.8% engagement | Flat or declining month-over-month | Audit `llms.txt` freshness and brief opening-paragraph structure |
| Open S1/S2 defects | GitHub | 16 total (unverified count, external) | Any S1/S2 open past 2 weeks | Stop all other work until cleared |
| **Core Web Vitals / crawl errors** *(new)* | PageSpeed / Search Console | Not yet baselined (3.5) | Any regression after a ship | Fix before shipping further CTA/SEO copy changes |
| Instagram followers | Platform | Under 1,000 | Tracked only, not targeted | No action — not a priority metric |

---

## 8. 90-day sequencing

- **Weeks 1–2:** Production (Section 3, including the new 3.5 technical-health baseline).
- **Weeks 2–5:** Conversion (Section 4) — diagnostics (4.0–4.2) first, then the CTA/trial tasks — starts only once production is stable.
- **Weeks 3–6:** Retention (Section 5) — can overlap with the tail of conversion work.
- **Weeks 5–10:** Distribution (Section 6) — only scales once conversion is proven; running it earlier is exactly what produced the November traffic spike that converted worse than baseline.
- **Week 12:** Review every row in the scorecard (Section 7) together. Whatever hasn't moved gets cut, not iterated on again.

---

## 9. Verification checklist — do these before writing code

- [ ] Check the PostHog dashboard for a live project key behind `NEXT_PUBLIC_POSTHOG_KEY` (confirmed present in `.env.example`, confirmed wired in the three named files). If live, run 4.1's session-replay review before 4.5's CTA task.
- [ ] Check the GA4 Admin UI: is `subscribe` actually marked as a "Key Event"? If not, the real conversion rate could be better than 0.1%.
- [ ] Confirm where the 33-firm broker outreach database (6.3) actually lives, or whether it needs to be built.

---

## 10. Open disagreements / what's not settled

- M-09 (Section 3.1) adds one more alert to a system where the existing tolerance-band discipline is a real but informal design instinct, not a documented postmortem incident (corrected in v2 — see Section 0.4) — keep the threshold conservative regardless.
- WhatsApp/Telegram, in every form, is fully out of scope per 2026-12-10 user decision — not revisited in v2, and not to be revisited again without the user raising it first.

---

## Appendix — why SEO is niched down, not widened (competitive context)

Moneycontrol is owned by Network18 (Reliance-backed) — 26-year domain age, TV cross-promotion, conglomerate-scale backing. Competing on broad "commodity news" or aggregate-traffic terms is structurally unwinnable near-term regardless of content quality. The giants barely specialize in MCX-specific commentary, though — that's the real, winnable niche, and it's why Section 6.3's SEO task targets long-tail, MCX-specific terminology instead of broad terms.
