import * as React from "react"
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group"
import { Check } from "lucide-react"

import { cn } from "../utils/cn"

const RadioGroup = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Root>
>(({ className, ...props }, ref) => (
  <RadioGroupPrimitive.Root className={cn("grid gap-0.5", className)} {...props} ref={ref} />
))
RadioGroup.displayName = RadioGroupPrimitive.Root.displayName

interface RadioGroupRowProps extends React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Item> {
  /** Shown muted at the end of the row. Part of the accessible name. */
  detail?: React.ReactNode
}

/** One choice of a menu. The whole row is the radio button, and a check marks the chosen one. */
const RadioGroupRow = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Item>,
  RadioGroupRowProps
>(({ className, children, detail, ...props }, ref) => (
  <RadioGroupPrimitive.Item
    ref={ref}
    className={cn(
      "flex w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-foreground/10 data-[state=checked]:font-medium disabled:cursor-not-allowed disabled:opacity-50",
      className
    )}
    {...props}
  >
    <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center text-accent">
      <RadioGroupPrimitive.Indicator asChild><Check className="h-4 w-4" /></RadioGroupPrimitive.Indicator>
    </span>
    <span className="min-w-0 flex-1 truncate">{children}</span>
    {detail && <>{" "}<span className="shrink-0 text-xs font-normal text-muted-foreground">{detail}</span></>}
  </RadioGroupPrimitive.Item>
))
RadioGroupRow.displayName = "RadioGroupRow"

export { RadioGroup, RadioGroupRow }
