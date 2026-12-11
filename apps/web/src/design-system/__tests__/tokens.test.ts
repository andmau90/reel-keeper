import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../tokens.css', import.meta.url), 'utf8');
const palettes = Array.from(css.matchAll(/--color-canvas:[^}]+/g), ([block]) =>
  Object.fromEntries(
    Array.from(
      block.matchAll(/--color-([\w-]+):\s*(#[\da-f]{6})/g),
      ([, name, value]) => [name, value],
    ),
  ),
);

const luminance = (hex: string): number => {
  const [red, green, blue] = [1, 3, 5].map((offset) => {
    const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
};

const contrast = (foreground: string, background: string): number => {
  const values = [luminance(foreground), luminance(background)];
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
};

describe('semantic color tokens', () => {
  it('keeps light, system-dark, and explicit-dark palettes complete and synchronized', () => {
    expect(palettes).toHaveLength(3);
    expect(Object.keys(palettes[0]).sort()).toEqual(
      Object.keys(palettes[1]).sort(),
    );
    expect(palettes[1]).toEqual(palettes[2]);
  });

  it.each([
    ['light', 0],
    ['dark', 2],
  ] as const)(
    'maintains AA normal-text contrast in the %s palette',
    (_, index) => {
      const palette = palettes[index];
      for (const background of [
        'canvas',
        'surface',
        'surface-raised',
        'surface-hover',
      ]) {
        for (const foreground of ['text', 'text-muted', 'text-subtle']) {
          expect(
            contrast(palette[foreground], palette[background]),
            `${foreground} on ${background}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      for (const tone of ['success', 'warning', 'danger', 'info', 'accent']) {
        expect(
          contrast(palette[tone], palette[`${tone}-soft`]),
          `${tone} status text`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      for (const background of ['accent', 'accent-hover']) {
        expect(
          contrast(palette['on-accent'], palette[background]),
          `primary button on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrast(palette.surface, palette.danger),
        'danger button',
      ).toBeGreaterThanOrEqual(4.5);
    },
  );
});
