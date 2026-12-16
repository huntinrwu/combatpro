"use client";

import * as React from "react";

// The outer box of a collapsible Card (see card.tsx). It only tracks open or
// closed and listens for clicks on its header; the header and content react
// through CSS, so they stay server-rendered.
export function CollapsibleCardRoot({
  defaultOpen,
  onClick,
  ...props
}: React.ComponentProps<"div"> & { defaultOpen: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen);
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    ref.current
      ?.querySelector(":scope > [data-slot=card-header] > [data-card-toggle]")
      ?.setAttribute("aria-expanded", String(open));
  }, [open]);

  return (
    <div
      ref={ref}
      data-collapsible="true"
      data-state={open ? "open" : "closed"}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented) return;
        const target = e.target as HTMLElement;
        const header = target.closest("[data-slot=card-header]");
        // Only this card's own header, not one of a card nested inside it.
        if (!header || header.parentElement !== e.currentTarget) return;
        // A button, link or field in the header does its own thing.
        const control = target.closest("button, a, input, select, textarea, label, [role='button']");
        if (control && header.contains(control) && !control.hasAttribute("data-card-toggle")) {
          return;
        }
        setOpen((o) => !o);
      }}
      {...props}
    />
  );
}
