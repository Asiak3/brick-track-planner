/** A one-page PDF holding a JPEG that fills the page. Small enough not to need a library. */
export function jpegToPdf(jpeg: Uint8Array<ArrayBuffer>, px: { w: number; h: number }, mm: { w: number; h: number }): Blob {
  const pt = (v: number) => ((v * 72) / 25.4).toFixed(2), w = pt(mm.w), h = pt(mm.h)
  const text = new TextEncoder()
  const parts: Uint8Array<ArrayBuffer>[] = [], offsets: number[] = []
  let size = 0
  const put = (data: string | Uint8Array<ArrayBuffer>) => {
    const bytes = typeof data === 'string' ? text.encode(data) : data
    parts.push(bytes); size += bytes.length
  }
  const object = (body: () => void) => { offsets.push(size); put(`${offsets.length} 0 obj\n`); body(); put('\nendobj\n') }
  const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`
  put('%PDF-1.4\n')
  put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])) // marks the file as binary
  object(() => put('<< /Type /Catalog /Pages 2 0 R >>'))
  object(() => put('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'))
  object(() => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`))
  object(() => put(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`))
  object(() => {
    put(`<< /Type /XObject /Subtype /Image /Width ${px.w} /Height ${px.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`)
    put(jpeg); put('\nendstream')
  })
  const xref = size
  put(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`)
  put(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return new Blob(parts, { type: 'application/pdf' })
}
