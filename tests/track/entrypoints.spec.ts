import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'

for (const format of ['esm', 'cjs'] as const) {
  test(`${format}: built exports are SSR-safe and share tracking class identity`, () => {
    const imports =
      format === 'esm'
        ? `import * as core from 'portalgl';
         import * as track from 'portalgl/track';
         import * as three from 'portalgl/three';`
        : `const core = require('portalgl');
         const track = require('portalgl/track');
         const three = require('portalgl/three');`
    const result = execFileSync(
      process.execPath,
      [
        ...(format === 'esm' ? ['--input-type=module'] : []),
        '-e',
        `${imports}
       if (typeof window !== 'undefined') throw new Error('Expected SSR environment');
       for (const name of Object.keys(track)) {
         if (core[name] !== track[name] || three[name] !== track[name]) {
           throw new Error('Different tracking implementation: ' + name);
         }
       }
       for (const name of ['ThreeDOM', 'ThreeProjector']) {
         if (typeof three[name] !== 'function') throw new Error('Missing ' + name);
         if (name in core) throw new Error('Three.js leaked into core');
       }
       if ('Warmup' in three || 'GenericComponent' in core) throw new Error('Unrelated API leaked');
       console.log('ok');`,
      ],
      { encoding: 'utf8' }
    )
    expect(result.trim()).toBe('ok')
  })
}
