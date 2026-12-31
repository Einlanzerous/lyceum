/**
 * Whether `bytes` open as a zip: an end record, and a central directory that sits
 * where it says and holds the entries it counts.
 *
 * This is what epub.js needs to open the book, and what a cut-off or spliced
 * transfer (or a sign-in page saved as a book) does not have. Entry checksums are
 * left alone: epub.js ignores them too, and a book the reader can open must not
 * be refused here. Same check as the Android app's epub_check.dart.
 */
export function opensAsZip(bytes: Uint8Array): boolean {
  const END_SIZE = 22
  const length = bytes.length
  if (length < END_SIZE) return false
  const view = new DataView(bytes.buffer, bytes.byteOffset, length)

  // The end record is last, but for a comment of up to 64 KB.
  let end = length - END_SIZE
  const lowest = Math.max(0, end - 0xffff)
  while (
    end >= lowest &&
    !(
      view.getUint32(end, true) === 0x06054b50 &&
      end + END_SIZE + view.getUint16(end + 20, true) <= length
    )
  ) {
    end--
  }
  if (end < lowest) return false

  const entries = view.getUint16(end + 10, true)
  const size = view.getUint32(end + 12, true)
  const offset = view.getUint32(end + 16, true)
  // Zip64 keeps the real numbers elsewhere; the end record has to do.
  if (entries === 0xffff || size === 0xffffffff || offset === 0xffffffff) return true

  // Measured back from the end record, which allows for bytes in front of the
  // archive; it can never start before where it says it does.
  const start = end - size
  if (entries === 0 || start < offset) return false
  let at = start
  for (let n = 0; n < entries; n++) {
    if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50) return false
    at +=
      46 +
      view.getUint16(at + 28, true) +
      view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true)
  }
  return at <= end
}
