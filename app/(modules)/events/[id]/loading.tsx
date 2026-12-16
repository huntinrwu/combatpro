/** Shown while an event tab loads; the event header and tabs stay put. */
export default function Loading() {
  return (
    <div className="animate-pulse space-y-3" aria-busy="true" aria-label="Loading">
      <div className="h-24 rounded-xl bg-muted" />
      <div className="h-24 rounded-xl bg-muted" />
      <div className="h-24 w-4/5 rounded-xl bg-muted" />
    </div>
  );
}
