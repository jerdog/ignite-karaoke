import { useEffect, useState } from "preact/hooks";
import { EventEditor } from "./EventEditor";
import { EventList } from "./EventList";

type Route = { view: "list" } | { view: "event"; id: string };

/** `#/` is the event list; `#/events/:id` is the editor. Anything else falls back to the list. */
export function parseHash(hash: string): Route {
  const m = /^#\/events\/([^/?#]+)\/?$/.exec(hash);
  return m ? { view: "event", id: decodeURIComponent(m[1]) } : { view: "list" };
}

export function App() {
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash));

  useEffect(() => {
    const onHash = () => {
      setRoute(parseHash(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <div class="admin">
      <header class="topbar">
        <a href="#/" class="brand">Ignite Karaoke <span>admin</span></a>
      </header>
      <main>{route.view === "event" ? <EventEditor key={route.id} id={route.id} /> : <EventList />}</main>
    </div>
  );
}
