// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, render, screen } from '@testing-library/react';
import { useNearViewport } from '../useNearViewport';

const Probe = () => {
  const [ref, isNear] = useNearViewport<HTMLDivElement>('100px');
  return (
    <div ref={ref} data-testid="probe">
      {isNear ? 'near' : 'far'}
    </div>
  );
};

describe('useNearViewport', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('treats elements as visible without IntersectionObserver', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    render(<Probe />);
    expect(screen.getByTestId('probe')).toHaveTextContent('near');
  });

  it('stays far until intersecting, then stays near and disconnects', () => {
    let callback: IntersectionObserverCallback = () => undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(
          handler: IntersectionObserverCallback,
          options?: IntersectionObserverInit,
        ) {
          callback = handler;
          expect(options?.rootMargin).toBe('100px');
        }
        observe = vi.fn();
        disconnect = disconnect;
      },
    );
    render(<Probe />);
    expect(screen.getByTestId('probe')).toHaveTextContent('far');

    act(() =>
      callback(
        [{ isIntersecting: false } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      ),
    );
    expect(screen.getByTestId('probe')).toHaveTextContent('far');

    act(() =>
      callback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      ),
    );
    expect(screen.getByTestId('probe')).toHaveTextContent('near');
    expect(disconnect).toHaveBeenCalled();
  });
});
