# OpenRollClient · Content

Catalog of content projects and pack handoffs. This repository currently contains documentation and a [catalog manifest](manifest.json). No asset download is available yet.

## Projects and asset packs

| Repository | Purpose | Inventory |
| --- | --- | --- |
| [orc-vfx](https://github.com/OpenRollClient/orc-vfx) | VFX | [Manifest](https://github.com/OpenRollClient/orc-vfx/blob/main/manifest.json) |
| [orc-content](https://github.com/OpenRollClient/orc-content) | Content | [Manifest](https://github.com/OpenRollClient/orc-content/blob/main/manifest.json) |
| [orc-content-base](https://github.com/OpenRollClient/orc-content-base) | Base content | [Manifest](https://github.com/OpenRollClient/orc-content-base/blob/main/manifest.json) |
| [orc-content-package-dice](https://github.com/OpenRollClient/orc-content-package-dice) | Dice asset pack | [Manifest](https://github.com/OpenRollClient/orc-content-package-dice/blob/main/manifest.json) |
| [orc-content-package-vfxs](https://github.com/OpenRollClient/orc-content-package-vfxs) | VFX asset pack | [Manifest](https://github.com/OpenRollClient/orc-content-package-vfxs/blob/main/manifest.json) |

The [Dice library](https://github.com/OpenRollClient/dice) provides dice notation and throw simulation. The [dice asset pack](https://github.com/OpenRollClient/orc-content-package-dice) will supply visual assets separately.

## Adding a pack

Use `orc-content-package-<slug>` as the repository name and manifest ID. Start from the [pack template](pack-template.json), replace the example slug and title, and link the project that consumes it. Add an entry to the catalog when the repository exists. See the [manifest format](manifest-format.md).

## Before the first asset release

Track each pack by repository, source revision, dependencies and review state. Link a verified build only after it exists. The private game content workspace stays separate.

Review the export for redistribution rights, required credits and missing dependencies. Publish only the approved runtime files. Update the manifest with the release link and asset inventory after verifying the download.

