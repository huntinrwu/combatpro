"use client";

import { useActionState, useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";

import { addUser, type AddUserResult } from "../actions";
import { AccessFields } from "./access-fields";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/form-field";
import { Input } from "@/components/ui/input";

export function AddUserForm({ isAdmin }: { isAdmin: boolean }) {
  const [state, formAction] = useActionState<AddUserResult, FormData>(addUser, null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.ok) {
      toast.success(state.message);
      formRef.current?.reset();
    }
  }, [state]);

  return (
    <form ref={formRef} action={formAction} className="grid gap-3 sm:grid-cols-3">
      <FormField label="Full name" htmlFor="nu_name" required>
        <Input id="nu_name" name="full_name" required autoComplete="off" />
      </FormField>
      <FormField label="Email" htmlFor="nu_email" required>
        <Input id="nu_email" name="email" type="email" required autoComplete="off" />
      </FormField>
      <FormField
        label="Starting password"
        htmlFor="nu_password"
        required
        hint="Give it to them yourself. They choose their own when they first sign in."
      >
        <Input
          id="nu_password"
          name="password"
          type="text"
          required
          minLength={8}
          autoComplete="off"
        />
      </FormField>
      <div className="sm:col-span-3">
        <AccessFields idPrefix="nu" roles={[]} level="none" showLevel={isAdmin} />
      </div>
      {state && !state.ok && (
        <p className="sm:col-span-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {state.error}
        </p>
      )}
      <div className="sm:col-span-3">
        <SubmitButton />
      </div>
    </form>
  );
}

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Adding…" : "Add user"}
    </Button>
  );
}
