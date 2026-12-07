import { readFile, writeFile } from 'node:fs/promises'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { createServer } from 'vite'

// Use the same component and stylesheet as the interactive page. The public
// origin can send the actual product description before any session request.
const vite = await createServer({
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
  ssr: { noExternal: ['@gravity-ui/uikit'] },
})
try {
  const { Provider } = await vite.ssrLoadModule('@gravity-ui/uikit')
  const { PublicHome } = await vite.ssrLoadModule(
    '/src/pages/login/ui/public-home.tsx',
  )
  const { uikitDefaults } = await vite.ssrLoadModule(
    '/src/app/initialization/uikit-defaults.ts',
  )
  const template = await readFile('dist/index.html', 'utf8')
  const marker = '<div id="root">'
  if (!template.includes(marker))
    throw new Error('Public entry mount is missing')
  const landing = renderToString(
    createElement(
      Provider,
      { theme: 'light', lang: 'ru', scoped: true, defaultProps: uikitDefaults },
      createElement(PublicHome),
    ),
  )
  const document = template
    .replace(
      marker,
      '<div id="root" data-public-entry><div class="cp-static-home">' +
        landing +
        '</div>',
    )
    .replace(
      '<title>craftPulse</title>',
      '<title>craftPulse - аналитика разработки для команд</title>',
    )
  await writeFile('dist/app.html', template)
  await writeFile('dist/index.html', document)
} finally {
  await vite.close()
}
