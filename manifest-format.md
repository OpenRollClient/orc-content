# Catalog manifest version 1

Each repository owns its manifest.json. This is a public inventory for discovery. The game loads assets through its content pipeline.

| Field | Meaning |
| --- | --- |
| schemaVersion | Integer 1 |
| id | Exact GitHub repository name |
| title | Human-readable project name |
| kind | catalog, project, base or asset-pack |
| repository | Canonical GitHub URL |
| status | awaiting-assets until a verified download exists, then available |
| release | null while awaiting assets. For an available release use an object with version and downloadUrl. |
| relatedProjects | Links to related projects, without implying installation dependencies |
| assets | Empty until release. Each released asset has a unique id, relative path, mediaType, bytes, credits and dependencies. |
| authoringTool | Optional origin of the work |

The catalog also lists projects by id, title, kind, repository and manifest URL. Its libraries list gives the package name and repository of existing software. Follow each linked manifest for current availability.

Use paths relative to the release root. Omit absolute paths, parent traversal, authoring credentials and local project settings. Check that all referenced dependencies resolve before marking a release available.

## Entry packages

The optional `entryRelease` object tracks structured game data separately from the media inventory. Verify `sha256` over the complete download before opening `catalogue` within the archive. Each payload has its own hash in that catalogue. Only `entries` are included. The `held` list identifies entries still under review. A candidate requires separate game integration and promotion.
