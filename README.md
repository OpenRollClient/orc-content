# OpenRollClient · Content

[Browse the spell library](https://openrollclient.github.io/orc-content/) or start with the [example pack](example.json). The [catalog manifest](manifest.json) tracks separate media projects. The spell data release contains no images, audio or models.

## Entry data

[Download the twelve-spell candidate](https://github.com/OpenRollClient/orc-content/releases/download/spells-v0.1.0-rc.3/orc-spells-0.1.0-rc.3.zip) · [SHA-256](https://github.com/OpenRollClient/orc-content/releases/download/spells-v0.1.0-rc.3/orc-spells-0.1.0-rc.3.zip.sha256). Verify the ZIP before extracting. Keep NOTICE.txt with the data.

[Spell entries](entries/spells/) own the public definitions. Each JSON file has a stable slug independent of any rulebook. Localized content blocks carry their own credits. The [SRD 5.1 index](editions/5.1/spells.json) points from source IDs to those slugs. It covers thirteen of 319 reference spells. The other 306 titles have no entry in this import. Original ORC work does not require an SRD mapping.

The site reads these files directly. The [addressable builder](addressables/README.md) projects their gameplay fields into a downloadable package. The game still requires a separate, approved content rollout. This repository is not an npm dependency.

Bless and Hold Monster have credited rules for manual resolution and no automated effects. Sleep remains visible for review. Its condition target is unresolved in the source and it is excluded from the release. Shield references Magic Missile at use time. Fire Bolt, Heat Metal and Magic Missile inherit missing placeholders in five localized damage labels each. The numeric effects match the game. Fireball includes its granted casting ability.

## Verify

Run `node check.mjs` and `node --test addressables/build-addressables.test.mjs` from the repository root. The release gate additionally requires the matching game workspace, Bun 1.4.5 and the [official SRD PDF](https://media.wizards.com/2023/downloads/dnd/SRD_CC_v5.1.pdf).

```sh
bun release-check.mjs --workspace "$GAME_ROOT" --pdf "$SRD_PDF" --out "$NEW_OUTPUT_DIRECTORY"
```

## Credits

This work includes material taken from the System Reference Document 5.1 (“SRD 5.1”) by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.

The SRD reference has been indexed, summarized and adapted into localized game data. ORC-specific material is credited separately within the entries. The SRD license applies to the SRD material only.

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

