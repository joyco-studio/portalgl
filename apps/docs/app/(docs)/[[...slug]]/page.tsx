import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { getMDXComponents } from '@/components/mdx'
import { DocsToc } from '@/components/docs-toc'
import { KindBadge } from '@/components/kind-badge'
import { Badge } from '@/components/ui/badge'
import { Cluster } from '@/components/ui/cluster'
import { source } from '@/lib/source'

type PageProps = {
  params: Promise<{ slug?: string[] }>
}

export default async function Page({ params }: PageProps) {
  const { slug } = await params
  const page = source.getPage(slug)
  if (!page) notFound()

  const MDX = page.data.body
  const isIndex = page.url === '/'

  return (
    <div className="grid min-w-0 items-start xl:grid-cols-[minmax(0,1fr)_11rem] xl:gap-x-12">
      <article className="w-full min-w-0 max-w-3xl pb-16">
        <header>
          {page.data.group && page.data.kind ? (
            <Cluster display="inline-flex" asChild>
              <span>
                <Badge variant="muted" size="sm">
                  {page.data.group}
                </Badge>
                <KindBadge kind={page.data.kind} size="sm" />
              </span>
            </Cluster>
          ) : null}
          <h1 className={`${page.data.group ? 'mt-3 ' : ''}text-4xl font-medium tracking-tight md:text-5xl`}>
            {page.data.title}
          </h1>
          {page.data.description ? (
            <p className="mt-4 text-base leading-7 text-muted-foreground">{page.data.description}</p>
          ) : null}
        </header>

        <div className={`docs-prose mt-14 ${isIndex ? 'docs-index not-prose' : ''}`}>
          <MDX
            components={getMDXComponents({
              a: ({ href, ...props }) =>
                href ? <Link href={source.resolveHref(href, page)} {...props} /> : <a {...props} />,
            })}
          />
        </div>
      </article>
      <DocsToc key={page.url} toc={page.data.toc} />
    </div>
  )
}

export function generateStaticParams() {
  return source.generateParams()
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  const page = source.getPage(slug)
  if (!page) notFound()

  return {
    title: page.data.title,
    description: page.data.description,
    alternates: {
      types: {
        'text/markdown': page.url === '/' ? '/index.md' : `${page.url}.md`,
      },
    },
  }
}
