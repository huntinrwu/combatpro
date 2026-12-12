"use client";

import { useActionState, useState, useTransition } from "react";
import { ExternalLink, Video } from "lucide-react";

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
import { STREAM_SITE_URL, type EventStream } from "@/lib/stream";

const initial: StreamResult = { error: null };

// Header control in the control room: paste the YouTube live link here and
// the stream site starts showing it. The link is never entered on that site.
export function StreamControl({
  eventId,
  stream,
}: {
  eventId: string;
  stream: EventStream | null;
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

        {stream && (
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- remote YouTube thumbnail */}
            <img
              src={`https://i.ytimg.com/vi/${stream.youtube_video_id}/mqdefault.jpg`}
              alt=""
              className="aspect-video w-32 rounded-md bg-black object-cover"
            />
            <a
              href={STREAM_SITE_URL}
              target="_blank"
              rel="noopener"
              className="inline-flex items-center gap-1 text-sm underline underline-offset-4 hover:text-foreground"
            >
              Open the stream site
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}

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

        <form action={startAction} className="grid gap-3">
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
