import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Minimal in-app navigation stack backed by the browser History API.
 *
 * Every page change appends one history entry whose state carries the whole
 * stack, so the Android hardware back button (WebView goBack -> popstate)
 * naturally returns to the previous page instead of closing the app.
 *
 * UI-only: routes never touch any request/response field.
 */

const STATE_KEY = '__speakloopStack';

export function useNavStack(rootRoute) {
  const rootRef = useRef(rootRoute);
  const [stack, setStack] = useState(() => [rootRef.current]);
  const stackRef = useRef(stack);

  const apply = useCallback((next, mode) => {
    stackRef.current = next;
    setStack(next);
    const state = { [STATE_KEY]: next };
    if (mode === 'replace') {
      window.history.replaceState(state, '');
    } else {
      window.history.pushState(state, '');
    }
  }, []);

  const navigate = useCallback(
    (route, options = {}) => {
      const prev = stackRef.current;
      const next = options.replace
        ? [...prev.slice(0, Math.max(0, prev.length - 1)), route]
        : [...prev, route];
      apply(next, options.replace ? 'replace' : 'push');
    },
    [apply],
  );

  const reset = useCallback(
    (routes) => {
      apply(routes && routes.length ? routes : [rootRef.current], 'replace');
    },
    [apply],
  );

  const back = useCallback(() => {
    if (stackRef.current.length > 1) {
      window.history.back();
    }
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    window.history.replaceState({ [STATE_KEY]: [root] }, '');
    const onPop = (event) => {
      const restored =
        event.state && Array.isArray(event.state[STATE_KEY])
          ? event.state[STATE_KEY]
          : [root];
      const next = restored.length ? restored : [root];
      stackRef.current = next;
      setStack(next);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const route = stack[stack.length - 1] || rootRef.current;
  return { stack, route, navigate, reset, back };
}
