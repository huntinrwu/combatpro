"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bell } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

type BellItem = {
  id: string;
  title: string;
  body: string | null;
  href: string | null;
  created_at: string;
  read_at: string | null;
};

type BellState = { items: BellItem[]; unread: number };

const EVERY_MS = 60_000;

// The signed-in person's notifications, refreshed every minute and whenever
// they come back to the tab.
export function useNotifications(enabled: boolean) {
  const [state, setState] = useState<BellState>({ items: [], unread: 0 });

  const refresh = useCallback(async () => {
    if (!enabled || document.visibilityState === "hidden") return;
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (res.ok) setState((await res.json()) as BellState);
    } catch {}
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    const timer = setInterval(refresh, EVERY_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled, refresh]);

  // Shown as read straight away; the server catches up behind it.
  const markRead = useCallback((id?: string) => {
    const now = new Date().toISOString();
    setState((s) => {
      const items = s.items.map((n) =>
        n.read_at || (id && n.id !== id) ? n : { ...n, read_at: now },
      );
      const cleared = s.items.filter((n) => !n.read_at && (!id || n.id === id)).length;
      return { items, unread: id ? Math.max(0, s.unread - cleared) : 0 };
    });
    void fetch("/api/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(id ? { id } : {}),
    }).catch(() => {});
  }, []);

  return { ...state, markRead, refresh };
}

function ago(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function NotificationBell({
  collapsed,
  items,
  unread,
  markRead,
  refresh,
}: {
  collapsed: boolean;
  items: BellItem[];
  unread: number;
  markRead: (id?: string) => void;
  refresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const label = unread > 0 ? `Notifications (${unread} new)` : "Notifications";

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) refresh();
      }}
    >
      <DropdownMenuTrigger
        title={collapsed ? label : undefined}
        aria-label={label}
        className={cn(
          "relative flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground",
          collapsed && "justify-center",
        )}
      >
        <Bell className="h-4 w-4 shrink-0" />
        {!collapsed && <span className="flex-1 truncate text-left">Notifications</span>}
        {unread > 0 &&
          (collapsed ? (
            <span className="absolute right-1.5 top-1 h-2 w-2 rounded-full bg-[var(--brand)]" />
          ) : (
            <span className="rounded-full bg-brand px-1.5 py-0.5 text-[10px] font-semibold leading-none text-brand-foreground">
              {unread > 99 ? "99+" : unread}
            </span>
          ))}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="right"
        className="w-[min(22rem,calc(100vw-2rem))] p-0"
      >
        <div className="flex items-center justify-between border-b border-border/60 px-3 py-2">
          <span className="text-sm font-medium">Notifications</span>
          {unread > 0 && (
            <button
              type="button"
              onClick={() => markRead()}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Mark all read
            </button>
          )}
        </div>
        {items.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">
            Nothing yet. You&apos;ll hear here when something changes for you.
          </p>
        ) : (
          <ul className="max-h-[60vh] divide-y divide-border/60 overflow-y-auto">
            {items.map((n) => {
              const row = (
                <>
                  <span
                    className={cn(
                      "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                      n.read_at ? "bg-transparent" : "bg-[var(--brand)]",
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "block text-sm",
                        n.read_at ? "text-muted-foreground" : "font-medium text-foreground",
                      )}
                    >
                      {n.title}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {n.body ? `${n.body} · ` : ""}
                      {ago(n.created_at)}
                    </span>
                  </span>
                </>
              );
              const cls = "flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-muted/60";
              return (
                <li key={n.id}>
                  {n.href ? (
                    <Link
                      href={n.href}
                      className={cls}
                      onClick={() => {
                        if (!n.read_at) markRead(n.id);
                        setOpen(false);
                      }}
                    >
                      {row}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className={cls}
                      onClick={() => !n.read_at && markRead(n.id)}
                    >
                      {row}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
