import { expect, it } from 'vitest'
import { jpegToPdf } from './pdf'

it('writes a PDF whose cross-reference table points at every object', async () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0x0a, 0x00, 0xff, 0xd9])
  const bytes = new Uint8Array(await jpegToPdf(jpeg, { w: 10, h: 7 }, { w: 297, h: 210 }).arrayBuffer())
  const s = Array.from(bytes, b => String.fromCharCode(b)).join('')
  expect(s.startsWith('%PDF-1.4')).toBe(true)
  expect(s).toContain('/MediaBox [0 0 841.89 595.28]')
  const start = Number(/startxref\n(\d+)/.exec(s)![1])
  expect(s.slice(start, start + 4)).toBe('xref')
  const entries = [...s.slice(start).matchAll(/(\d{10}) 00000 n /g)].map(m => Number(m[1]))
  expect(entries).toHaveLength(5)
  entries.forEach((o, i) => expect(s.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true))
  const image = s.indexOf('stream\n', entries[4]) + 7
  expect([...bytes.slice(image, image + 6)]).toEqual([...jpeg])
})
