export const workspaceScrollId = 'main-content'

export function readWorkspaceScrollTop() {
  return document.getElementById(workspaceScrollId)?.scrollTop ?? window.scrollY
}

export function setWorkspaceScrollTop(top: number) {
  const content = document.getElementById(workspaceScrollId)
  if (content) content.scrollTop = top
  else window.scrollTo({ top })
}
