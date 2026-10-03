'use client'

import { useState } from 'react'

import { Badge } from '@/components/ui/badge'

export function PackageBadge({
  href,
  src,
  alt,
  fallback,
}: {
  href: string
  src: string
  alt: string
  fallback: string
}) {
  const [failed, setFailed] = useState(false)

  return (
    <a href={href} className="bg-transparent focus-visible:outline-2 focus-visible:outline-ring">
      {failed ? (
        <Badge variant="muted" size="sm">
          {fallback}
        </Badge>
      ) : (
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
      )}
    </a>
  )
}
