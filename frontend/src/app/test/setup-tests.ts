import '../initialization/calendar'
import * as matchers from '@testing-library/jest-dom/matchers'
import { cleanup } from '@testing-library/react'
import { afterEach, expect, vi } from 'vitest'
import type { TestingLibraryMatchers } from '@testing-library/jest-dom/matchers'

declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- Vitest uses interface merging for custom matchers.
  interface Matchers<R, T> extends TestingLibraryMatchers<T, R> {}
}

// jsdom does not implement scrolling to a URL fragment.
Object.defineProperty(Element.prototype, 'scrollIntoView', {
  configurable: true,
  writable: true,
  value: vi.fn(),
})

expect.extend(matchers)
afterEach(cleanup)
