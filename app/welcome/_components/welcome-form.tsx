"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { finishSetup, type WelcomeResult } from "../actions";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/form-field";
import { Input } from "@/components/ui/input";

export function WelcomeForm({ fullName }: { fullName: string }) {
  const [state, formAction] = useActionState<WelcomeResult, FormData>(finishSetup, null);

  return (
    <form action={formAction} className="space-y-4">
      <FormField label="Your name" htmlFor="full_name" required>
        <Input id="full_name" name="full_name" required defaultValue={fullName} autoComplete="name" />
      </FormField>
      <FormField label="New password" htmlFor="password" required hint="At least 8 characters.">
        <Input
          id="password"
          name="password"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
        />
      </FormField>
      <FormField label="New password again" htmlFor="confirm" required>
        <Input
          id="confirm"
          name="confirm"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
        />
      </FormField>
      {state && !state.ok && (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {state.error}
        </p>
      )}
      <SubmitButton />
    </form>
  );
}

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} className="w-full">
      {pending ? "Saving…" : "Save and continue"}
    </Button>
  );
}
