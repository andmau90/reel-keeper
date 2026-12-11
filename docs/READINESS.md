# Mixed movie and TV library readiness

The application handles the currently supported layouts, including TV
episodes, reversible deletion, and direct-child movie folders that are already
organized. It is not yet ready for unattended management of a large, valuable
collection.

Single-video movie folders directly under the library root are treated as
already organized and shown in the Library rather than the Inbox. This does not
create a TMDB match; matching remains available manually from the Library.

## Remaining work

| Priority | Missing capability                   | Current limitation                                                                                                                                                                                                  |
| -------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Critical | Flexible folder discovery            | The scanner supports `Movie\video` and `Show\Season\episode`, not arbitrary nesting. Common layouts such as `Media\Movies\Movie\video` and `Media\TV Shows\Show\Season\episode` are not fully supported.            |
| Critical | Recovery after crashes or power loss | Normal failures roll back, but interrupted filesystem batches are not automatically reconciled at startup.                                                                                                          |
| High     | Safer import controls                | No first-import preview, pause/resume, exclusions, or UI switch to disable automatic writes.                                                                                                                        |
| High     | Reliable matching overrides          | Need manual TMDB ID/title search and a saved show-level match inherited by subsequent episodes. Filename matching alone is insufficient for messy collections.                                                      |
| High     | Network failure recovery             | TMDB timeouts and rate limits become errors; there is no scheduled retry/backoff or bulk retry action.                                                                                                              |
| High     | Duplicate and edition handling       | No dedicated handling for duplicate videos, alternate cuts, multiple resolutions, or multi-part movies.                                                                                                             |
| High     | Large-library performance            | Repeated full scans, unpaginated lists and per-episode metadata work need optimization. Automatic acceptance also waits until the recognition queue drains.                                                         |
| Medium   | Broader TV numbering                 | Multi-episode files, date-based episodes, absolute anime numbering and alternative episode orders are unsupported.                                                                                                  |
| Medium   | Collection-management UI             | Missing search, filters, sorting, bulk actions, missing-episode views and series/season metadata editing.                                                                                                           |
| Medium   | Operational tooling                  | Synology service and backup scripts already provide consistent backups and 14-day retention. Live DSM deployment, restore verification, disk-space checks and clearer operational reporting remain to be completed. |

## Recommended implementation order

1. Flexible folder scanning.
2. Crash recovery and filesystem/database reconciliation.
3. Import preview, pause/resume and automation controls.
4. Manual matching overrides and persistent series identity.
5. Network retries and large-library scaling.

The immediate blocker is folder structure: a conventional mixed media root
containing separate **Movies** and **TV Shows** directories needs proper support
before importing the whole collection.
