import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

import { Sidebar } from "@/components/sidebar";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { ViewAsBanner } from "@/components/view-as-banner";
import { getSessionUser } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/server";
import { visibleModules } from "@/lib/modules";

const geistSans = Geist({
  variable: "--font-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "CombatPro",
  description: "Operations platform for combat sports promoters and sanctioning bodies.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "CombatPro",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getSessionUser();
  const visibleSlugs = session
    ? visibleModules(session.approvedRoles, session.isStaff).map((m) => m.slug)
    : [];
  const navUser = session
    ? {
        email: session.email,
        fullName: session.fullName,
        avatarUrl: session.avatarUrl,
        isStaff: session.isStaff,
        actualIsStaff: session.actualIsStaff,
        isAdmin: session.isAdmin,
        actualIsAdmin: session.actualIsAdmin,
        viewAsRole: session.viewAsRole,
        viewAsEmployee: session.viewAsEmployee,
        viewAsUser: session.viewAsUser,
      }
    : null;
  // People an admin can view the app as (the "View as" menu).
  const viewAsPeople = session?.actualIsAdmin
    ? (
        ((
          await createAdminClient()
            .from("profiles")
            .select("id, full_name, email")
            .order("full_name")
        ).data ?? []) as { id: string; full_name: string | null; email: string }[]
      ).map((p) => ({ id: p.id, name: p.full_name ?? p.email }))
    : [];

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full bg-background text-foreground">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <div className="flex min-h-screen">
            <Sidebar user={navUser} visibleSlugs={visibleSlugs} viewAsPeople={viewAsPeople} />
            <main data-app-main className="flex min-w-0 flex-1 flex-col">
              {session && (session.viewAsRole || session.viewAsEmployee || session.viewAsUser) && (
                <ViewAsBanner
                  role={session.viewAsRole}
                  employee={session.viewAsEmployee}
                  userName={session.viewAsUser?.name}
                />
              )}
              {children}
            </main>
          </div>
          <Toaster position="bottom-right" />
        </ThemeProvider>
      </body>
    </html>
  );
}
