import { useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Reports when an element has come within `margin` of the viewport.
 *
 * The result stays true once reached, so images that were loaded are not
 * discarded when scrolling away. Without IntersectionObserver the element is
 * treated as visible.
 */
export const useNearViewport = <T extends Element>(
  margin = '600px',
): [RefObject<T | null>, boolean] => {
  const ref = useRef<T>(null);
  const [isNear, setIsNear] = useState(
    () => typeof IntersectionObserver === 'undefined',
  );

  useEffect(() => {
    const element = ref.current;
    if (isNear || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: margin },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [isNear, margin]);

  return [ref, isNear];
};
