import * as React from "react";
import { ChevronDown } from "lucide-react";

import { CollapsibleCardRoot } from "./card-collapsible";
import { cn } from "@/lib/utils";

// A card is a plain box. Pass `collapsible` (or `defaultOpen={false}` to
// start it closed) for one whose header folds its content away. Only those
// run any code in the browser; the rest is styling.
//
// Collapsed content is hidden with CSS, not removed: a form field inside a
// collapsed card must still be submitted, or saving would blank it out.
function Card({
  className,
  size = "default",
  collapsible,
  defaultOpen,
  ...props
}: React.ComponentProps<"div"> & {
  size?: "default" | "sm";
  collapsible?: boolean;
  defaultOpen?: boolean;
}) {
  const classes = cn(
    "group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl",
    className,
  );
  if (collapsible ?? defaultOpen !== undefined) {
    return (
      <CollapsibleCardRoot
        data-slot="card"
        data-size={size}
        defaultOpen={defaultOpen ?? true}
        className={classes}
        {...props}
      />
    );
  }
  return <div data-slot="card" data-size={size} className={classes} {...props} />;
}

function CardHeader({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)",
        "[[data-collapsible=true]>&]:relative [[data-collapsible=true]>&]:cursor-pointer [[data-collapsible=true]>&]:select-none [[data-collapsible=true]>&]:pr-9 [[data-collapsible=true]>&]:transition-colors [[data-collapsible=true]>&]:hover:bg-muted/40",
        className,
      )}
      {...props}
    >
      {children}
      {/* Shown only in a collapsible card; CollapsibleCardRoot handles the click. */}
      <button
        type="button"
        data-card-toggle
        aria-label="Show or hide this section"
        className="absolute right-2 top-1/2 hidden -translate-y-1/2 rounded-md p-1 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [[data-collapsible=true]>[data-slot=card-header]>&]:block"
      >
        <ChevronDown
          aria-hidden
          className="h-4 w-4 transition-transform [[data-state=closed]>[data-slot=card-header]>button>&]:-rotate-90"
        />
      </button>
    </div>
  );
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-title"
      className={cn(
        "font-heading text-base leading-snug font-medium group-data-[size=sm]/card:text-sm",
        className,
      )}
      {...props}
    />
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
        className,
      )}
      {...props}
    />
  );
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-(--card-spacing) [[data-state=closed]>&]:hidden", className)}
      {...props}
    />
  );
}

export { Card, CardHeader, CardTitle, CardAction, CardDescription, CardContent };
