import type { ReactNode } from 'react'

import { DocsShell } from '@/components/docs-shell'
import { source } from '@/lib/source'

export default function Docs({ children }: { children: ReactNode }) {
  return <DocsShell tree={source.getPageTree()}>{children}</DocsShell>
}
