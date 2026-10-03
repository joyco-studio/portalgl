import type { ReactNode } from 'react'

import { Badge, type BadgeProps } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

export type ExportKind = 'class' | 'function' | 'alias'

const kindStyles: Record<ExportKind, string> = {
  class: 'bg-primary text-primary-foreground',
  function: 'bg-mustard-yellow text-black',
  alias: 'bg-mint-green text-black',
}

export function KindBadge({
  kind,
  className,
  children = kind,
  ...props
}: Omit<BadgeProps, 'variant'> & { kind: ExportKind; children?: ReactNode }) {
  return (
    <Badge {...props} variant="default" className={cn(kindStyles[kind], className)}>
      {children}
    </Badge>
  )
}
