import type { Root } from 'fumadocs-core/page-tree'
import Link from 'next/link'
import type { ReactNode } from 'react'

import { DocsNavigation } from '@/components/docs-navigation'
import { JoycoLogo } from '@/components/joyco-logo'
import { Cluster } from '@/components/ui/cluster'

export function DocsShell({ tree, children }: { tree: Root; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background px-6 py-8 md:px-10 lg:py-12">
      <div className="mx-auto grid min-w-0 w-full max-w-[77rem] gap-y-12 lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-x-16">
        <aside className="lg:sticky lg:top-12 lg:self-start">
          <Cluster asChild className="w-fit items-stretch py-1 pr-2">
            <Link href="/">
              <div className="flex items-center justify-center bg-primary px-2 py-2">
                <JoycoLogo className="h-3" />
              </div>
              <pre className="flex items-center bg-foreground px-2 text-background outline-none">
                <code className="font-mono text-sm font-semibold tracking-tight">portalgl</code>
              </pre>
            </Link>
          </Cluster>

          <DocsNavigation nodes={tree.children} />

          <Cluster wrap className="mt-8 gap-4 font-mono text-xs text-muted-foreground">
            <a
              href="https://www.npmjs.com/package/portalgl"
              className="bg-transparent hocus:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              npm ↗
            </a>
            <a
              href="https://github.com/joyco-studio/portalgl"
              className="bg-transparent hocus:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              GitHub ↗
            </a>
          </Cluster>
        </aside>

        <main className="min-w-0 max-w-full">{children}</main>
      </div>
    </div>
  )
}
