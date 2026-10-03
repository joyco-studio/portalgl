import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename } from 'node:path'
import { build } from 'esbuild'

const fixturePath = '/tests/track/fixtures/'
const html = await readFile(new URL('./fixtures/index.html', import.meta.url))
const { outputFiles } = await build({
  entryPoints: ['tests/track/fixtures/*.ts'],
  outdir: 'dist/test-fixtures',
  // Preserve existing fixture URLs while serving compiled JavaScript.
  outExtension: { '.js': '.ts' },
  bundle: true,
  format: 'esm',
  // Keep shared dependencies and tracking classes identical across fixtures.
  splitting: true,
  write: false,
})
const modules = new Map(outputFiles.map((file) => [fixturePath + basename(file.path), file.contents]))

createServer((request, response) => {
  const { pathname } = new URL(request.url, 'http://127.0.0.1:3181')
  const isIndex = pathname === fixturePath || pathname === fixturePath + 'index.html'
  const body = isIndex ? html : modules.get(pathname)
  if (!body) {
    response.writeHead(404).end()
    return
  }
  response.writeHead(200, {
    'Content-Type': isIndex ? 'text/html' : 'text/javascript',
  })
  response.end(body)
}).listen(3181, '127.0.0.1')
