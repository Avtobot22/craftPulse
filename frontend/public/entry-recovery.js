/* global window, document, HTMLScriptElement */
// The HTML stays usable when a previously cached entry module is unavailable.
window.addEventListener(
  'error',
  (event) => {
    if (
      !(event.target instanceof HTMLScriptElement) ||
      event.target.type !== 'module'
    )
      return
    const reveal = () => {
      if (document.getElementById('root')?.hasAttribute('data-public-entry'))
        return
      const recovery = document.getElementById('entry-recovery')
      if (recovery) recovery.hidden = false
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', reveal, { once: true })
    } else {
      reveal()
    }
  },
  true,
)
