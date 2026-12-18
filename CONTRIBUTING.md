# Spell proposal

Copy these fields into a pull request against main.

- Spell title, stable source ID and ORC slug
- SRD edition, PDF link and page
- Current and proposed field values, including units and dice scope
- Original author, redistribution permission, license and credit
- Expected behavior and a reproducible example

Use one stable ID per spell. Keep the roster intact. Pairings must reference the exact edition, have unique slugs and agree with the source page. Include only shareable facts. Exclude private files, generated prompts, art and proprietary prose.

Run `node check.mjs` with Node 22 or newer. Open example.json in the site editor to resolve the IDs. The reference pack contains a name, edition string, nonempty list of unique paired IDs and optional text note. Your own application can call `resolve(pack, library)` from pack.mjs with the result of `createLibrary(data, references, records)` from library.mjs to read the entries.

Maintainers review attribution, rights, localization, field differences and behavior. Publication in this library does not change the game. Game integration and release require independent review.
