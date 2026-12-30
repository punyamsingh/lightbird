import { useOverlayContainer } from "./overlay-container"
import * as React from "react"
import * as PopoverPrimitive from "@radix-ui/react-popover"

import { cn } from "../utils/cn"

const Popover = PopoverPrimitive.Root

const PopoverTrigger = PopoverPrimitive.Trigger

/** Opens a menu on its chosen option, scrolled into view, rather than on its first button. */
function focusChosenOption(event: Event) {
  const chosen = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[role="radio"][data-state="checked"]')
  if (!chosen) return
  event.preventDefault()
  // The menu is not in its place yet, so letting focus scroll would move the page.
  chosen.focus({ preventScroll: true })
  const list = chosen.closest<HTMLElement>(".lb-menu-list")
  if (list) {
    const [outer, inner] = [list.getBoundingClientRect(), chosen.getBoundingClientRect()]
    list.scrollTop += inner.top - outer.top - (outer.height - inner.height) / 2
  }
}

const PopoverContent = React.forwardRef<
  React.ElementRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(({ className, align = "center", sideOffset = 8, ...props }, ref) => {
  const container = useOverlayContainer();
  return (
  <PopoverPrimitive.Portal container={container}>
    <PopoverPrimitive.Content
      ref={ref}
      align={align}
      sideOffset={sideOffset}
      collisionPadding={8}
      onOpenAutoFocus={focusChosenOption}
      className={cn(
        "lb-popover z-50 w-72 rounded-xl border border-foreground/10 bg-popover p-1.5 text-popover-foreground shadow-2xl outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
        className
      )}
      {...props}
    />
  </PopoverPrimitive.Portal>
);
})
PopoverContent.displayName = PopoverPrimitive.Content.displayName

export { Popover, PopoverTrigger, PopoverContent }
