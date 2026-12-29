import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Element as MotionElement, environment } from "./helpers/runtime-bundle";
import { readSiteStyles } from "./helpers/styles";

function setup({ hover = true, reduce = false } = {}) {
  const bodyClasses = new Set<string>();
  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    activeElement: null as unknown,
    body: { classList: { contains: (name: string) => bodyClasses.has(name) } },
  });
  const hoverable = Object.assign(new EventTarget(), { matches: hover });
  const preference = Object.assign(new EventTarget(), { matches: reduce });
  const linkClasses = new Map<MotionElement, Set<string>>();
  const api = environment({
    document: doc,
    Element: MotionElement,
    HTMLElement: MotionElement,
    matchMedia: (query: string) =>
      query.includes("any-hover") ? hoverable : preference,
    getComputedStyle: (element: MotionElement) => ({
      transform:
        element.style.transform ||
        (linkClasses.get(element)?.has("is-image-emphasized")
          ? "scale(1.02)"
          : "none"),
    }),
  });

  function imageLink({
    hasImage = true,
    zoomable = true,
    focusVisible = true,
    hiddenImage = false,
  } = {}) {
    const classes = new Set<string>();
    const state = { focusVisible, hiddenImage };
    const link = Object.assign(new MotionElement(), {
      classList: {
        add: (name: string) => classes.add(name),
        remove: (name: string) => classes.delete(name),
        toggle: (name: string, on: boolean) =>
          on ? classes.add(name) : classes.delete(name),
        contains: (name: string) => classes.has(name),
      },
      closest: (selector: string): MotionElement | null =>
        zoomable && selector === "a[data-image-zoom]" ? link : null,
      querySelector: (selector: string) => {
        if (selector === "img") return hasImage ? img : undefined;
        if (selector === ".medium-zoom-image--hidden")
          return state.hiddenImage ? img : undefined;
        return undefined;
      },
      matches: (selector: string) =>
        selector === ":focus-visible" ? state.focusVisible : false,
    });
    const img = Object.assign(new MotionElement(), {
      closest: (selector: string): MotionElement | null =>
        zoomable && selector === "a[data-image-zoom]" ? link : null,
    });
    linkClasses.set(link, classes);
    return { link, img, classes, state };
  }

  function emit(
    type: string,
    target: MotionElement | null,
    values: Record<string, unknown> = {},
  ) {
    const event = new Event(type, { cancelable: true });
    Object.defineProperty(event, "target", { value: target });
    Object.assign(
      event,
      {
        pointerType: "mouse",
        relatedTarget: null,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      },
      values,
    );
    doc.dispatchEvent(event);
    return event;
  }

  return {
    doc,
    bodyClasses,
    hoverable,
    preference,
    api,
    imageLink,
    emit,
    controller: api.initImageMotion(),
  };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("article images enlarge by 2% through shared Motion on hover and settle back cleanly on reversal", async () => {
  const e = setup(),
    { link, img, classes } = e.imageLink();
  e.emit("pointerover", img);
  assert.ok(classes.has("is-image-emphasized"));
  assert.equal(link.animations.length, 1);
  assert.deepEqual(Array.from(link.animations[0].keyframes.transform as string[]), [
    "none",
    "scale(1.02)",
  ]);
  assert.equal(link.animations[0].duration, 220);
  // Moving between child img and wrapping anchor keeps a single emphasis.
  e.emit("pointerout", img, { relatedTarget: link });
  e.emit("pointerover", link);
  assert.equal(link.animations.length, 1);
  e.emit("pointerout", link, { relatedTarget: null });
  assert.equal(classes.has("is-image-emphasized"), false);
  assert.equal(link.animations[0].playState, "idle");
  assert.equal(link.animations.length, 2);
  for (let i = 0; i < 4; i++) {
    e.emit("pointerover", img);
    e.emit("pointerout", img, { relatedTarget: null });
  }
  link.animations.forEach((animation) => animation.finish());
  await tick();
  assert.equal(link.style.transform, "");
  assert.equal(classes.size, 0);
  e.controller.destroy();
});

test("primary click settles hover synchronously for medium-zoom; modified clicks and active lightboxes behave cleanly", () => {
  const e = setup(),
    { link, img, classes, state } = e.imageLink();
  e.emit("pointerover", img);
  assert.ok(classes.has("is-image-emphasized"));
  // Modified clicks keep hover intact for native new-tab navigation.
  e.emit("click", img, { ctrlKey: true });
  assert.ok(classes.has("is-image-emphasized"));
  e.emit("click", img, { button: 1 });
  assert.ok(classes.has("is-image-emphasized"));
  // Primary click immediately clears scale without starting an exit tween.
  const countBeforeClick = link.animations.length;
  e.emit("click", img);
  assert.equal(classes.size, 0);
  assert.equal(link.animations[0].playState, "idle");
  assert.equal(link.animations.length, countBeforeClick);
  // Hover stays suppressed while lightbox is open or closing.
  e.bodyClasses.add("medium-zoom--opened");
  e.emit("pointerover", img);
  assert.equal(classes.size, 0);
  e.bodyClasses.delete("medium-zoom--opened");
  state.hiddenImage = true;
  e.emit("pointerover", img);
  assert.equal(classes.size, 0);
  state.hiddenImage = false;
  e.emit("pointerover", img);
  assert.ok(classes.has("is-image-emphasized"));
  e.controller.destroy();
});

test("touch pointers, non-hover devices and programmatic mouse-close focus do not stick enlarged; keyboard focus and preview images work", () => {
  const e = setup(),
    { link, img, classes, state } = e.imageLink();
  e.emit("pointerover", img, { pointerType: "touch" });
  assert.equal(link.animations.length, 0);
  // Non-focus-visible focus (e.g. post-click lightbox close restore) stays at rest.
  state.focusVisible = false;
  e.emit("focusin", link);
  assert.equal(classes.size, 0);
  assert.equal(link.animations.length, 0);
  // Keyboard focus-visible scales and survives pointer leave.
  state.focusVisible = true;
  e.emit("focusin", link);
  assert.ok(classes.has("is-image-emphasized"));
  e.emit("pointerover", img);
  e.emit("pointerout", img, { relatedTarget: null });
  assert.ok(classes.has("is-image-emphasized"));
  e.emit("focusout", link, { relatedTarget: null });
  assert.equal(classes.size, 0);
  // Non-zoom or image-less links are ignored; dynamically added preview images work automatically.
  const plain = e.imageLink({ zoomable: false });
  const empty = e.imageLink({ hasImage: false });
  e.emit("pointerover", plain.img);
  e.emit("pointerover", empty.link);
  assert.equal(plain.link.animations.length, 0);
  assert.equal(empty.link.animations.length, 0);
  const preview = e.imageLink();
  e.emit("pointerover", preview.img);
  assert.ok(preview.classes.has("is-image-emphasized"));
  e.controller.destroy();
  assert.equal(preview.classes.size, 0);
});

test("reduced motion, hover capability change, hidden page and destroy cancel both enter and exit animations", () => {
  const e = setup(),
    { link, img, classes } = e.imageLink();
  e.emit("pointerover", img);
  e.emit("pointerout", img, { relatedTarget: null });
  // Outgoing animation is running when page hides; must be cancelled too.
  assert.equal(link.animations[1].playState, "running");
  e.doc.hidden = true;
  e.doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(link.animations[1].playState, "idle");
  e.doc.hidden = false;
  e.emit("pointerover", img);
  e.preference.matches = true;
  e.preference.dispatchEvent(new Event("change"));
  assert.equal(classes.size, 0);
  assert.equal(link.style.transform, "");
  e.emit("pointerover", img);
  e.preference.matches = false;
  e.preference.dispatchEvent(new Event("change"));
  e.hoverable.matches = false;
  e.hoverable.dispatchEvent(new Event("change"));
  e.emit("pointerover", img);
  assert.equal(classes.size, 0);
  e.hoverable.matches = true;
  e.emit("pointerover", img);
  e.controller.destroy();
  e.controller.destroy();
  assert.equal(classes.size, 0);
  const count = link.animations.length;
  e.emit("pointerover", img);
  assert.equal(link.animations.length, count);
  const restored = e.api.initImageMotion();
  e.emit("pointerover", img);
  assert.equal(link.animations.length, count + 1);
  assert.ok(classes.has("is-image-emphasized"));
  restored.destroy();
});

test("image motion styles stay behind Motion and site owns BFCache lifecycle", async () => {
  const root = await readSiteStyles();
  const declarations: Record<string, string> = {};
  root.walkRules((rule) => {
    if (rule.selectors.includes(".image-zoom-link.is-image-emphasized")) {
      rule.walkDecls((decl) => {
        declarations[decl.prop] = decl.value;
      });
    }
  });
  assert.deepEqual(declarations, { transform: "scale(1.02)" });
  const site = await readFile("src/runtime/site.ts", "utf8");
  assert.match(site, /pagehide[\s\S]*imageMotion\.destroy\(\)/);
  assert.match(
    site,
    /pageshow[\s\S]*event\.persisted[\s\S]*imageMotion = initImageMotion\(\)/,
  );
});
