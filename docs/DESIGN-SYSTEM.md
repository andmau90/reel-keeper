# Web design system

The web app uses a neutral, blue-accented design system with adaptive light and
dark themes. Foundations and domain-independent components live in
`apps/web/src/design-system`. Feature components compose these primitives rather
than maintaining competing buttons, form controls, cards, or status treatments.

## Foundations

`tokens.css` defines semantic colors for canvas, surfaces, borders, text, accent,
focus, and success/warning/danger/info states. Each status has a foreground and
soft-background token. Light and dark themes implement the same contract.
Use semantic variables such as `var(--color-text-muted)` rather than literal
colors or theme-specific feature selectors.

The same file defines spacing (`--space-*`, in quarter-rem increments), type
sizes (`--font-*`), radii (`--radius-*`), shadows, and motion duration.
`global.css` owns base typography, visible keyboard focus, native control
defaults, and reduced-motion behavior. `controls.css` shares the text-control
appearance across TextInput, TextArea, and Select.

Feature CSS owns layout, responsive composition, truncation, and domain-specific
structure. Primitive CSS owns colors, control sizing, interactive states, and
disabled/loading appearance. Do not override a primitive's visual contract from
a page stylesheet; add a reusable variant when a genuinely shared need appears.

## Components

Import each component directly from its folder; there are no barrel exports.
Every component has one named arrow-function export and a named props interface.
Private CSS and tests live beside it, with tests in its direct `__tests__` child.

| Component       | Purpose and options                                                                                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`        | Native button; primary, secondary (default), ghost, danger, link; md, sm, icon sizes; `isLoading` disables activation and adds a spinner. Defaults to `type="button"`.                          |
| `Spinner`       | Decorative loading indicator; the owner supplies meaningful status text.                                                                                                                        |
| `Badge`         | Neutral, info, success, warning, or danger status label.                                                                                                                                        |
| `Surface`       | Shared card/container; supports div, section, article, aside and padding variants.                                                                                                              |
| `Alert`         | Info, success, warning, danger feedback; danger uses `role="alert"`, other tones use `role="status"`. Supports an accessible dismiss action.                                                    |
| `ConfirmDialog` | Themed modal confirmation with explicit approval, cancellation, Escape support, and focus management; pair with `useConfirm` for asynchronous decisions.                                        |
| `Dialog`        | Themed modal shell (`md` or `wide`) with title, body and action slot; focuses the first action, handles Escape and restores focus. Used by richer decisions such as the replacement comparison. |
| `FormField`     | Labelled control wrapper with optional description and error. Requires `htmlFor`.                                                                                                               |
| `TextInput`     | Native input props/ref with consistent appearance and `invalid` state.                                                                                                                          |
| `TextArea`      | Native textarea props/ref with consistent appearance and `invalid` state.                                                                                                                       |
| `Select`        | Native select props/ref and options, with an `invalid` state.                                                                                                                                   |
| `Checkbox`      | Native checkbox props/ref and required visible `label`.                                                                                                                                         |
| `ThemeProvider` | Resolves, applies, persists, and synchronizes the theme preference.                                                                                                                             |
| `ThemeSwitcher` | Labelled Italian theme selector used on the Settings page (`/settings`, Impostazioni in navigation).                                                                                            |

Domain-specific components such as StatusBadge and MetadataInput remain in
`components`; they translate domain meaning into these shared primitives.
Approval-sensitive actions use `ConfirmDialog` rather than browser confirmation prompts.
Unused widgets, a second routing system, and an external component library are
not part of this design system.

## Usage and accessibility

```tsx
import { useId } from 'react';
import { Button } from '../design-system/Button/Button';
import { FormField } from '../design-system/FormField/FormField';
import { TextInput } from '../design-system/TextInput/TextInput';

interface TitleFieldProps {
  value: string;
  error?: string;
  onChange: (value: string) => void;
  onSave: () => void;
}

export const TitleField = ({
  value,
  error,
  onChange,
  onSave,
}: TitleFieldProps) => {
  const id = useId();
  return (
    <div>
      <FormField label="Titolo" htmlFor={id} error={error}>
        <TextInput
          id={id}
          value={value}
          invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      </FormField>
      <Button variant="primary" onClick={onSave}>
        Salva
      </Button>
    </div>
  );
};
```

Associate every input with a visible label. FormField renders description and
error IDs as `<htmlFor>-description` and `<htmlFor>-error`; the caller explicitly
wires `aria-describedby` and `invalid` on the control. Include both IDs when both
messages apply. Icon-only buttons require an accessible name; loading indicators
need owner-provided text. Keep status text alongside color, preserve native
keyboard behavior, and do not remove focus-visible outlines.

## Theme ownership

`main.tsx` imports foundations once and wraps App with ThemeProvider.
`theme/context.ts` defines the preference contract; `theme/hooks/useTheme.ts`
is the shared hook for consumers within the provider.

The choices are `system`, `light`, and `dark` (Automatico, Chiaro, Scuro).
The default follows `prefers-color-scheme`; the switcher persists an override
under `localStorage["reelkeeper.theme"]`. The provider writes the resolved theme
to the root `data-theme` attribute, tracks system changes, and synchronizes
storage changes from other tabs. Invalid saved values resolve to system.
Unavailable storage produces a warning while the in-memory preference remains
usable. CSS supplies a system-aware palette before React initializes.

## Changes and checks

Reuse a primitive before introducing a new abstraction. Keep private helpers and
styles with their component, and place genuinely shared hooks/utilities at their
consumers' nearest common ancestor. New variants must work in both themes and
preserve labels, keyboard interaction, focus, disabled, and loading behavior.

Run the web commands documented in `.github/instructions/web.instructions.md`.
Primitive behavior tests live in each primitive's `__tests__` folder; theme tests
cover persistence, system updates, and cross-tab synchronization. Foundation
tests keep dark palettes synchronized and enforce at least 4.5:1 contrast for
text on the tested surfaces, status badges, and action backgrounds. Tests needing
storage can reuse `src/test-utils/createStorage.ts`.
Check desktop and narrow mobile layouts, long filenames, and both themes when
changing visual composition.
