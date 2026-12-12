import { Fragment, type ReactNode } from 'react'
import type { TaskDetail } from '../model/task-evidence'

type DescriptionNode = NonNullable<TaskDetail['description_document']>[number]

type Branch = DescriptionNode & { children: Branch[] }

function documentTree(nodes: DescriptionNode[]) {
  const roots: Branch[] = []
  const parents: Branch[] = []
  for (const node of nodes) {
    if (
      !Number.isInteger(node.depth) ||
      node.depth < 0 ||
      node.depth > 64 ||
      node.depth > parents.length
    )
      continue
    parents.length = node.depth
    const branch: Branch = { ...node, children: [] }
    const parent = parents.at(-1)
    if (parent) parent.children.push(branch)
    else roots.push(branch)
    parents.push(branch)
  }
  return roots
}

function webLink(value: string | undefined) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password
    )
      return url.href
  } catch {
    return undefined
  }
  return undefined
}

function renderNodes(nodes: Branch[]): ReactNode {
  return nodes.map((node, index) => {
    const children = renderNodes(node.children)
    switch (node.kind) {
      case 'paragraph':
        return <p key={index}>{children}</p>
      case 'heading': {
        const Heading =
          (['h3', 'h3', 'h3', 'h4', 'h5', 'h6'] as const)[
            (node.level ?? 3) - 1
          ] ?? 'h3'
        return <Heading key={index}>{children}</Heading>
      }
      case 'text':
        return <Fragment key={index}>{node.text}</Fragment>
      case 'break':
        return <br key={index} />
      case 'bullet_list':
        return <ul key={index}>{children}</ul>
      case 'ordered_list':
        return (
          <ol key={index} start={node.start}>
            {children}
          </ol>
        )
      case 'item':
        return <li key={index}>{children}</li>
      case 'checklist':
        return (
          <ul className="cp-task-detail__checklist" key={index}>
            {children}
          </ul>
        )
      case 'check':
        return (
          <li key={index}>
            <label>
              <input type="checkbox" checked={node.checked ?? false} disabled />{' '}
              {children}
            </label>
          </li>
        )
      case 'table':
        return (
          <div key={index} className="cp-task-detail__table">
            <table>
              <tbody>{children}</tbody>
            </table>
          </div>
        )
      case 'row':
        return <tr key={index}>{children}</tr>
      case 'header':
        return <th key={index}>{children}</th>
      case 'cell':
        return <td key={index}>{children}</td>
      case 'quote':
        return <blockquote key={index}>{children}</blockquote>
      case 'rule':
        return <hr key={index} />
      case 'code_block':
        return (
          <pre key={index}>
            <code>{children}</code>
          </pre>
        )
      case 'code':
        return <code key={index}>{children}</code>
      case 'strong':
        return <strong key={index}>{children}</strong>
      case 'emphasis':
        return <em key={index}>{children}</em>
      case 'strike':
        return <s key={index}>{children}</s>
      case 'link': {
        const href = webLink(node.href)
        return href ? (
          <a key={index} href={href}>
            {children}
          </a>
        ) : (
          <Fragment key={index}>{children}</Fragment>
        )
      }
    }
    return null
  })
}

export function TaskDescription({ nodes }: { nodes: DescriptionNode[] }) {
  return (
    <div className="cp-task-detail__formatted">
      {renderNodes(documentTree(nodes))}
    </div>
  )
}
