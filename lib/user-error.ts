// An error whose message is meant for the person using the app ("Weight looks
// wrong."), as opposed to a bug.
//
// In production, the text of an error thrown on the server never reaches the
// browser: it is replaced by a generic one. The only thing that survives the
// trip is `digest`, so the message rides in there and `errorMessage` reads it
// back out on the other side.
const PREFIX = "USER:";

export class UserError extends Error {
  digest: string;

  constructor(message: string) {
    super(message);
    this.name = "UserError";
    this.digest = PREFIX + message;
  }
}

// The text to show for a failed action: the UserError's message when there is
// one, otherwise `fallback`. Works on both sides of the server boundary.
export function errorMessage(err: unknown, fallback = "Something went wrong."): string {
  if (err && typeof err === "object") {
    const digest = (err as { digest?: unknown }).digest;
    if (typeof digest === "string" && digest.startsWith(PREFIX)) {
      return digest.slice(PREFIX.length) || fallback;
    }
    // Local development, and errors raised in the browser itself.
    if (process.env.NODE_ENV !== "production" || !("digest" in err)) {
      const message = (err as { message?: unknown }).message;
      if (typeof message === "string" && message) return message;
    }
  }
  return fallback;
}
