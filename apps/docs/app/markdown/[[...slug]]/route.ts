import { source } from '@/lib/source'

export const revalidate = false

export async function GET(_request: Request, { params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug = [] } = await params
  const page = source.getPage(slug.length === 1 && slug[0] === 'index' ? [] : slug)
  if (!page) return new Response('Page not found', { status: 404 })

  const markdown = [`# ${page.data.title}`, page.data.description, await page.data.getText('processed')]
    .filter(Boolean)
    .join('\n\n')

  return new Response(markdown, {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
  })
}

export function generateStaticParams() {
  return [...source.generateParams(), { slug: ['index'] }]
}
