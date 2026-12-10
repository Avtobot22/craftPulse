import type { LayoutTheme } from '@gravity-ui/uikit'

export const layoutSizes = {
  content: '1600px',
  navigation: '240px',
  form: '720px',
  reading: '80ch',
} as const

export const layoutTheme = {
  breakpoints: { m: 768, xl: 1280 },
} satisfies LayoutTheme
