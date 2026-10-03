import {
  layoutFlow,
  layoutSequence,
  parseFlow,
  parseSequence,
  themeFlowOptions,
  type TrazoTheme,
} from '@joycostudio/trazo'
import { Graph } from '@joycostudio/trazo/react'

import { CopyButton } from '@/components/copy-button'

const theme: TrazoTheme = {
  textCase: 'none',
  tokens: { neutral: 'var(--accent)', 'neutral-foreground': 'var(--foreground)' },
}

/** Render authored diagrams on the server; only the copy button needs JavaScript. */
export function TrazoDiagram({ lang, title, children }: { lang: 'flow' | 'seq'; title: string; children: string }) {
  const result = lang === 'flow' ? parseFlow(children) : parseSequence(children)
  if (result.error) throw new Error(`Invalid diagram "${title}": ${result.error.message}`)
  const graph =
    result.graph.kind === 'flow' ? layoutFlow(result.graph, themeFlowOptions(theme)) : layoutSequence(result.graph)

  return (
    <figure data-slot="trazo-diagram" className="not-typeset my-6 bg-muted p-4 [--trazo-bg:var(--muted)]">
      <div
        role="region"
        aria-label={title}
        tabIndex={0}
        className="overflow-x-auto focus-visible:outline focus-visible:outline-ring"
      >
        <Graph graph={graph} title={title} theme={theme} className="mx-auto max-w-none" />
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-muted-foreground">View Trazo source</summary>
        <div className="relative mt-3">
          <CopyButton value={children} />
          <pre className="overflow-x-auto p-4 pt-12">
            <code>{children}</code>
          </pre>
        </div>
      </details>
    </figure>
  )
}
