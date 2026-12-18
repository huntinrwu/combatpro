import { notFound } from "next/navigation";
import { Download, FileText, ImageIcon, Megaphone, Trash2, Upload } from "lucide-react";

import { deleteEventFile } from "./actions";
import { FileUploader } from "./_components/file-uploader";
import { loadEvent } from "../_lib/event-detail";
import { eventDoc } from "../_lib/event-exports";
import { DownloadMenu } from "@/components/download-menu";
import { tableSection } from "@/lib/export/types";
import { db } from "@/lib/db/client";
import { getSessionUser, requireModuleAccess } from "@/lib/auth/session";
import { canEditEvent } from "@/lib/auth/roles";
import { fmtDateShort } from "@/lib/format-utils";
import { pickSort, type SortOption } from "@/lib/sort";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SortControl } from "@/components/sort-control";
import { ToastedForm } from "@/components/forms/toasted-form";
import {
  EVENT_FILES_BUCKET,
  EVENT_FILE_CATEGORY_LABELS,
  PUBLIC_EVENT_FILE_CATEGORIES,
  fmtFileSize,
  isImageType,
  type EventFile,
} from "@/lib/event-files";

type FileWithUrl = EventFile & { url: string | null };

export default async function EventFilesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sort?: string; sort2?: string }>;
}) {
  await requireModuleAccess("events");
  const { id } = await params;
  const sp = await searchParams;
  const supabase = db();
  const [detail, session, filesRes] = await Promise.all([
    loadEvent(id),
    getSessionUser(),
    supabase
      .from("event_files")
      .select("id, event_id, category, filename, storage_path, content_type, size_bytes, uploaded_by, created_at")
      .eq("event_id", id)
      .order("created_at", { ascending: false }),
  ]);
  if (!detail) notFound();
  const { event } = detail;
  const canEdit = session ? canEditEvent(event, session) : false;

  if (filesRes.error) {
    console.error("[event_files]", filesRes.error.code, filesRes.error.message);
    return (
      <Card collapsible={false}>
        <CardContent className="text-sm text-muted-foreground">
          Event files aren&apos;t available yet. The database migration{" "}
          <code>0043_event_files.sql</code> needs to be applied.
        </CardContent>
      </Card>
    );
  }

  // Documents are for the people running the event; posters and photos are
  // for anyone who can open it.
  const visible = ((filesRes.data ?? []) as EventFile[]).filter(
    (f) => canEdit || PUBLIC_EVENT_FILE_CATEGORIES.includes(f.category),
  );

  // The bucket is private: every link is a signed URL that expires.
  let files: FileWithUrl[] = [];
  if (visible.length > 0 && session) {
    const { data: signed } = await supabase.storage
      .from(EVENT_FILES_BUCKET)
      .createSignedUrls(
        visible.map((f) => f.storage_path),
        60 * 60,
      );
    files = visible.map((f, i) => ({ ...f, url: signed?.[i]?.signedUrl ?? null }));
  }

  // The first is the default: newest upload first, as the query returns them.
  const photoSorts: SortOption<FileWithUrl>[] = [
    { key: "added", label: "Date added", value: (f) => f.created_at, desc: true },
    { key: "name", label: "Name", value: (f) => f.filename },
    { key: "size", label: "Size", value: (f) => f.size_bytes, desc: true },
  ];
  const otherSorts: SortOption<FileWithUrl>[] = [
    ...photoSorts,
    { key: "type", label: "Type", value: (f) => EVENT_FILE_CATEGORY_LABELS[f.category] },
  ];
  const sort = pickSort(sp.sort, photoSorts);
  const sort2 = pickSort(sp.sort2, otherSorts);

  // Posters are not sortable: the newest one is the main poster.
  const posters = files.filter((f) => f.category === "poster");
  const images = sort
    .apply(files)
    .filter((f) => f.category !== "poster" && isImageType(f.content_type));
  const others = sort2
    .apply(files)
    .filter((f) => f.category !== "poster" && !isImageType(f.content_type));

  // A list of the files shown, never the links: those are signed and expire.
  const filesDoc = eventDoc(event, "Files", [
    tableSection(
      undefined,
      [...posters, ...images, ...others],
      {
        "Name": (f) => f.filename,
        "Category": (f) => EVENT_FILE_CATEGORY_LABELS[f.category],
        "Size": (f) => fmtFileSize(f.size_bytes),
        "Added": (f) => fmtDateShort(f.created_at.slice(0, 10)),
      },
      "No files yet.",
    ),
  ]);

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <Card collapsible={false}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Megaphone className="h-4 w-4" />
              Event poster{posters.length === 1 ? "" : "s"} ({posters.length})
            </CardTitle>
            {files.length > 0 && (
              <CardAction>
                <DownloadMenu doc={filesDoc} label="File list" />
              </CardAction>
            )}
          </CardHeader>
          <CardContent>
            <p className="mb-3 text-xs text-muted-foreground">
              Shown on the public event page once the event is scheduled. The most recent
              upload is the main poster.
            </p>
            {posters.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No poster yet.{canEdit ? " Upload one as “Event poster” from the panel on the right." : ""}
              </p>
            ) : (
              <ImageGrid eventId={event.id} files={posters} canEdit={canEdit} markFirst />
            )}
          </CardContent>
        </Card>

        <Card collapsible={false}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ImageIcon className="h-4 w-4" />
              Photos ({images.length})
            </CardTitle>
            <CardAction>
              <SortControl {...sort.control} />
            </CardAction>
          </CardHeader>
          <CardContent>
            {images.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No photos yet.{canEdit ? " Upload them from the panel on the right." : ""}
              </p>
            ) : (
              <ImageGrid eventId={event.id} files={images} canEdit={canEdit} />
            )}
          </CardContent>
        </Card>

        {(canEdit || others.length > 0) && (
          <Card collapsible={false}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <FileText className="h-4 w-4" />
                Other files ({others.length})
              </CardTitle>
              <CardAction>
                <SortControl {...sort2.control} paramName="sort2" />
              </CardAction>
            </CardHeader>
            <CardContent>
              {others.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No documents yet. Contracts, permits, insurance certificates and the like go here.
                </p>
              ) : (
                <ul className="divide-y divide-border rounded-md border border-border/70">
                  {others.map((f) => (
                    <li key={f.id} className="flex items-center gap-3 px-3 py-2">
                      <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium" title={f.filename}>
                          {f.filename}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {fmtFileSize(f.size_bytes)} · added {fmtDateShort(f.created_at.slice(0, 10))}
                        </div>
                      </div>
                      <Badge variant="outline">{EVENT_FILE_CATEGORY_LABELS[f.category]}</Badge>
                      {f.url && (
                        <a
                          href={f.url}
                          target="_blank"
                          rel="noopener"
                          className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                          aria-label={`Open ${f.filename}`}
                          title="Open"
                        >
                          <Download className="h-4 w-4" />
                        </a>
                      )}
                      {canEdit && <DeleteButton eventId={event.id} file={f} />}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {canEdit && (
        <Card collapsible={false} className="h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Upload className="h-4 w-4" />
              Upload
            </CardTitle>
          </CardHeader>
          <CardContent>
            <FileUploader eventId={event.id} />
            <p className="mt-3 text-xs text-muted-foreground">
              Event posters appear on the public event page. Photos can be seen by anyone
              signed in who can open this event. Documents and other files are only visible to
              staff and the event&apos;s promoter.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function DeleteButton({ eventId, file }: { eventId: string; file: EventFile }) {
  return (
    <ToastedForm action={deleteEventFile} confirm="Delete this file? This can&apos;t be undone." successMessage="File deleted">
      <input type="hidden" name="event_id" value={eventId} />
      <input type="hidden" name="file_id" value={file.id} />
      <button
        type="submit"
        className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
        aria-label={`Delete ${file.filename}`}
        title="Delete"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </ToastedForm>
  );
}

function ImageGrid({
  eventId,
  files,
  canEdit,
  markFirst = false,
}: {
  eventId: string;
  files: FileWithUrl[];
  canEdit: boolean;
  markFirst?: boolean;
}) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {files.map((f, i) => (
        <li key={f.id} className="overflow-hidden rounded-lg border border-border/70">
          <a href={f.url ?? undefined} target="_blank" rel="noopener" title="Open full size">
            {f.url ? (
              // Signed URLs change on every load, so next/image caching doesn't apply.
              // eslint-disable-next-line @next/next/no-img-element
              <img decoding="async"
                src={f.url}
                alt={f.filename}
                loading="lazy"
                className="aspect-[3/4] w-full bg-muted object-cover"
              />
            ) : (
              <div className="flex aspect-[3/4] items-center justify-center bg-muted text-xs text-muted-foreground">
                Preview unavailable
              </div>
            )}
          </a>
          <div className="flex items-start gap-2 p-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium" title={f.filename}>
                {f.filename}
              </div>
              <div className="text-[10px] text-muted-foreground">
                {markFirst && i === 0 && files.length > 1 ? "Main poster · " : ""}
                {fmtFileSize(f.size_bytes)}
              </div>
            </div>
            {canEdit && <DeleteButton eventId={eventId} file={f} />}
          </div>
        </li>
      ))}
    </ul>
  );
}
