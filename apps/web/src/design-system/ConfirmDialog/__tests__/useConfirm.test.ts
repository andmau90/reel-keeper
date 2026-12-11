// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { useConfirm } from '../useConfirm';

describe('useConfirm', () => {
  it('resolves only the pending confirmation and rejects overlapping requests', async () => {
    const { result } = renderHook(() => useConfirm());
    let first: Promise<boolean> = Promise.resolve(false);
    let second: Promise<boolean> = Promise.resolve(true);
    act(() => {
      first = result.current.confirm('Prima domanda');
      second = result.current.confirm('Seconda domanda');
    });
    expect(result.current.message).toBe('Prima domanda');
    await expect(second).resolves.toBe(false);
    act(() => result.current.respond(true));
    await expect(first).resolves.toBe(true);
    expect(result.current.message).toBeNull();
  });

  it('cancels a pending confirmation on unmount', async () => {
    const { result, unmount } = renderHook(() => useConfirm());
    let pending: Promise<boolean> = Promise.resolve(true);
    act(() => {
      pending = result.current.confirm('Continuare?');
    });
    unmount();
    await expect(pending).resolves.toBe(false);
  });
});
