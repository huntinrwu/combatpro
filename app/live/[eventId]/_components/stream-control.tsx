"use client";

import { useActionState, useState, useTransition } from "react";
import { Copy, ExternalLink, Video } from "lucide-react";
import { toast } from "sonner";

import {
  endEventStream,
  setStreamChat,
  startEventStream,
  type StreamResult,
} from "../stream-actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FormField } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import type { EventStream } from "@/lib/stream";

const initial: StreamResult = { error: null };

// Header control in the control room: paste the YouTube live link here and
// this event's page on the stream site starts showing it. The link is never
// entered on that site.
export function StreamControl({
  eventId,
  stream,
  streamUrl,
  streamQr,
}: {
  eventId: string;
  stream: EventStream | null;
  // This event's page on the stream site, and a QR code (SVG) for it.
  streamUrl: string;
  streamQr: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [startState, startAction, starting] = useActionState(startEventStream, initial);
  const [endState, endAction, ending] = useActionState(endEventStream, initial);
  const [chatPending, startChat] = useTransition();
  const [chatError, setChatError] = useState<string | null>(null);
  const error = startState.error ?? endState.error ?? chatError;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          stream ? (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-2 py-1 font-semibold text-white transition-colors hover:bg-red-500"
            >
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
              Streaming
            </button>
          ) : (
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2 py-1 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
            >
              <Video className="h-3 w-3" />
              Stream
            </button>
          )
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{stream ? "This event is streaming" : "Stream this event"}</DialogTitle>
          <DialogDescription>
            {stream
              ? "Viewers are watching on the stream site."
              : "Start the broadcast on YouTube first, then paste its link here."}
          </DialogDescription>
        </DialogHeader>

        {/* This event's own stream page. The link and code never change, so
            they can be shared or printed before the stream starts. */}
        <div className="flex min-w-0 items-center gap-3 rounded-lg border border-border p-3">
          {streamQr && (
            // SVG produced by the qrcode library from our own URL.
            <div
              className="h-24 w-24 shrink-0 rounded-md bg-white p-1"
              dangerouslySetInnerHTML={{ __html: streamQr }}
            />
          )}
          <div className="min-w-0 flex-1 space-y-2 text-sm">
            <p className="text-xs text-muted-foreground">
              {stream
                ? "Viewers watch on this event's page."
                : "This event's stream page. Share the link or the code any time."}
            </p>
            <a
              href={streamUrl}
              target="_blank"
              rel="noopener"
              className="flex min-w-0 items-center gap-1 underline underline-offset-4 hover:text-foreground"
            >
              <span className="min-w-0 truncate">{streamUrl.replace(/^https?:\/\//, "")}</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            </a>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(streamUrl);
                  toast.success("Link copied");
                } catch {
                  toast.error("Couldn't copy. Select the link and copy it by hand.");
                }
              }}
            >
              <Copy className="h-3.5 w-3.5" />
              Copy link
            </Button>
          </div>
        </div>

        {stream && stream.chat_enabled !== undefined && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-foreground"
                checked={stream.chat_enabled}
                disabled={chatPending}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  startChat(async () => {
                    const result = await setStreamChat(eventId, enabled);
                    setChatError(result.error);
                  });
                }}
              />
              Chat on the stream site
            </label>
            <a
              href={`/live/${eventId}/chat`}
              target="_blank"
              rel="noopener"
              className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground"
            >
              Moderate chat
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}

        <form action={startAction} className="grid min-w-0 gap-3">
          <input type="hidden" name="event_id" value={eventId} />
          <FormField
            label={stream ? "Switch to a different YouTube link" : "YouTube live link"}
            htmlFor="stream_url"
            required
          >
            <Input
              id="stream_url"
              name="youtube_url"
              placeholder="https://www.youtube.com/watch?v=…"
              autoComplete="off"
              required
            />
          </FormField>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            <Button type="submit" variant={stream ? "outline" : "default"} disabled={starting}>
              {starting ? "Going live…" : stream ? "Switch video" : "Go live"}
            </Button>
            {stream && (
              <Button
                type="submit"
                variant="destructive"
                formAction={endAction}
                formNoValidate
                disabled={ending}
              >
                {ending ? "Ending…" : "End stream"}
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
