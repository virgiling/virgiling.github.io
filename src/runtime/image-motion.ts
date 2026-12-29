import { transition, stop, reduced, durations } from "./motion";

// Article images (including dynamically imported previews) scale gently on
// pointer hover and keyboard focus via shared Motion, resetting synchronously
// before medium-zoom measures the resting image rect.
export function initImageMotion(doc: Document = document) {
  const hoverable = matchMedia("(any-hover: hover)");
  const active = new Set<HTMLAnchorElement>();
  const tracked = new Set<HTMLAnchorElement>();
  const listeners: Array<() => void> = [];
  let hovered: HTMLAnchorElement | undefined,
    focused: HTMLAnchorElement | undefined,
    disposed = false;

  function candidate(target: EventTarget | null) {
    if (!(target instanceof Element)) return;
    const link = target.closest<HTMLAnchorElement>("a[data-image-zoom]");
    if (!link || !link.querySelector("img")) return;
    return link;
  }

  function focusCandidate(target: EventTarget | null) {
    const link = candidate(target);
    if (!link) return;
    try {
      return link.matches(":focus-visible") ? link : undefined;
    } catch {
      return link;
    }
  }

  function isZoomOpen(link?: HTMLAnchorElement) {
    return Boolean(
      doc.body?.classList?.contains("medium-zoom--opened") ||
      link?.querySelector(".medium-zoom-image--hidden"),
    );
  }

  function settle(link: HTMLAnchorElement, next: boolean, instant: boolean) {
    const from = getComputedStyle(link).transform;
    stop(link);
    if (next) active.add(link);
    else active.delete(link);
    link.classList.toggle("is-image-emphasized", next);
    if (instant || !link.isConnected) {
      tracked.delete(link);
      return;
    }
    tracked.add(link);
    void transition(
      link,
      { transform: [from, getComputedStyle(link).transform] },
      durations.imageHover,
    ).finally(() => {
      if (!active.has(link)) tracked.delete(link);
    });
  }

  function resetAll() {
    for (const link of new Set([...active, ...tracked])) {
      stop(link);
      link.classList.remove("is-image-emphasized");
    }
    active.clear();
    tracked.clear();
  }

  function sync(instant = false) {
    if (disposed) return;
    if (!hoverable.matches || doc.hidden) hovered = undefined;
    if (reduced.matches || doc.hidden || isZoomOpen()) {
      resetAll();
      return;
    }
    const desired = new Set<HTMLAnchorElement>();
    for (const link of [hovered, focused]) {
      if (link?.isConnected && !isZoomOpen(link)) desired.add(link);
    }
    for (const link of [...active]) {
      if (!desired.has(link)) settle(link, false, instant);
    }
    for (const link of desired) {
      if (!active.has(link)) settle(link, true, instant);
    }
  }

  function listen(
    target: Pick<EventTarget, "addEventListener" | "removeEventListener">,
    type: string,
    handler: (event: Event) => void,
    capture = false,
  ) {
    target.addEventListener(type, handler, capture);
    listeners.push(() => target.removeEventListener(type, handler, capture));
  }

  for (const type of ["pointerover", "pointerout"])
    listen(doc, type, (event) => {
      const pointer = event as PointerEvent;
      if (pointer.pointerType === "touch" || !hoverable.matches) return;
      hovered = candidate(
        type === "pointerover" ? pointer.target : pointer.relatedTarget,
      );
      sync();
    });

  listen(doc, "pointercancel", () => {
    hovered = undefined;
    sync();
  });

  for (const type of ["focusin", "focusout"])
    listen(doc, type, (event) => {
      const focus = event as FocusEvent;
      focused = focusCandidate(
        type === "focusin" ? focus.target : focus.relatedTarget,
      );
      sync();
    });

  // Capture phase runs before image-zoom opens so medium-zoom clones the
  // unscaled resting box without a closing jump.
  listen(
    doc,
    "click",
    (event) => {
      const click = event as MouseEvent;
      if (
        click.button !== 0 ||
        click.metaKey ||
        click.ctrlKey ||
        click.shiftKey ||
        click.altKey
      )
        return;
      const link = candidate(click.target);
      if (!link) return;
      if (hovered === link) hovered = undefined;
      if (focused === link) focused = undefined;
      if (active.has(link) || tracked.has(link)) settle(link, false, true);
    },
    true,
  );

  const preferences = () => sync(true);
  listen(reduced, "change", preferences);
  listen(hoverable, "change", preferences);
  listen(doc, "visibilitychange", preferences);

  focused = focusCandidate(doc.activeElement);
  sync(true);

  return {
    destroy() {
      if (disposed) return;
      disposed = true;
      hovered = focused = undefined;
      resetAll();
      listeners.splice(0).forEach((remove) => remove());
    },
  };
}
