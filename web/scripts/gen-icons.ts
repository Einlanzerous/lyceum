// Regenerates every committed raster icon from brand/lyceum-logo.svg (LYCM-143):
//   cd web && bun run icons
// The Android mipmaps are derived from the two mobile source PNGs written here;
// follow with `dart run flutter_launcher_icons` in mobile/lyceum.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const tile = readFileSync(resolve(root, 'brand/lyceum-logo.svg'), 'utf8')

const TILE_RECT = '<rect width="100" height="100" rx="15" fill="#1b1a18"/>'
const SQUARE_RECT = '<rect width="100" height="100" fill="#1b1a18"/>'
if (!tile.includes(TILE_RECT)) throw new Error('brand/lyceum-logo.svg: tile rect not found')

/** Full-bleed square, for platforms that apply their own corner mask. */
const square = tile.replace(TILE_RECT, SQUARE_RECT)

/** Wraps everything after the tile rect so the glyph scales about the centre. */
function scaled(svg: string, rect: string, scale: number, dy: number): string {
  const move = `translate(50 ${50 + dy}) scale(${scale}) translate(-50 -50)`
  return svg.replace(rect, `${rect}<g transform="${move}">`).replace('</svg>', '</g></svg>')
}

// PWA maskable: the glyph must sit inside the central circle of radius 40%.
// The glyph's bounding box is centred 2.5 units low, hence the lift.
const maskable = scaled(square, SQUARE_RECT, 0.78, -1.95)

// Android adaptive foreground: transparent, cutouts in the tile colour (which is
// also the adaptive background). mipmap-anydpi-v26 insets this image by 16%, so
// 0.899 here puts the 100-unit tile across 66 of the 108dp canvas and keeps the
// glyph inside the 66dp safe circle.
const foreground = scaled(
  tile.replace(TILE_RECT, '<rect id="tile" width="0" height="0"/>'),
  '<rect id="tile" width="0" height="0"/>',
  0.899,
  0,
)

function png(svg: string, size: number): Buffer {
  return new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng()
}

/** An .ico container holding one PNG-encoded image per size. */
function ico(svg: string, sizes: number[]): Buffer {
  const images = sizes.map((size) => png(svg, size))
  const header = Buffer.alloc(6 + 16 * sizes.length)
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(sizes.length, 4)
  let offset = header.length
  sizes.forEach((size, i) => {
    const at = 6 + 16 * i
    header.writeUInt8(size % 256, at) // 0 means 256
    header.writeUInt8(size % 256, at + 1)
    header.writeUInt16LE(1, at + 4) // colour planes
    header.writeUInt16LE(32, at + 6) // bits per pixel
    header.writeUInt32LE(images[i].length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += images[i].length
  })
  return Buffer.concat([header, ...images])
}

const outputs: Record<string, string | Buffer> = {
  'brand/lyceum-logo.png': png(tile, 1024),
  'web/public/favicon.svg': tile,
  'web/public/favicon.ico': ico(tile, [16, 32, 48]),
  'web/public/favicon-32.png': png(tile, 32),
  'web/public/apple-touch-icon.png': png(square, 180),
  'web/public/icons/icon-192.png': png(tile, 192),
  'web/public/icons/icon-512.png': png(tile, 512),
  'web/public/icons/icon-maskable-192.png': png(maskable, 192),
  'web/public/icons/icon-maskable-512.png': png(maskable, 512),
  'wrappers/wails/build/appicon.png': png(tile, 1024),
  'wrappers/wails/build/windows/icon.ico': ico(tile, [16, 32, 48, 64, 128, 256]),
  'mobile/lyceum/assets/brand/app_icon.png': png(tile, 1024),
  'mobile/lyceum/assets/brand/app_icon_foreground.png': png(foreground, 1024),
}

for (const [path, data] of Object.entries(outputs)) {
  const target = resolve(root, path)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, data)
  console.log(path)
}
