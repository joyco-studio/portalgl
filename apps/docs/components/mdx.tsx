import type { MDXComponents } from 'mdx/types'
import type { ComponentProps } from 'react'

import { KindBadge, type ExportKind } from '@/components/kind-badge'
import { TrazoDiagram } from '@/components/trazo-diagram'

function heading(Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') {
  return function MarkdownHeading({ id, children, ...props }: ComponentProps<'h2'>) {
    return (
      <Tag id={id} {...props}>
        {id ? (
          <a href={`#${id}`} className="docs-heading-link">
            {children}
            <span aria-hidden="true" className="docs-heading-marker">
              #
            </span>
          </a>
        ) : (
          children
        )}
      </Tag>
    )
  }
}

function MarkdownTable({ className, ...props }: ComponentProps<'table'>) {
  return (
    <div data-slot="table-scroll" className="docs-table-scroll">
      <table {...props} data-slot="table" className={className} />
    </div>
  )
}

function MarkdownStrong({ children, ...props }: ComponentProps<'strong'>) {
  if (children === 'class' || children === 'function' || children === 'alias') {
    return (
      <KindBadge kind={children as ExportKind} size="xs" className="h-4.5">
        <span className="[text-box:trim-both_cap_alphabetic]">{children}</span>
      </KindBadge>
    )
  }

  return <strong {...props}>{children}</strong>
}

export function getMDXComponents(components?: MDXComponents) {
  return {
    TrazoDiagram,
    h1: heading('h1'),
    h2: heading('h2'),
    h3: heading('h3'),
    h4: heading('h4'),
    h5: heading('h5'),
    h6: heading('h6'),
    strong: MarkdownStrong,
    table: MarkdownTable,
    ...components,
  } satisfies MDXComponents
}

export const useMDXComponents = getMDXComponents

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>
}
