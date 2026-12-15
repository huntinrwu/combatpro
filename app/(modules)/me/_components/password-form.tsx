"use client";

import { useActionState, useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";

import { changeMyPassword, type PasswordResult } from "../actions";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/form-field";
import { Input } from "@/components/ui/input";

export function PasswordForm() {
  const [state, formAction] = useActionState<PasswordResult, FormData>(changeMyPassword, null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.ok) {
      toast.success("Password changed");
      formRef.current?.reset();
    }
  }, [state]);

  return (
    <form ref={formRef} action={formAction} className="grid gap-3 sm:grid-cols-3">
      <FormField label="Current password" htmlFor="pw_current" required>
        <Input
          id="pw_current"
          name="current_password"
          type="password"
          required
          autoComplete="current-password"
        />
      </FormField>
      <FormField label="New password" htmlFor="pw_new" required hint="At least 8 characters.">
        <Input
          id="pw_new"
          name="new_password"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
        />
      </FormField>
      <FormField label="New password again" htmlFor="pw_confirm" required>
        <Input
          id="pw_confirm"
          name="confirm_password"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
        />
      </FormField>
      {state && !state.ok && (
        <p className="sm:col-span-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {state.error}
        </p>
      )}
      <div className="sm:col-span-3 flex justify-end">
        <SubmitButton />
      </div>
    </form>
  );
}

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Saving…" : "Change password"}
    </Button>
  );
}
