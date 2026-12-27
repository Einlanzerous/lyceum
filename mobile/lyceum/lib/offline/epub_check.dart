import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

/// Whether [file] opens as a zip: an end record, and a central directory that
/// sits where it says and holds the entries it counts.
///
/// This is what epub.js needs to open the book, and it is what a cut-off or
/// spliced transfer (or a sign-in page saved as a book) does not have. Entry
/// checksums are left alone: epub.js ignores them too, and a book the reader
/// can open must not be refused here.
bool opensAsZip(File file) {
  RandomAccessFile? raf;
  try {
    raf = file.openSync();
    final length = raf.lengthSync();
    const endSize = 22;
    if (length < endSize) return false;

    // The end record is last, but for a comment of up to 64 KB.
    final tailSize = min(length, endSize + 0xffff);
    raf.setPositionSync(length - tailSize);
    final tail = ByteData.sublistView(raf.readSync(tailSize));
    var end = -1;
    for (var i = tailSize - endSize; i >= 0; i--) {
      if (tail.getUint32(i, Endian.little) == 0x06054b50 &&
          i + endSize + tail.getUint16(i + 20, Endian.little) <= tailSize) {
        end = i;
        break;
      }
    }
    if (end < 0) return false;

    final entries = tail.getUint16(end + 10, Endian.little);
    final size = tail.getUint32(end + 12, Endian.little);
    final offset = tail.getUint32(end + 16, Endian.little);
    // Zip64 keeps the real numbers elsewhere; the end record has to do.
    if (entries == 0xffff || size == 0xffffffff || offset == 0xffffffff) {
      return true;
    }
    // Measured back from the end record, which allows for bytes in front of the
    // archive; it can never start before where it says it does.
    final start = length - tailSize + end - size;
    if (entries == 0 || start < offset) return false;

    raf.setPositionSync(start);
    final directory = ByteData.sublistView(raf.readSync(size));
    var at = 0;
    for (var n = 0; n < entries; n++) {
      if (at + 46 > size ||
          directory.getUint32(at, Endian.little) != 0x02014b50) {
        return false;
      }
      at +=
          46 +
          directory.getUint16(at + 28, Endian.little) +
          directory.getUint16(at + 30, Endian.little) +
          directory.getUint16(at + 32, Endian.little);
    }
    return at <= size;
  } on FileSystemException {
    return false;
  } finally {
    raf?.closeSync();
  }
}
