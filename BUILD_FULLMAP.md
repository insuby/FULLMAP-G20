# Build FULLMAP

## Local USB build

For the G20 branch, use the native build environment below and then run
these commands from the repository root.

```sh
make -C native/fullmap-map CR=../fullmap-render target
node tools/fullmap_pack.js --usb release/usb
python3 tools/fullmap_validate.py --usb release/usb
node tools/fullmap_pack.test.js
```

The five generated files belong together in `mgu-repo/FULLMAP-G20/` on
the stick. The catalog points to sibling files. The app builds on the head
unit with its own SDK. This catalog requires an existing compatible
`mgu-deploy` (0.7.17 or newer) and `cluster-render` (0.11.1 or newer)
for offline use. The normal public catalog and its third-party entries are
outside this build.

The app and engine retain their 3.1.28 IDs and versions. Do not mix them
with other FULLMAP sources or reuse an installed upstream engine. Check
the installed source and rollback options before replacing a working setup.
The first launch uses the standard map area and the shared ID7 geometry.
Actual cluster firmware compatibility still needs an in-car check.

The app has no log export or internet permission. Local communication
between the phone, renderer and vehicle remains necessary. The Store
manages its own [usage statistics](https://github.com/robertnisipeanu/mgu-store#usage-statistics).

## G20 GitHub release

Use Node.js and Python 3 on the build host and the existing upstream
`native/fullmap-render/docker/Dockerfile` (Ubuntu 18.04 amd64, gcc 7.5).
Native files target x86-64 MGU. Do not execute target binaries against a vehicle
as a local font or package test.

From the repository root:

```
make -C native/fullmap-render target
make -C native/fullmap-map CR=../fullmap-render target
node tools/fullmap_pack.js release/out
python3 tools/fullmap_validate.py release/out
```

`fullmap_pack.js` takes the completed native builds, creates a build marker,
uses the upstream artifact packer, builds the source-only OAP app and writes
two artifacts, `catalog.json` and `SHA256SUMS.txt`. The app is `build: unit`
and uses the head unit's SDK. No BMW SDK is bundled. It checks the private
component IDs, coherent versions/dependencies and native x86-64 ELF inputs.
The validator checks the archive bytes, tool file hashes/modes, exact tool
payload, app identity/UUID separation, guards, font licenses and dependencies.

Run packaging twice without source changes and compare the checksums before
publishing. Change both FULLMAP component versions and the app-to-map minimum dependency
together. Package IDs are `atlanteg_fullmap` and `fullmap-map`; they must not
be replaced by legacy AuraMap IDs. `fullmap-map` requires the external official
`cluster-render` ≥0.11.1 from `robertnisipeanu/idrive-apps` (Releases). Its version
is independent and must not be rewritten to the FULLMAP version.

Publish the two `.tgz` assets, icon, checksums and catalog with tag
`g20-3.1.28-rc1` in `insuby/FULLMAP-G20`. Verify downloads against the
generated hashes. Publish the identical `catalog.json` and icon in the
separate `catalog` release for Store discovery. Keep the versioned assets
available. Before a future release, update the tag and release titles in
the packer, validator and compatibility test. Check both USB and HTTPS
catalogs against the upstream Store reader.

## Fonts and previews

`native/fullmap-map/locale_cards.json` contains the translations for the
cluster cards. To regenerate the native text masks use
`native/fullmap-map/tools/gen_locale_cards.py` with Pillow built with RAQM
and the Noto font inputs listed in
[locale-font-licenses](native/fullmap-map/locale-font-licenses/README.md).
The target binary uses the generated masks without a font shaping dependency.

`tools/fullmap_preview.cpp` checks localized card pixels. The Noto Sans atlas
contains U+0400..U+045F and U+00B0 at 28 px in a 32×32 cell, baseline26, left1,
threshold100; advances are rounded glyph length plus2.

`tools/fullmap_speed_font.py` generates `src/fullmap_speed_font.h` from the
pinned `tools/fonts/RussoOne-Regular.ttf`. Source hash and OFL notices are
recorded in UPSTREAM.md. `native/fullmap-map/test/fullmap_speed_test.cpp` checks upright digit
geometry and missing-data presentation without connecting to vehicle sockets.
The speed comparison image is a native local raster preview, not a vehicle test.

## Migration and packaging limits

3.0.0 uses new OAP UUIDs and map package/service/state namespaces. It uses the
official shared backend at `/dev/shm/cluster-render/render.sock` and does not
create new hardware scene IDs or launch a second renderer. `namespace_guard.js`
prevents activation over conflicting legacy map installations. Preserve the
official `cluster-render` for TurnView and other clients. Migrating a forked
renderer requires reverse-dependency checks; Store resolution alone does not
migrate the whole installation. Do not force-remove a shared tool.

`native/fullmap-render` remains inherited build/reference source and supplies
the map client library. It is not part of the public3.0.0 catalog or release
assets. The artifact packer only needs the map ELF and its patch library; the
renderer source build is a build dependency, not an extra installed backend.

Windows Recovery is a separate project and is not built or updated by these
commands. Its earlier embedded AuraMap package is not changed by this release.
Upstream workflow examples remain in `release/upstream-workflows`.
