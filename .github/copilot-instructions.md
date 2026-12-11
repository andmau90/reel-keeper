# ReelKeeper contributor guidance

ReelKeeper organizes movie and TV libraries; it does not play video.
Read `docs/ARCHITECTURE.md` for runtime boundaries and `docs/DEVELOPMENT.md`
for local setup and operations.

## Workspace boundaries

- `packages/shared` owns Zod API schemas and inferred API types. Reuse these
  contracts in the server and web app rather than duplicating them.
- `packages/core` owns pure parsing and placement planning, with no filesystem
  or network I/O.
- `apps/server` owns Fastify, SQLite, TMDB access, the watcher, and filesystem I/O.
- `apps/web` owns React UI. Follow the additional rules in
  `.github/instructions/web.instructions.md` when changing the web app.

## Behavior and safety

- Preserve Italian UI wording, API contracts, routing, and user confirmations
  during refactors.
- File writes and moves require explicit approval or the existing strictly
  greater-than-90% automatic acceptance policy. A score of exactly 90% still
  requires manual review.
- Preserve operation history, backups, field locks, collision checks, and safe
  undo. Never overwrite later user edits or follow symlinks into the library.
- Surface failures explicitly; do not hide errors with success-shaped defaults.
- Never commit credentials, `.env`, or generated runtime data.

## Validation

Use pnpm from the workspace root and run the smallest relevant checks first.
Web tests live in the source folder's direct `__tests__` child; other workspace
packages keep tests beside their source files.

- `pnpm typecheck`: workspace TypeScript build.
- `pnpm exec vitest run <test paths>`: targeted tests.
- `pnpm lint`: workspace ESLint checks.
- `pnpm format:check`: workspace Prettier checks.
- `pnpm test`: workspace build followed by all tests.

Do not install dependencies unless a manifest changed or a required dependency
is missing. Keep changes focused and update directly affected documentation.
