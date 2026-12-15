import { redirect } from "next/navigation";

import { WelcomeForm } from "./_components/welcome-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getSessionUser } from "@/lib/auth/session";

export default async function WelcomePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!user.mustSetPassword) redirect("/");

  return (
    <div className="mx-auto w-full max-w-md px-6 py-16">
      <Card>
        <CardHeader>
          <CardTitle className="font-heading text-2xl">Welcome to CombatPro</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p className="text-muted-foreground">
            Check your name and choose your own password. You&apos;ll sign in with{" "}
            <span className="font-medium text-foreground">{user.email}</span> from now on.
          </p>
          <WelcomeForm fullName={user.fullName ?? ""} />
          <form action="/logout" method="post">
            <button type="submit" className="text-xs text-muted-foreground underline hover:text-foreground">
              Sign out
            </button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
