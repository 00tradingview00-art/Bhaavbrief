import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }))
vi.mock('@/lib/useIsPro', () => ({ useIsPro: () => false }))

import OptionChain from './OptionChain'

/** Label of the instrument button drawn as selected (white text). */
function selected(html: string) {
  return [...html.matchAll(/<button[^>]*style="([^"]*)"[^>]*>([^<]+)<\/button>/g)]
    .filter(([, style]) => /(^|;)color:#fff/.test(style))
    .map(([, , label]) => label)
}

describe('OptionChain with no chain data from the server', () => {
  it.each([
    ['GOLDM', 'Gold Mini'],
    ['SILVERM', 'Silver Mini'],
    ['CRUDEOILM', 'Crude Oil Mini'],
  ])('opens %s on its own instrument', (key, label) => {
    const html = renderToStaticMarkup(<OptionChain isPro={false} initialData={null} defaultInstrument={key} />)
    expect(selected(html)).toEqual([label])
  })

  it('opens on Gold when no instrument is given (/options)', () => {
    expect(selected(renderToStaticMarkup(<OptionChain isPro={false} initialData={null} />))).toEqual(['Gold'])
  })
})
