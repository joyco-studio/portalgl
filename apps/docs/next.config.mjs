import { createMDX } from 'fumadocs-mdx/next'

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['portalgl'],
  async rewrites() {
    return {
      beforeFiles: [{ source: '/:slug*.md', destination: '/markdown/:slug*' }],
    }
  },
}

export default createMDX()(nextConfig)
