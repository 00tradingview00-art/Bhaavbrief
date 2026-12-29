'use client'

import { useEffect, useState } from 'react'

let request: Promise<boolean> | null = null

// One request per page load, shared by the notice and the three plan cards.
// An unanswered check never hides the buttons: checkout itself refuses safely.
function fetchAvailable(): Promise<boolean> {
  request ??= fetch('/api/cashfree/available')
    .then(res => (res.ok ? res.json() : { available: true }))
    .then(body => (body as { available?: boolean }).available !== false)
    .catch(() => true)
  return request
}

export function usePaymentsAvailable(): boolean {
  const [available, setAvailable] = useState(true)
  useEffect(() => {
    let mounted = true
    void fetchAvailable().then(value => { if (mounted) setAvailable(value) })
    return () => { mounted = false }
  }, [])
  return available
}
