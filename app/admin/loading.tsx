/** Shown while an admin tab loads; the admin header and tabs stay put. */
export default function Loading() {
  return (
    <div className="animate-pulse space-y-3" aria-busy="true" aria-label="Loading">
      <div className="h-10 rounded-lg bg-muted" />
      <div className="h-10 rounded-lg bg-muted" />
      <div className="h-10 rounded-lg bg-muted" />
      <div className="h-10 w-4/5 rounded-lg bg-muted" />
    </div>
  );
}
