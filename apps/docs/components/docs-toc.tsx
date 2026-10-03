'use client'

import { AnchorProvider, TOCItem, type TableOfContents } from 'fumadocs-core/toc'

export function DocsToc({ toc }: { toc: TableOfContents }) {
  if (toc.length === 0) return null

  return (
    <aside className="sticky top-12 hidden max-h-[calc(100dvh-6rem)] self-start overflow-y-auto xl:block">
      <nav aria-label="On this page">
        <p className="font-mono text-[10px] tracking-widest text-muted-foreground uppercase">On this page</p>
        <AnchorProvider toc={toc} single>
          <ul className="mt-3 space-y-1">
            {toc.map((item) => (
              <li key={item.url} style={{ paddingInlineStart: `${Math.max(0, item.depth - 2) * 0.75}rem` }}>
                <TOCItem
                  href={item.url}
                  className="block py-1 text-sm text-muted-foreground outline-none transition-colors hocus:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[active=true]:font-medium data-[active=true]:text-foreground"
                >
                  {item.title}
                </TOCItem>
              </li>
            ))}
          </ul>
        </AnchorProvider>
      </nav>
    </aside>
  )
}
