import type { ReactNode } from 'react'

interface FieldProps {
  children: ReactNode
  htmlFor: string
  label: string
  optional?: boolean
  optionalLabel?: string
}

export function Field({ children, htmlFor, label, optional, optionalLabel }: FieldProps) {
  return (
    <div className="grid gap-1.5">
      <label className="flex items-baseline gap-2 text-xs font-medium text-foreground" htmlFor={htmlFor}>
        {label}
        {optional && <span className="text-[0.65rem] font-normal text-muted-foreground">{optionalLabel}</span>}
      </label>
      {children}
    </div>
  )
}

export function FieldHint({ children }: { children: ReactNode }) {
  return <p className="text-[0.66rem] leading-4 text-muted-foreground">{children}</p>
}
