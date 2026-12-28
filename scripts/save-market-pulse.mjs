// Saves one day's Market Pulse reading to data/market-pulse-history.json.
// Run by .github/workflows/save-market-pulse.yml, started by the nightly
// /api/cron/iv-snapshot with the values it has just calculated.
import fs from 'node:fs'
import { addReading, formatHistory } from './lib/marketPulseHistory.mjs'

const FILE = new URL('../data/market-pulse-history.json', import.meta.url)
const { PULSE_DATE: date, PULSE_IVIX: ivix, PULSE_VOL_PREMIUM: volPremium } = process.env

const history = addReading(JSON.parse(fs.readFileSync(FILE, 'utf8')), { date, ivix, volPremium })
fs.writeFileSync(FILE, formatHistory(history))
console.log(`Saved Market Pulse reading for ${date} (${history.length} days)`)
