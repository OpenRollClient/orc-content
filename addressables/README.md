# Public addressable spell packages

This directory contains only packaging support and tests. Authored entries stay
in `entries/spells/<slug>.json`; generated packages stay outside this repository
in a temporary or deployment build directory.

## Local preview

The command below builds all entries, including review holds. Never distribute this preview. For a release use the [workspace parity gate](../README.md#verify).

```bash
node build-addressables.mjs --out /tmp/orc-public-spells
```

The default package reads `entries/spells/*.json` and writes:

- `entry-packages/public-spells/catalogue.json`
- `entry-packages/public-spells/spells/<slug>.ability.md`

Each Markdown payload is a deterministic ORC frontmatter envelope
(`schemaVersion: 1`, `entry` with `_kind: ability`) containing the exact ORC
ability fields projected from the canonical public JSON (including optional
`grantSourceIds`, `startingKit`, and `relationships`). Authoring metadata such
as `schemaVersion`, `kind`, `category`, templates, symbols, links, and
`provenance` stays only in the source JSON. The catalogue follows the
`entry-packages/<scope>/catalogue.json` contract and compact JSON wire shape of
the content compiler and Core addressable loader, byte-for-byte for these
packages. The authored JSON remains the single source of truth.

The builder is edition- and origin-neutral. Package another directory or serve
multiple editions/originals together with repeatable `--package` arguments:

```bash
node build-addressables.mjs --out /tmp/orc-packages \
  --package public-spells=entries/spells \
  --package dnd-5-1-spells=entries/editions/5.1/spells \
  --package originals=entries/originals/spells
```

Each slug must be unique inside its package scope; use separate scopes when two
editions share a slug. Only guest-public content visibility is accepted. Paths,
checksums, entry order, and serialized keys are deterministic.

## Local loader smoke test

Pass a local ORC game workspace to run the real Core catalogue opener, hash
verifier, Markdown decoder, and dependency loader over the generated files:

```bash
node build-addressables.mjs --out /tmp/orc-public-spells --workspace /path/to/orc
```

Or run it directly with Bun from the workspace's `core` directory:

```bash
bun /path/to/catalog/addressables/loader-smoke.mjs /tmp/orc-public-spells /path/to/orc
```

The smoke test is read-only against both trees and uses an in-memory origin; it
does not copy private paths, source, or engine code into the public repository
or generated output.

## Integration constraints

- The output tree is a content-build data group (`entry-packages`), not a game
  change. To publish with OGT, copy the generated packages into the normal
  content build input and seal/verify through `ogt content build` and
  `ogt content verify`; publication and rollout stay with the existing release
  process.
- Runtime code loads entries through `openAddressableEntryPackage` and
  `AddressableEntrySession.load(id, 'ability')` against a verified manifest.
  The loader requires the catalogue and payload bytes to be pinned by manifest
  sha256 and served under `/content/<content-id>/assets/entry-packages/...`.
- Shield declares Magic Missile as an on-use dependency within the same package. Fireball carries its grant inline. There are no cross-package dependencies.
  Cross-package pins can be added to the catalogue schema when needed.
- Assets referenced by an entry (portraits, art, audio) are not generated here
  and must be published through the existing media pipeline with their own
  provenance and licenses.
- The builder uses only Node built-ins and Bun only for the optional real-loader
  smoke, with argument arrays and no shell interpolation.

## Check a downloaded release

Use a fresh output directory from the [release gate](../README.md#verify) at the matching revision. Download the ZIP linked by the trusted manifest. Run the following with Python 3.9 or newer.

```sh
python3 addressables/verify-release.py "$DOWNLOADED_ZIP" "$NEW_OUTPUT_DIRECTORY"
```

The check reads the ZIP without extracting it. It verifies the archive digest, notice, complete file inventory, every payload hash and byte equality with the clean build. A mismatch stops the check before installation.
