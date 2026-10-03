'use client'

import type { Item, Node } from 'fumadocs-core/page-tree'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'

type NavigationGroup = {
  label: ReactNode
  pages: Item[]
}

function pagesIn(nodes: Node[]): Item[] {
  return nodes.flatMap((node) => {
    if (node.type === 'page') return node.url === '/' ? [] : [node]
    if (node.type === 'folder') return [...(node.index ? [node.index] : []), ...pagesIn(node.children)]
    return []
  })
}

function groupNodes(nodes: Node[]) {
  const groups: NavigationGroup[] = []
  let current: NavigationGroup | undefined

  for (const node of nodes) {
    if (node.type === 'separator') {
      current = { label: node.name, pages: [] }
      groups.push(current)
    } else if (node.type === 'folder') {
      groups.push({ label: node.name, pages: pagesIn([node]) })
      current = undefined
    } else if (node.url !== '/') {
      current ??= { label: null, pages: [] }
      if (!groups.includes(current)) groups.push(current)
      current.pages.push(node)
    }
  }

  return groups.filter((group) => group.pages.length > 0)
}

export function DocsNavigation({ nodes }: { nodes: Node[] }) {
  const pathname = usePathname()

  return (
    <nav aria-label="Documentation" className="mt-8 grid grid-cols-3 gap-4 sm:gap-7 lg:grid-cols-1">
      {groupNodes(nodes).map((group, index) => (
        <div key={index}>
          {group.label ? (
            <p className="font-mono text-[10px] tracking-widest text-muted-foreground uppercase">{group.label}</p>
          ) : null}
          <ul className="mt-2 space-y-1">
            {group.pages.map((page) => {
              const active = pathname === page.url

              return (
                <li key={page.url}>
                  <Link
                    href={page.url}
                    aria-current={active ? 'page' : undefined}
                    className={`block py-1 text-xs outline-none transition-colors hocus:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:text-sm ${
                      active ? 'font-medium text-foreground' : 'text-muted-foreground'
                    }`}
                  >
                    {page.name}
                  </Link>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </nav>
  )
}
