"use client";

import { useEffect } from "react";

import { errorMessage } from "@/lib/user-error";
import { Button } from "@/components/ui/button";

// What a section shows when its page fails to load, in place of a blank
// screen. The sidebar stays, so there is always a way out.
export function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto mt-16 max-w-md text-center">
      <h2 className="font-heading text-xl font-semibold tracking-tight">
        That didn&apos;t work
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {errorMessage(error, "Something went wrong loading this page.")}
      </p>
      <div className="mt-5 flex justify-center gap-2">
        <Button size="sm" onClick={() => retry()}>
          Try again
        </Button>
        <Button size="sm" variant="outline" onClick={() => history.back()}>
          Go back
        </Button>
      </div>
    </div>
  );
}
