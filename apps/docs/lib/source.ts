import { remarkTrazoRender } from '@joycostudio/trazo/remark'
import { loader } from 'fumadocs-core/source'
import { applyMdxPreset, frontmatterSchema } from 'fumadocs-mdx/config'
import { defineDocs } from 'fumadocs-mdx/macro'
import { z } from 'zod'

const pageSchema = frontmatterSchema.extend({
  group: z.string().optional(),
  kind: z.enum(['class', 'function', 'alias']).optional(),
  exports: z.array(z.string()).optional(),
})

const docs = defineDocs({
  dir: '../../docs',
  docs: {
    schema: pageSchema,
    postprocess: {
      includeProcessedMarkdown: {
        stringify(node) {
          if (node.type !== 'mdxJsxFlowElement' || node.name !== 'TrazoDiagram') return
          const attribute = (name: string) =>
            node.attributes.find((attr) => attr.type === 'mdxJsxAttribute' && attr.name === name)
          const lang = attribute('lang')
          const title = attribute('title')
          if (lang?.type !== 'mdxJsxAttribute' || title?.type !== 'mdxJsxAttribute') return
          // Trazo stores the literal fence body in a text child, without Markdown escaping.
          const body = node.children.map((child) => ('value' in child ? child.value : '')).join('')
          return `\`\`\`${lang.value} title=${JSON.stringify(title.value)}\n${body}\n\`\`\``
        },
      },
    },
    mdxOptions: applyMdxPreset({
      remarkPlugins: [[remarkTrazoRender, { langs: ['flow', 'seq'] }]],
      rehypeCodeOptions: {
        themes: {
          light: 'github-light-default',
          dark: 'github-dark',
        },
        icon: false,
      },
    }),
  },
})

export const source = loader({
  baseUrl: '/',
  source: docs.toFumadocsSource(),
})
