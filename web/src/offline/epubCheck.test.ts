import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { opensAsZip } from './epubCheck'

async function zip(options: JSZip.JSZipGeneratorOptions<'uint8array'> = { type: 'uint8array' }) {
  const z = new JSZip()
  z.file('mimetype', 'application/epub+zip')
  z.file('OEBPS/chapter.xhtml', '<p>words</p>'.repeat(200))
  return z.generateAsync(options)
}

describe('opensAsZip', () => {
  it('accepts a real archive, with or without a comment', async () => {
    expect(opensAsZip(await zip())).toBe(true)
    expect(opensAsZip(await zip({ type: 'uint8array', comment: 'made by hand' }))).toBe(true)
  })

  it('accepts bytes in front of the archive', async () => {
    const whole = await zip()
    const shifted = new Uint8Array(whole.length + 10)
    shifted.set(whole, 10)
    expect(opensAsZip(shifted)).toBe(true)
  })

  it('refuses a cut-off archive, a web page and nothing at all', async () => {
    const whole = await zip()
    expect(opensAsZip(whole.slice(0, whole.length - 30))).toBe(false)
    expect(opensAsZip(whole.slice(100))).toBe(false)
    expect(opensAsZip(new TextEncoder().encode('<html>Sign in</html>'.repeat(20)))).toBe(false)
    expect(opensAsZip(new Uint8Array())).toBe(false)
  })
})
