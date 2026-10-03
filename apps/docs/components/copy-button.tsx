'use client'

import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'

export function CopyButton({ value }: { value: string }) {
  const [status, setStatus] = useState('Copy')

  useEffect(() => {
    if (status === 'Copy') return
    const timer = setTimeout(() => setStatus('Copy'), 2000)
    return () => clearTimeout(timer)
  }, [status])

  return (
    <Button
      data-slot="copy-button"
      variant="secondary"
      size="sm"
      className="absolute right-3 top-3 z-10"
      aria-label="Copy source code"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setStatus('Copied')
        } catch {
          setStatus('Copy failed')
        }
      }}
    >
      <span role="status">{status}</span>
    </Button>
  )
}
