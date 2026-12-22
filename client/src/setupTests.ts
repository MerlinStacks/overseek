/// <reference types="vitest/jsdom" />
/**
 * Vitest setup file for React Testing Library.
 * Extends jest-dom matchers for better assertions.
 */
import * as matchers from '@testing-library/jest-dom/matchers';
import { expect } from 'vitest';

expect.extend(matchers);

// Node 26 exposes Web Storage globals even without a storage file. Vitest
// can keep those globals instead of installing this test's jsdom storage.
if (typeof jsdom !== 'undefined') {
    for (const key of ['localStorage', 'sessionStorage'] as const) {
        Object.defineProperty(globalThis, key, {
            configurable: true, writable: true, value: jsdom.window[key],
        });
    }
}

class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
}

globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;
