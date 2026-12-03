# Lyceum brand assets

The Lyceum mark: a brass bookshelf — four upright books on a shelf — on a dark
tile (`#1b1a18`, brass `#e6c07a` → `#b0803a`). The third book carries a small
diamond cutout, a nod to the original logo. It is meant to stay subtle: it is
faint at launcher size and disappears at favicon sizes.

| File | What it is | Use for |
|------|-----------|---------|
| `lyceum-logo.svg` | The master: glyph on its rounded tile | Source of every raster icon. |
| `lyceum-logo.png` | 1024×1024 render of the master | App-launcher tiles, store listings, anywhere a square raster logo is wanted. |
| `lyceum-mark.svg` | The glyph alone, transparent, cutouts masked | Vector use inline in a page or lockup. |

After editing the master, run `bun run icons` in `web/`, then
`dart run flutter_launcher_icons` in `mobile/lyceum/`. The glyph is also drawn by
hand in `lyceum-mark.svg`, `web/src/components/BrandMark.vue` and
`mobile/lyceum/lib/widgets/brand_mark.dart`; change those with it.

## Cloudflare Access App Launcher (LYCM-803)

Lyceum sits behind Cloudflare Access (see the tunnel/edge setup in
`construct-server`). The Access **App Launcher** shows each app as a tile with a
logo. Point Lyceum's tile at this file's raw URL so the launcher renders the same
mark the apps use:

- Zero Trust dashboard → **Access → Applications → Lyceum → App Launcher →
  Custom logo URL**, set to:

  ```
  https://raw.githubusercontent.com/Einlanzerous/lyceum/main/brand/lyceum-logo.png
  ```

A raw GitHub URL is used deliberately: the App Launcher fetches the logo from
Cloudflare's edge, and Lyceum's own origin is behind the Access gate — so the
logo must live somewhere public and stable, not on `lyceum.zerogravity.industries`.
