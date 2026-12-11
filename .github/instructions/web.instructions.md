---
applyTo: 'apps/web/**'
---

# Web application conventions

## Components and props

- Use arrow functions for components, hooks, callbacks, and utility functions.
  Use classes only when a constructable API requires them, such as an
  `EventSource` test double.
- Each component file must contain and export exactly one component, as a named
  export matching the PascalCase filename. Do not define secondary components
  in that file, even if they are private.
- Give every component its own PascalCase folder, including pages and `App`:
  `<ComponentName>/<ComponentName>.tsx`. Import the component explicitly rather
  than adding barrel files.
- Declare a named `<ComponentName>Props` interface in the component's file for
  every component that accepts props, and annotate its parameter with it.
  Do not use inline object types or type aliases for component props.
- Components with no props take no arguments; do not create empty props
  interfaces. Entrypoints, tests, and non-component `.ts` modules do not need
  to export a component.
- Keep runtime exports in component files limited to their one component.
  Shared types and pure transformations belong in `.ts` modules.
- Prefer explicit typed callbacks such as `onOpen` and `onAccept` over passing
  state setters or whole application state into presentational components.

## Boundaries and helper placement

- `App/App.tsx` composes routes, workspace data, and app chrome. `pages` contains
  route-level composition; `components` contains shared UI and feature folders
  such as `library`, `detail`, `history`, and `metadata`.
- Extract cohesive, independently understandable UI such as cards and form
  controls, not every wrapper or text node. Do not introduce generic components,
  hooks, or prop plumbing solely to reduce line counts.
- Extract reusable stateful domain logic into focused `use...` hooks with typed
  inputs and explicit results. Keep UI composition and route-specific decisions
  in components. A hook with one consumer stays in that component's folder;
  promote it to the nearest shared `hooks` folder only when another consumer
  needs it. Keep subscription callbacks stable and test lifecycle cleanup,
  validation failures, and state changes independently of the UI.
- Colocate everything owned exclusively by a component in its folder: styles,
  helpers, hooks, types, constants, and test fixtures. Small single-use helpers
  can remain private in the component file; extracted private helpers and hooks
  must not be imported by sibling components.
- For example, `App/routes.ts` belongs only to `App`, while
  `components/metadata/MetadataEditor/metadata-form.ts` owns editor conversion
  and edit generation. Their tests belong in their owner's `__tests__` folder.
- Share helpers or hooks only when multiple production callers need them. Place
  them in `utils` or `hooks` at the nearest common ancestor of all consumers,
  not in one consumer's folder or an unnecessarily global location. Shared
  types likewise belong at the nearest common ancestor.
- The current cross-app helpers are `src/utils/api.ts` and
  `src/utils/formatters.ts`; metadata form types shared by the editor and inputs
  live in `components/metadata/types.ts`. Use focused module names rather than
  catch-all files such as `utils.ts`. Do not create empty `hooks` or `utils`
  folders before there is code to share.
- Reuse API types from `@reelkeeper/shared`, including indexed-access types for
  nested data. Avoid duplicate API interfaces, unsafe casts, and non-null
  assertions when a local guard can narrow the value.

## Design system and themes

- Read `docs/DESIGN-SYSTEM.md` before adding or changing shared UI.
- Use components from `src/design-system` for buttons, inputs, selects,
  textareas, checkboxes, surfaces, badges, alerts, and loading indicators.
  Do not add native form controls or duplicate visual primitives in features.
  Native controls belong inside their design-system implementations.
- Use semantic CSS tokens from `design-system/tokens.css`; do not hardcode
  feature colors or introduce separate light/dark palettes in page styles.
  Use the shared spacing, type, radius, shadow, and motion scales.
- Colocate primitive styles with their component. Feature styles own layout;
  primitive styles own appearance and interaction states. Add reusable variants
  instead of overriding primitive colors or states from a feature stylesheet.
- Use ThemeProvider and `theme/hooks/useTheme` for theme state. Preserve system,
  light, and dark preferences, storage synchronization, and storage-error
  handling. Do not read theme storage independently in feature components.
- Associate controls with visible labels. Explicitly wire FormField description
  and error IDs with `aria-describedby`, and pass invalid state to the control.
  Name icon-only buttons and retain visible focus and reduced-motion support.
- Cover new primitive behavior in its own `__tests__` folder and check both
  themes and narrow layouts when changing visual composition.

## Behavior and validation

- Preserve Italian labels, accessible names, CSS classes, ordering, browser
  navigation, SSE cleanup, approval dialogs, and metadata locks when extracting
  components.
- Parse API responses with the shared schemas via `requestJson`; display
  failures using the existing error UI.
- Put all tests for files in a folder inside that folder's direct `__tests__`
  child. This includes component, hook, and utility tests. Name tests after the
  source file and import the source from the parent folder. Do not leave tests
  beside source files or collect unrelated components' tests in a global folder.
- Use `App/__tests__/App.test.tsx` for cross-component navigation and API
  workflows. For example, editor conversion tests belong in
  `components/metadata/MetadataEditor/__tests__/metadata-form.test.ts`.
- Create `__tests__` when adding tests; do not add placeholders solely to track
  otherwise empty directories.
- From the repository root, validate web changes with
  `pnpm --filter @reelkeeper/web typecheck`,
  `pnpm exec vitest run apps/web/src`, and
  `pnpm exec eslint apps/web/src`. For production bundling use
  `pnpm --filter @reelkeeper/web build`.
- Format changed files with the existing Prettier configuration. Do not add a
  dependency or change the shared lint setup just to split components.
