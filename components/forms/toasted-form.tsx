"use client";

import { useTransition, type FormHTMLAttributes, type ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import { toast } from "sonner";

import { errorMessage } from "@/lib/user-error";
import { cn } from "@/lib/utils";

type ServerAction = (formData: FormData) => Promise<void> | void;

type Props = Omit<FormHTMLAttributes<HTMLFormElement>, "action" | "onSubmit"> & {
  action: ServerAction;
  successMessage?: string;
  resetOnSuccess?: boolean;
  // Ask "are you sure?" first. For deletes that can't be undone.
  confirm?: string;
  children: ReactNode;
};

// <form action={serverAction}> with feedback: the form dims and locks while
// it saves (so it can't be sent twice), a failure shows as a toast instead of
// replacing the page, and what was typed stays put. Requires JS, which every
// signed-in page has.
export function ToastedForm({
  action,
  successMessage,
  resetOnSuccess = false,
  confirm,
  className,
  children,
  ...rest
}: Props) {
  const [pending, startTransition] = useTransition();

  return (
    <form
      {...rest}
      inert={pending}
      aria-busy={pending}
      className={cn(className, pending && "opacity-60")}
      onSubmit={(e) => {
        e.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const form = e.currentTarget;
        // Include the button that was pressed: some forms tell their buttons
        // apart by name and value.
        const fd = new FormData(form, (e.nativeEvent as SubmitEvent).submitter);
        startTransition(async () => {
          try {
            await action(fd);
            if (successMessage) toast.success(successMessage);
            if (resetOnSuccess) form.reset();
          } catch (err) {
            // An action that ends in redirect() arrives here as an error;
            // hand it back so the navigation happens.
            unstable_rethrow(err);
            toast.error(errorMessage(err));
          }
        });
      }}
    >
      {children}
    </form>
  );
}
