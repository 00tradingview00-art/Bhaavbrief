const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "2026-12-18" → "18 Dec". A stored YYYY-MM-DD session key is already an IST
// trading date — label it directly rather than round-tripping it through a Date,
// which would shift it a day under the UTC-default serverless runtime.
export function sessionLabel(date: string): string {
  const [, month, day] = date.split('-')
  return `${Number(day)} ${MONTHS[Number(month) - 1] ?? ''}`.trim()
}
