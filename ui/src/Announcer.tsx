import { useSyncExternalStore } from "react";
import { getAnnouncement, subscribeAnnouncement } from "./announce";

export function Announcer() {
  const message = useSyncExternalStore(subscribeAnnouncement, getAnnouncement, getAnnouncement);
  return (
    <div role="status" aria-live="polite" className="sr-only">
      {message}
    </div>
  );
}
