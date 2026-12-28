import { useCallback, useEffect, useRef, type RefObject } from "react";

/** Long enough that the page cannot uncover Asc in the middle of a click. */
const STEADY_MS = 250;

/**
 * Tells if the user has really seen an element for a moment. The page cannot click in the frame,
 * but it can cover it or make it transparent and let the user click something else.
 */
export function useInSight(target: RefObject<HTMLElement | null>) {
  const since = useRef(Infinity);
  useEffect(() => {
    if (!target.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const { isVisible } = entries.at(-1) as IntersectionObserverEntry & {
          isVisible?: boolean;
        };
        if (!isVisible) since.current = Infinity;
        else since.current = Math.min(since.current, performance.now());
      },
      { trackVisibility: true, delay: 100 } as IntersectionObserverInit,
    );
    observer.observe(target.current);
    return () => {
      since.current = Infinity;
      observer.disconnect();
    };
  }, [target]);
  return useCallback(() => performance.now() - since.current >= STEADY_MS, []);
}
