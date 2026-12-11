// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { ThemeProvider } from '../ThemeProvider';
import { useTheme } from '../../hooks/useTheme';
import { createStorage } from '../../../../test-utils/createStorage';

class SystemTheme extends EventTarget {
  matches = false;
  update = (matches: boolean) => {
    this.matches = matches;
    this.dispatchEvent(Object.assign(new Event('change'), { matches }));
  };
}

describe('ThemeProvider', () => {
  let system: SystemTheme;

  beforeEach(() => {
    vi.stubGlobal('localStorage', createStorage());
    system = new SystemTheme();
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => system),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.theme;
  });

  it('adapts to the system preference and cleans up the media subscription', () => {
    system.matches = true;
    const remove = vi.spyOn(system, 'removeEventListener');
    const { result, unmount } = renderHook(useTheme, {
      wrapper: ThemeProvider,
    });
    expect(result.current.preference).toBe('system');
    expect(result.current.resolvedTheme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    act(() => system.update(false));
    expect(result.current.resolvedTheme).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    unmount();
    expect(remove).toHaveBeenCalledWith('change', expect.any(Function));
  });

  it('persists explicit choices, ignores system changes while overridden, and restores them on mount', () => {
    const { result, unmount } = renderHook(useTheme, {
      wrapper: ThemeProvider,
    });
    act(() => result.current.setPreference('dark'));
    expect(window.localStorage.getItem('reelkeeper.theme')).toBe('dark');
    act(() => system.update(false));
    expect(result.current.resolvedTheme).toBe('dark');
    unmount();
    const restored = renderHook(useTheme, { wrapper: ThemeProvider });
    expect(restored.result.current.preference).toBe('dark');
    expect(restored.result.current.resolvedTheme).toBe('dark');
    act(() => restored.result.current.setPreference('system'));
    expect(restored.result.current.resolvedTheme).toBe('light');
    act(() => system.update(true));
    expect(restored.result.current.resolvedTheme).toBe('dark');
  });

  it('synchronizes preferences changed or cleared in another tab', () => {
    const { result } = renderHook(useTheme, { wrapper: ThemeProvider });
    act(() => {
      window.localStorage.setItem('reelkeeper.theme', 'dark');
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'reelkeeper.theme',
          newValue: 'dark',
        }),
      );
    });
    expect(result.current.preference).toBe('dark');
    act(() => {
      window.localStorage.clear();
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
    });
    expect(result.current.preference).toBe('system');
  });

  it('handles invalid saved values and browsers without matchMedia', () => {
    window.localStorage.setItem('reelkeeper.theme', 'invalid');
    vi.stubGlobal('matchMedia', undefined);
    const { result } = renderHook(useTheme, { wrapper: ThemeProvider });
    expect(result.current.preference).toBe('system');
    expect(result.current.resolvedTheme).toBe('light');
  });

  it('reports storage failures while keeping theme selection usable in memory', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new DOMException('Denied', 'SecurityError');
    });
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    const { result } = renderHook(useTheme, { wrapper: ThemeProvider });
    expect(result.current.preference).toBe('system');
    act(() => result.current.setPreference('dark'));
    expect(result.current.resolvedTheme).toBe('dark');
    expect(warn).toHaveBeenCalledWith(
      'Impossibile leggere la preferenza del tema.',
      expect.any(DOMException),
    );
    expect(warn).toHaveBeenCalledWith(
      'Impossibile salvare la preferenza del tema.',
      expect.any(DOMException),
    );
  });
});
