"use client";

import { useState } from "react";
import {
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  FileType,
  Loader2,
  Sheet,
  Text as TextIcon,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  EXPORT_FORMATS,
  EXPORT_FORMAT_LABELS,
  type ExportDoc,
  type ExportFormat,
} from "@/lib/export/types";

const ICONS: Record<ExportFormat, LucideIcon> = {
  xlsx: FileSpreadsheet,
  csv: Sheet,
  pdf: FileText,
  docx: FileType,
  txt: TextIcon,
};

// What one button can download: a single doc, or several named ones (a page
// that shows both a roster and a fight card offers each).
export type DownloadChoice = { label: string; doc: ExportDoc };

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Let the download start before the URL goes away.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function DownloadMenu({
  doc,
  docs,
  label = "Download",
  size = "sm",
  variant = "outline",
  align = "end",
  className,
}: {
  doc?: ExportDoc;
  docs?: DownloadChoice[];
  label?: string;
  size?: "xs" | "sm" | "default";
  variant?: "outline" | "ghost" | "secondary" | "default";
  align?: "start" | "end";
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const choices: DownloadChoice[] = docs ?? (doc ? [{ label: doc.title, doc }] : []);
  if (choices.length === 0) return null;

  async function download(target: ExportDoc, format: ExportFormat) {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format, doc: target }),
      });
      if (!res.ok) {
        const message = res.status < 500 ? await res.text().catch(() => "") : "";
        throw new Error(message || "Could not build that file. Try again.");
      }
      const named = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "");
      saveBlob(await res.blob(), named?.[1] ?? `${target.filename || "export"}.${format}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Download failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const formatItems = (target: ExportDoc) =>
    EXPORT_FORMATS.map((format) => {
      const Icon = ICONS[format];
      return (
        <DropdownMenuItem key={format} onClick={() => download(target, format)}>
          <Icon className="h-3.5 w-3.5" />
          <span>{EXPORT_FORMAT_LABELS[format]}</span>
        </DropdownMenuItem>
      );
    });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size={size}
            variant={variant}
            disabled={busy}
            className={["print:hidden", className].filter(Boolean).join(" ")}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {label}
            <ChevronDown className="h-3 w-3" />
          </Button>
        }
      />
      <DropdownMenuContent align={align} className="w-60">
        {choices.map((choice, i) => (
          <DropdownMenuGroup key={choice.label}>
            {i > 0 && <DropdownMenuSeparator />}
            {choices.length > 1 && <DropdownMenuLabel>{choice.label}</DropdownMenuLabel>}
            {formatItems(choice.doc)}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
