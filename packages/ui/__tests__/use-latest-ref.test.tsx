import { renderHook } from '@testing-library/react';
import { useLatestRef } from '../src/hooks/use-latest-ref';

describe('useLatestRef', () => {
  it('keeps one ref and points it at the value of the latest render', () => {
    const first = jest.fn();
    const second = jest.fn();
    const { result, rerender } = renderHook(({ callback }) => useLatestRef(callback), {
      initialProps: { callback: first },
    });
    const ref = result.current;
    expect(ref.current).toBe(first);

    rerender({ callback: second });
    expect(result.current).toBe(ref);
    expect(ref.current).toBe(second);
  });
});
