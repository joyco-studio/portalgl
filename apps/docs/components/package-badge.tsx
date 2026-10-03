'use client'

import { useState } from 'react'

export function PackageBadge({ href, src, alt }: { href: string; src: string; alt: string }) {
  const [failed, setFailed] = useState(false)

  if (failed) return null

  return (
    <a href={href} className="bg-transparent focus-visible:outline-2 focus-visible:outline-ring">
      <img
        src={src}
        alt={alt}
        className="h-5 w-auto"
        ref={(image) => {
          // A cached error can arrive before hydration attaches onError.
          if (image?.complete && image.naturalWidth === 0) setFailed(true)
        }}
        onError={() => setFailed(true)}
      />
    </a>
  )
}
