import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

// findBy*/waitFor wait 1s by default; coverage runs and busy CI machines can be slower than that.
configure({ asyncUtilTimeout: 3000 });

// jsdom has no ResizeObserver; Recharts' ResponsiveContainer needs one (charts render at zero size).
if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
