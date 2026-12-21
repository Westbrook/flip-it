// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDomNavigator, getShadowHost, triggerHaptic } from '../src/dom.js';

interface RectInput {
  left: number;
  top: number;
  width?: number;
  height?: number;
}

function byId<T extends HTMLElement = HTMLElement>(
  id: string,
  root: Document | ShadowRoot = document,
): T {
  const el = root.getElementById(id);
  if (!el) {
    throw new Error(`Expected element #${id} to exist`);
  }
  return el as T;
}

function setRect(el: Element, { left, top, width = 100, height = 40 }: RectInput): DOMRect {
  const rect = {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON() {
      return this;
    },
  } as DOMRect;
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect);
  return rect;
}

describe('triggerHaptic', () => {
  const originalVibrate = navigator.vibrate;

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: originalVibrate,
    });
  });

  it('invokes navigator.vibrate with expected patterns', () => {
    const vibrateMock = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: vibrateMock,
    });

    triggerHaptic('step');
    triggerHaptic('activate');
    triggerHaptic('error');

    expect(vibrateMock).toHaveBeenNthCalledWith(1, 12);
    expect(vibrateMock).toHaveBeenNthCalledWith(2, [18, 25, 22]);
    expect(vibrateMock).toHaveBeenNthCalledWith(3, [40, 40, 40]);
  });

  it('does not throw when navigator is undefined, vibrate is missing, or vibrate throws', () => {
    vi.stubGlobal('navigator', undefined);
    expect(() => triggerHaptic('step')).not.toThrow();
    vi.unstubAllGlobals();

    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    expect(() => triggerHaptic('step')).not.toThrow();

    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: () => {
        throw new Error('Blocked outside user activation');
      },
    });
    expect(() => triggerHaptic('activate')).not.toThrow();
  });
});

describe('createDomNavigator', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('filters out inert subtrees, disabled, aria-disabled, hidden, display:none, visibility:hidden, and offscreen rects', () => {
    document.body.innerHTML = `
      <main>
        <button id="valid">Valid</button>
        <button id="disabled-btn" disabled>Disabled</button>
        <button id="aria-disabled-btn" aria-disabled="true">Aria Disabled</button>
        <button id="hidden-btn" hidden>Hidden</button>
        <button id="display-none-btn" style="display: none">Display None</button>
        <button id="visibility-hidden-btn" style="visibility: hidden">Visibility Hidden</button>
        <div inert>
          <button id="inert-child">Inert Child</button>
        </div>
        <div aria-hidden="true">
          <button id="aria-hidden-child">Aria Hidden Child</button>
        </div>
        <div style="display: none">
          <button id="hidden-parent-child">Hidden Parent Child</button>
        </div>
        <button id="offscreen-btn">Offscreen</button>
        <button id="zero-rect-btn">Zero Rect</button>
      </main>
    `;

    for (const id of [
      'valid',
      'disabled-btn',
      'aria-disabled-btn',
      'hidden-btn',
      'display-none-btn',
      'visibility-hidden-btn',
      'inert-child',
      'aria-hidden-child',
      'hidden-parent-child',
    ]) {
      setRect(byId(id), { left: 20, top: 20 });
    }

    setRect(byId('offscreen-btn'), { left: 20, top: 1200, width: 100, height: 40 });
    setRect(byId('zero-rect-btn'), { left: 20, top: 20, width: 0, height: 0 });

    const nav = createDomNavigator();
    const targets = nav.refresh();

    expect(targets.map((t) => t.element.id)).toEqual(['valid']);
    nav.destroy();
  });

  it('includes elements with zero-size or unmocked rects when viewportOnly is false', () => {
    document.body.innerHTML = `
      <button id="a">A</button>
      <button id="b" disabled>B</button>
      <a id="c" href="/home">Home</a>
    `;

    const nav = createDomNavigator({ viewportOnly: false });
    const targets = nav.refresh();
    expect(targets.map((t) => t.element.id)).toEqual(['a', 'c']);
    nav.destroy();
  });

  it('excludes interactive elements inside a closed [popover] subtree', () => {
    document.body.innerHTML = `
      <main>
        <button id="visible-btn">Visible</button>
        <div popover>
          <button id="closed-popover-btn">Hidden Popover Action</button>
        </div>
      </main>
    `;
    setRect(byId('visible-btn'), { left: 10, top: 10 });
    setRect(byId('closed-popover-btn'), { left: 10, top: 60 });

    const nav = createDomNavigator({ viewportOnly: false });
    const targets = nav.refresh();
    expect(targets.map((t) => t.element.id)).toEqual(['visible-btn']);
    nav.destroy();
  });

  it('ignores [data-flip-ignore] subtrees and overlays including aria-modal and popover', () => {
    document.body.innerHTML = `
      <main>
        <button id="page-btn">Page Action</button>
      </main>
      <div data-flip-ignore>
        <button id="hud-btn">HUD Action</button>
      </div>
      <div aria-modal="true" data-flip-ignore>
        <button id="toast-btn">Toast Close</button>
      </div>
      <div popover="manual" data-flip-ignore>
        <button id="log-btn">Pinned Log</button>
      </div>
    `;
    const nav = createDomNavigator({ viewportOnly: false });
    const targets = nav.refresh();
    expect(targets.map((t) => t.element.id)).toEqual(['page-btn']);
    expect(nav.hasDismissibleLayer()).toBe(false);
    nav.destroy();
  });

  it('traverses open Shadow DOM and resolves regions across shadow boundaries', () => {
    document.body.innerHTML = `<main id="main-region"><x-card></x-card></main>`;
    const card = document.querySelector('x-card');
    if (!card) {
      throw new Error('Expected x-card to exist');
    }
    const shadow = card.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <section data-flip-region="shadow-controls">
        <button id="shadow-btn">Shadow Action</button>
      </section>
      <a id="shadow-link" href="#details">Details</a>
    `;

    const shadowBtn = byId('shadow-btn', shadow);
    const shadowLink = byId('shadow-link', shadow);
    setRect(shadowBtn, { left: 10, top: 10 });
    setRect(shadowLink, { left: 10, top: 60 });

    const nav = createDomNavigator();
    const targets = nav.refresh();

    expect(targets).toHaveLength(2);
    expect(targets[0]?.element).toBe(shadowBtn);
    expect(targets[0]?.regionId).toBe('shadow-controls');
    expect(targets[1]?.element).toBe(shadowLink);
    expect(targets[1]?.regionId).toBe('main-region');
    nav.destroy();
  });

  it('groups targets by landmark regions and wraps step and stepRegion cleanly', () => {
    document.body.innerHTML = `
      <header>
        <a id="h1" href="#1">Logo</a>
        <a id="h2" href="#2">Login</a>
      </header>
      <main>
        <button id="m1">First</button>
        <button id="m2">Second</button>
      </main>
      <section data-flip-region="sidebar">
        <button id="s1">Filter</button>
      </section>
      <footer>
        <a id="f1" href="#3">Privacy</a>
      </footer>
      <button id="orphan">Orphan</button>
    `;

    setRect(byId('h1'), { left: 10, top: 10 });
    setRect(byId('h2'), { left: 150, top: 10 });
    setRect(byId('m1'), { left: 10, top: 100 });
    setRect(byId('m2'), { left: 150, top: 100 });
    setRect(byId('s1'), { left: 10, top: 200 });
    setRect(byId('f1'), { left: 10, top: 300 });
    setRect(byId('orphan'), { left: 10, top: 400 });

    const nav = createDomNavigator();
    const targets = nav.refresh();

    expect(targets.map((t) => t.regionId)).toEqual([
      'header-0',
      'header-0',
      'main-1',
      'main-1',
      'sidebar',
      'footer-2',
      '__root__',
    ]);

    // Step backward from null wraps to last item
    expect(nav.step(-1)?.element.id).toBe('orphan');
    expect(byId('orphan').getAttribute('data-flip-active')).toBe('true');

    // Step forward wraps back to first item and clears previous attribute
    expect(nav.step(1)?.element.id).toBe('h1');
    expect(byId('orphan').hasAttribute('data-flip-active')).toBe(false);
    expect(byId('h1').getAttribute('data-flip-active')).toBe('true');

    // Step region forward jumps across regions and wraps
    expect(nav.stepRegion(1)?.element.id).toBe('m1');
    expect(nav.stepRegion(1)?.element.id).toBe('s1');
    expect(nav.stepRegion(1)?.element.id).toBe('f1');
    expect(nav.stepRegion(1)?.element.id).toBe('orphan');
    expect(nav.stepRegion(1)?.element.id).toBe('h1');

    // Step region backward wraps to last region's first target
    expect(nav.stepRegion(-1)?.element.id).toBe('orphan');
    expect(nav.stepRegion(-1)?.element.id).toBe('f1');

    nav.destroy();
  });

  it('sorts targets visually with 8px row tolerance and resolves accessible labels', () => {
    document.body.innerHTML = `
      <span id="ext-label">External Label</span>
      <button id="right-first">Right</button>
      <button id="left-second" aria-label="Custom Aria">Ignored Text</button>
      <button id="labelled" aria-labelledby="ext-label">Ignored</button>
      <button id="titled" title="Title Label"></button>
      <input id="input-val" type="submit" value="Submit Form" />
      <input id="fallback-tag" type="text" />
    `;

    setRect(byId('right-first'), { left: 300, top: 20 });
    setRect(byId('left-second'), { left: 40, top: 25 }); // within 8px tolerance
    setRect(byId('labelled'), { left: 10, top: 100 });
    setRect(byId('titled'), { left: 10, top: 160 });
    setRect(byId('input-val'), { left: 10, top: 220 });
    setRect(byId('fallback-tag'), { left: 10, top: 280 });

    const nav = createDomNavigator();
    const targets = nav.refresh();

    expect(targets.map((t) => t.element.id)).toEqual([
      'left-second',
      'right-first',
      'labelled',
      'titled',
      'input-val',
      'fallback-tag',
    ]);
    expect(targets.map((t) => t.label)).toEqual([
      'Custom Aria',
      'Right',
      'External Label',
      'Title Label',
      'Submit Form',
      'input',
    ]);

    nav.destroy();
  });

  it('isolates top-layer containers (<dialog open>, [aria-modal="true"], :popover-open) and dismisses topmost layer', () => {
    document.body.innerHTML = `
      <button id="bg-btn">Background</button>
      <dialog id="closed-dialog">
        <button id="closed-dialog-btn">Closed</button>
      </dialog>
      <div id="modal-1" aria-modal="true">
        <button id="modal-1-btn">Modal 1</button>
      </div>
      <dialog id="open-dialog" open>
        <button id="dialog-btn">Dialog OK</button>
      </dialog>
    `;

    for (const id of ['bg-btn', 'closed-dialog-btn', 'modal-1-btn', 'dialog-btn']) {
      setRect(byId(id), { left: 50, top: 50 });
    }

    const nav = createDomNavigator();
    expect(nav.hasDismissibleLayer()).toBe(true);
    // Topmost is the last open top-layer container in document order (#open-dialog)
    expect(nav.refresh().map((t) => t.element.id)).toEqual(['dialog-btn']);

    // Dismiss <dialog open>
    const dialog = byId<HTMLDialogElement>('open-dialog');
    const closeSpy = vi.fn(() => dialog.removeAttribute('open'));
    dialog.close = closeSpy;

    expect(nav.dismissCurrent()).toBe(true);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(nav.hasDismissibleLayer()).toBe(true);
    // Now #modal-1 is the topmost layer
    expect(nav.refresh().map((t) => t.element.id)).toEqual(['modal-1-btn']);

    // Dismiss [aria-modal="true"] dispatches Escape keydown
    const modal1 = byId('modal-1');
    const dispatchedKeys: KeyboardEvent[] = [];
    modal1.addEventListener('keydown', (event: Event) => {
      const keyEvent = event as KeyboardEvent;
      dispatchedKeys.push(keyEvent);
      if (keyEvent.key === 'Escape') {
        modal1.removeAttribute('aria-modal');
        modal1.setAttribute('hidden', '');
      }
    });

    expect(nav.dismissCurrent()).toBe(true);
    expect(dispatchedKeys).toHaveLength(1);
    expect(dispatchedKeys[0]?.key).toBe('Escape');
    expect(dispatchedKeys[0]?.bubbles).toBe(true);
    expect(dispatchedKeys[0]?.composed).toBe(true);
    expect(dispatchedKeys[0]?.cancelable).toBe(true);

    expect(nav.hasDismissibleLayer()).toBe(false);
    expect(nav.refresh().map((t) => t.element.id)).toEqual(['bg-btn']);
    expect(nav.dismissCurrent()).toBe(false);

    // Fallback when dialog.close is unavailable
    dialog.setAttribute('open', '');
    Object.defineProperty(dialog, 'close', { configurable: true, value: undefined });
    expect(nav.dismissCurrent()).toBe(true);
    expect(dialog.hasAttribute('open')).toBe(false);

    // Popover top-layer support with safe :popover-open handling
    const popover = document.createElement('div');
    popover.id = 'pop';
    popover.innerHTML = `<button id="pop-btn">Pop Action</button>`;
    document.body.appendChild(popover);
    setRect(byId('pop-btn'), { left: 50, top: 50 });

    let popoverOpen = true;
    const origMatches = popover.matches.bind(popover);
    vi.spyOn(popover, 'matches').mockImplementation((selector: string) => {
      if (selector === ':popover-open') {
        return popoverOpen;
      }
      return origMatches(selector);
    });
    const hidePopover = vi.fn(() => {
      popoverOpen = false;
    });
    (popover as HTMLElement & { hidePopover: () => void }).hidePopover = hidePopover;

    expect(nav.hasDismissibleLayer()).toBe(true);
    expect(nav.refresh().map((t) => t.element.id)).toEqual(['pop-btn']);
    expect(nav.dismissCurrent()).toBe(true);
    expect(hidePopover).toHaveBeenCalledTimes(1);
    expect(nav.hasDismissibleLayer()).toBe(false);

    nav.destroy();
  });

  it('snaps to closest target center in 2D spatial mode via snapToTilt', () => {
    document.body.innerHTML = `
      <button id="top-left">TL</button>
      <button id="top-right">TR</button>
      <button id="bottom-left">BL</button>
      <button id="bottom-right">BR</button>
    `;

    setRect(byId('top-left'), { left: 20, top: 20, width: 80, height: 40 });
    setRect(byId('top-right'), { left: 900, top: 20, width: 80, height: 40 });
    setRect(byId('bottom-left'), { left: 20, top: 720, width: 80, height: 40 });
    setRect(byId('bottom-right'), { left: 900, top: 720, width: 80, height: 40 });

    const nav = createDomNavigator({ mode: 'spatial' });

    const tl = nav.snapToTilt(-0.8, -0.8);
    expect(tl?.element.id).toBe('top-left');
    expect(tl?.element.getAttribute('data-flip-active')).toBe('true');

    const br = nav.snapToTilt(0.8, 0.8);
    expect(br?.element.id).toBe('bottom-right');
    expect(byId('top-left').hasAttribute('data-flip-active')).toBe(false);
    expect(br?.element.getAttribute('data-flip-active')).toBe('true');

    nav.destroy();
  });

  it('calls focus({ preventScroll: true }) when focusStrategy is native-focus', () => {
    document.body.innerHTML = `<button id="focus-btn">Focus Me</button>`;
    const btn = byId('focus-btn');
    setRect(btn, { left: 10, top: 10 });
    const focusSpy = vi.spyOn(btn, 'focus');

    const nav = createDomNavigator({ focusStrategy: 'native-focus' });
    nav.step(1);

    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
    nav.destroy();
  });

  it('calls click() on activateCurrent and removes data-flip-active on destroy', () => {
    document.body.innerHTML = `<button id="act-btn">Activate</button>`;
    const btn = byId('act-btn');
    setRect(btn, { left: 10, top: 10 });
    const clickSpy = vi.spyOn(btn, 'click');

    const nav = createDomNavigator();
    expect(nav.activateCurrent()).toBeNull();

    const current = nav.step(1);
    expect(current?.element).toBe(btn);
    expect(btn.getAttribute('data-flip-active')).toBe('true');

    const activated = nav.activateCurrent();
    expect(activated?.element).toBe(btn);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    nav.destroy();
    expect(btn.hasAttribute('data-flip-active')).toBe(false);
    expect(nav.getCurrent()).toBeNull();
  });

  it('preserves active target across refresh when still valid and clears it when removed', () => {
    document.body.innerHTML = `
      <button id="first">First</button>
      <button id="second">Second</button>
    `;
    const first = byId<HTMLButtonElement>('first');
    const second = byId<HTMLButtonElement>('second');
    setRect(first, { left: 10, top: 10 });
    setRect(second, { left: 10, top: 60 });

    const nav = createDomNavigator();
    nav.step(1);
    expect(nav.getCurrent()?.element).toBe(first);

    nav.refresh();
    expect(nav.getCurrent()?.element).toBe(first);
    expect(first.getAttribute('data-flip-active')).toBe('true');

    first.disabled = true;
    nav.refresh();
    expect(nav.getCurrent()).toBeNull();
    expect(first.hasAttribute('data-flip-active')).toBe(false);

    nav.destroy();
  });

  it('scrolls window by scrollStepPx or explicit px with smooth fallback', () => {
    const scrollBySpy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});

    const nav = createDomNavigator({ scrollStepPx: 300 });
    nav.scroll('down');
    expect(scrollBySpy).toHaveBeenLastCalledWith({ top: 300, behavior: 'smooth' });

    nav.scroll('up', 120);
    expect(scrollBySpy).toHaveBeenLastCalledWith({ top: -120, behavior: 'smooth' });

    scrollBySpy.mockImplementation((arg1: unknown) => {
      if (typeof arg1 === 'object') {
        throw new TypeError('Options object not supported');
      }
    });
    nav.scroll('down', 50);
    expect(scrollBySpy).toHaveBeenLastCalledWith(0, 50);

    nav.destroy();
  });

  it('auto-syncs newly opened <dialog open> on step() and blocks window scrolling', () => {
    document.body.innerHTML = `
      <main>
        <button id="bg-btn">Background</button>
      </main>
      <dialog id="modal">
        <button id="modal-btn">Modal Action</button>
      </dialog>
    `;
    const scrollBySpy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const nav = createDomNavigator({ viewportOnly: false });
    expect(nav.step(1)?.element.id).toBe('bg-btn');

    // Open dialog dynamically without calling nav.refresh()
    const dialog = byId('modal');
    dialog.setAttribute('open', '');
    expect(nav.getActiveLayer()).toBe(dialog);
    expect(nav.step(1)?.element.id).toBe('modal-btn');

    // scroll() must not scroll the background window while modal is open
    scrollBySpy.mockClear();
    nav.scroll('down', 200);
    expect(scrollBySpy).not.toHaveBeenCalled();

    nav.destroy();
  });

  it('respects custom root option and degrades safely in SSR when document is undefined', () => {
    document.body.innerHTML = `
      <button id="outside">Outside</button>
      <div id="scoped-root">
        <button id="inside">Inside</button>
      </div>
    `;
    setRect(byId('outside'), { left: 10, top: 10 });
    setRect(byId('inside'), { left: 10, top: 60 });

    const scopedRoot = byId('scoped-root');
    const scopedNav = createDomNavigator({ root: scopedRoot });
    expect(scopedNav.getRoot()).toBe(scopedRoot);
    expect(scopedNav.refresh().map((t) => t.element.id)).toEqual(['inside']);
    scopedNav.destroy();

    vi.stubGlobal('document', undefined);
    const ssrNav = createDomNavigator();
    expect(ssrNav.getRoot()).toBeNull();
    expect(ssrNav.refresh()).toEqual([]);
    expect(ssrNav.step(1)).toBeNull();
    expect(ssrNav.stepRegion(1)).toBeNull();
    expect(ssrNav.snapToTilt(0, 0)).toBeNull();
    expect(ssrNav.hasDismissibleLayer()).toBe(false);
    expect(ssrNav.dismissCurrent()).toBe(false);
    expect(() => ssrNav.scroll('down')).not.toThrow();
    expect(() => ssrNav.destroy()).not.toThrow();
  });

  it('restores active focus onto initialTarget on first refresh only', () => {
    document.body.innerHTML = `
      <button id="first">First</button>
      <select id="mode"><option>A</option><option>B</option></select>
      <button id="third">Third</button>
    `;
    const modeEl = byId('mode');
    const nav = createDomNavigator({ initialTarget: modeEl, viewportOnly: false });

    nav.refresh();
    expect(nav.getCurrent()?.element).toBe(modeEl);
    expect(modeEl.getAttribute('data-flip-active')).toBe('true');

    // Step away and confirm subsequent refresh does not pull focus back to initialTarget
    const thirdEl = byId('third');
    nav.step(1);
    expect(nav.getCurrent()?.element).toBe(thirdEl);
    nav.refresh();
    expect(nav.getCurrent()?.element).toBe(thirdEl);

    nav.destroy();
  });

  it('restores visible focus to pre-layer target first, falls back to activeElement, and unwinds nested layers', () => {
    document.body.innerHTML = `
      <button id="opener">Open</button>
      <button id="other">Other</button>
      <dialog id="modal-1">
        <button id="m1-btn">Modal 1</button>
      </dialog>
      <dialog id="modal-2">
        <button id="m2-btn">Modal 2</button>
      </dialog>
    `;
    const opener = byId('opener');
    const other = byId('other');
    const modal1 = document.getElementById('modal-1') as HTMLDialogElement;
    const modal2 = document.getElementById('modal-2') as HTMLDialogElement;
    const m1Btn = byId('m1-btn');
    const m2Btn = byId('m2-btn');
    const nav = createDomNavigator({ viewportOnly: false });

    nav.refresh();
    nav.step(1); // opener
    expect(nav.getCurrent()?.element).toBe(opener);

    // Open modal-1 and move focus inside it
    modal1.setAttribute('open', '');
    nav.refresh();
    nav.step(1);
    expect(nav.getCurrent()?.element).toBe(m1Btn);

    // Close modal-1 while document.activeElement is on stale `other` -> still restores pre-layer `opener`
    modal1.removeAttribute('open');
    other.focus();
    nav.refresh();
    expect(nav.getCurrent()?.element).toBe(opener);
    expect(opener.getAttribute('data-flip-active')).toBe('true');

    // syncToElement during layer exit must not let synchronous focusin hijack restored pre-layer target
    modal1.setAttribute('open', '');
    nav.refresh();
    nav.step(1);
    expect(nav.getCurrent()?.element).toBe(m1Btn);
    modal1.removeAttribute('open');
    nav.syncToElement?.(other);
    expect(nav.getCurrent()?.element).toBe(opener);
    // Subsequent user focusin after close moves focus normally
    nav.syncToElement?.(other);
    expect(nav.getCurrent()?.element).toBe(other);

    // Nested dialogs restore each parent layer's pre-layer target
    nav.syncToElement?.(opener);
    modal1.setAttribute('open', '');
    nav.refresh();
    nav.step(1); // m1Btn
    modal2.setAttribute('open', '');
    nav.refresh();
    nav.step(1); // m2Btn
    expect(nav.getCurrent()?.element).toBe(m2Btn);
    modal2.removeAttribute('open');
    nav.refresh();
    expect(nav.getCurrent()?.element).toBe(m1Btn);
    modal1.removeAttribute('open');
    nav.refresh();
    expect(nav.getCurrent()?.element).toBe(opener);

    // When pre-layer target is disconnected before close, fall back to document.activeElement
    modal1.setAttribute('open', '');
    nav.refresh();
    nav.step(1);
    opener.remove();
    modal1.removeAttribute('open');
    other.focus();
    nav.refresh();
    expect(nav.getCurrent()?.element).toBe(other);
    expect(other.getAttribute('data-flip-active')).toBe('true');

    nav.destroy();
  });

  it('syncToElement moves data-flip-active without re-calling element.focus()', () => {
    document.body.innerHTML = `
      <button id="first">First</button>
      <select id="sel"><option>A</option><option>B</option></select>
    `;
    const sel = byId('sel');
    const focusSpy = vi.spyOn(sel, 'focus');
    const nav = createDomNavigator({ focusStrategy: 'native-focus', viewportOnly: false });

    nav.refresh();
    nav.syncToElement?.(sel);
    expect(nav.getCurrent()?.element).toBe(sel);
    expect(sel.getAttribute('data-flip-active')).toBe('true');
    expect(focusSpy).not.toHaveBeenCalled();

    nav.destroy();
  });

  it('follows <slot> projections in open shadow overlays and hides closed overlay light DOM', () => {
    const host = document.createElement('x-modal');
    host.innerHTML = `
      <button id="bg-slotted" slot="footer">Modal OK</button>
      <button id="body-slotted">Modal Body Action</button>
    `;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <dialog id="inner-dialog">
        <button id="inner-close">Close X</button>
        <div class="body"><slot></slot></div>
        <div class="footer"><slot name="footer"></slot></div>
      </dialog>
    `;
    const pageBtn = document.createElement('button');
    pageBtn.id = 'page-btn';
    pageBtn.textContent = 'Page';
    document.body.append(pageBtn, host);

    const dialog = byId<HTMLDialogElement>('inner-dialog', shadow);
    const nav = createDomNavigator({ viewportOnly: false });

    // Closed shadow dialog must NOT leak slotted light-DOM children into background scan
    expect(nav.refresh().map((t) => t.element.id)).toEqual(['page-btn']);

    // Open shadow dialog must expose BOTH internal close button AND slotted light-DOM actions
    dialog.setAttribute('open', '');
    expect(nav.getActiveLayer()).toBe(dialog);
    const openIds = nav.refresh().map((t) => t.element.id);
    expect(openIds).toEqual(['inner-close', 'body-slotted', 'bg-slotted']);

    nav.destroy();
  });

  it('resolves accessible labels through flattened slots, <label for>, and shadow host fallback', () => {
    // Button with nested named/default slots (matches En Reve en-button pattern)
    const btnHost = document.createElement('x-button');
    btnHost.textContent = 'Save Changes';
    const btnShadow = btnHost.attachShadow({ mode: 'open' });
    btnShadow.innerHTML = `<button id="inner-btn"><slot name="label"><slot></slot></slot></button>`;

    // Slider/input with <label for> wrapping fallback slot text (matches en-slider / en-switch)
    const sliderHost = document.createElement('x-slider');
    const sliderShadow = sliderHost.attachShadow({ mode: 'open' });
    sliderShadow.innerHTML = `
      <label for="control"><slot name="label"><slot>Flip Angle</slot></slot></label>
      <input id="control" type="range" value="10" />
    `;

    // Empty icon-only button falling back to host aria-label
    const iconHost = document.createElement('x-icon-btn');
    iconHost.setAttribute('aria-label', 'Close Drawer');
    const iconShadow = iconHost.attachShadow({ mode: 'open' });
    iconShadow.innerHTML = `<button id="icon-inner"><slot></slot></button>`;

    document.body.append(btnHost, sliderHost, iconHost);

    const nav = createDomNavigator({ viewportOnly: false });
    const targets = nav.refresh();

    expect(targets.map((t) => t.label)).toEqual(['Save Changes', 'Flip Angle', 'Close Drawer']);
    nav.destroy();
  });

  it('mirrors data-flip-active-within onto shadow hosts and cleans it up on move/refresh/destroy', () => {
    const outer = document.createElement('x-outer');
    const outerShadow = outer.attachShadow({ mode: 'open' });
    const inner = document.createElement('x-inner');
    inner.textContent = 'Nested';
    const innerShadow = inner.attachShadow({ mode: 'open' });
    const innerBtn = document.createElement('button');
    innerBtn.id = 'nested-btn';
    innerBtn.innerHTML = '<slot></slot>';
    innerShadow.appendChild(innerBtn);
    outerShadow.appendChild(inner);

    const plainBtn = document.createElement('button');
    plainBtn.id = 'plain-btn';
    plainBtn.textContent = 'Plain';

    document.body.append(outer, plainBtn);
    expect(getShadowHost(innerBtn)).toBe(inner);
    expect(getShadowHost(inner)).toBe(outer);
    expect(getShadowHost(plainBtn)).toBeNull();

    const nav = createDomNavigator({ viewportOnly: false });
    nav.refresh();

    // Move onto nested shadow button -> both inner and outer hosts get mirrored attr
    expect(nav.step(1)?.element).toBe(innerBtn);
    expect(innerBtn.getAttribute('data-flip-active')).toBe('true');
    expect(inner.getAttribute('data-flip-active-within')).toBe('true');
    expect(outer.getAttribute('data-flip-active-within')).toBe('true');

    // Move onto light-DOM button -> hosts are cleared
    expect(nav.step(1)?.element).toBe(plainBtn);
    expect(inner.hasAttribute('data-flip-active-within')).toBe(false);
    expect(outer.hasAttribute('data-flip-active-within')).toBe(false);

    // Move back and verify destroy() clears mirrored attrs too
    nav.step(-1);
    expect(inner.getAttribute('data-flip-active-within')).toBe('true');
    expect(outer.getAttribute('data-flip-active-within')).toBe('true');
    nav.destroy();
    expect(inner.hasAttribute('data-flip-active-within')).toBe(false);
    expect(outer.hasAttribute('data-flip-active-within')).toBe(false);
  });

  it('respects cancelable dialog cancel/requestClose and popover Escape before native close', () => {
    const dialog = document.createElement('dialog');
    dialog.id = 'guarded-dialog';
    dialog.setAttribute('open', '');
    dialog.innerHTML = '<button id="d-btn">OK</button>';
    document.body.appendChild(dialog);

    const closeSpy = vi.fn(() => dialog.removeAttribute('open'));
    dialog.close = closeSpy;

    // 1. When cancel event is prevented, dismissCurrent() must NOT force-close the dialog
    const nav = createDomNavigator({ viewportOnly: false });
    const cancelSpy = vi.fn((e: Event) => e.preventDefault());
    dialog.addEventListener('cancel', cancelSpy);
    Object.defineProperty(dialog, 'requestClose', { configurable: true, value: undefined });

    expect(nav.dismissCurrent()).toBe(true);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(dialog.hasAttribute('open')).toBe(true);

    // 2. When dialog.requestClose is supported, prefer it over cancel/close fallback
    const requestCloseSpy = vi.fn(() => dialog.removeAttribute('open'));
    Object.defineProperty(dialog, 'requestClose', { configurable: true, value: requestCloseSpy });
    expect(nav.dismissCurrent()).toBe(true);
    expect(requestCloseSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).not.toHaveBeenCalled();

    // 3. Open popover: when Escape keydown is prevented, skip hidePopover()
    const popover = document.createElement('div');
    popover.id = 'guarded-pop';
    popover.innerHTML = '<button id="p-btn">Pop</button>';
    document.body.appendChild(popover);

    const origMatches = popover.matches.bind(popover);
    vi.spyOn(popover, 'matches').mockImplementation((selector: string) =>
      selector === ':popover-open' ? true : origMatches(selector),
    );
    const hidePopoverSpy = vi.fn();
    (popover as HTMLElement & { hidePopover: () => void }).hidePopover = hidePopoverSpy;
    const escSpy = vi.fn((e: Event) => {
      if ((e as KeyboardEvent).key === 'Escape') e.preventDefault();
    });
    popover.addEventListener('keydown', escSpy);

    expect(nav.dismissCurrent()).toBe(true);
    expect(escSpy).toHaveBeenCalledTimes(1);
    expect(hidePopoverSpy).not.toHaveBeenCalled();

    nav.destroy();
  });

  it('preserves sticky header before hero order when refreshing while scrolled after closing a modal', () => {
    document.body.innerHTML = `
      <header style="position: sticky; top: 0">
        <button id="hdr-dark">Dark</button>
        <button id="hdr-menu">Menu</button>
      </header>
      <section id="hero">
        <button id="hero-1">Enable Motion</button>
        <button id="hero-2">Stop</button>
      </section>
      <nav id="nav">
        <button id="nav-home">Home</button>
        <button id="open-modal">Open Modal</button>
      </nav>
      <dialog id="dlg">
        <button id="dlg-close">Close</button>
      </dialog>
    `;

    // Unscrolled layout (scrollY = 0)
    const setScrollRects = (heroTop: number, navTop: number) => {
      setRect(byId('hdr-dark'), { left: 10, top: 8 });
      setRect(byId('hdr-menu'), { left: 140, top: 8 });
      setRect(byId('hero-1'), { left: 10, top: heroTop });
      setRect(byId('hero-2'), { left: 140, top: heroTop });
      setRect(byId('nav-home'), { left: 10, top: navTop });
      setRect(byId('open-modal'), { left: 140, top: navTop });
      setRect(byId('dlg-close'), { left: 100, top: 100 });
    };

    setScrollRects(200, 700);
    const nav = createDomNavigator({ viewportOnly: false });
    expect(nav.refresh().map((t) => t.element.id)).toEqual([
      'hdr-dark',
      'hdr-menu',
      'hero-1',
      'hero-2',
      'nav-home',
      'open-modal',
    ]);

    // Step forward to open-modal
    for (let i = 0; i < 6; i++) {
      nav.step(1);
    }
    expect(nav.getCurrent()?.element.id).toBe('open-modal');

    // Simulate scrolled state where hero is above the sticky header
    setScrollRects(-250, 200);

    // Open modal -> enters top layer
    const dlg = byId<HTMLDialogElement>('dlg');
    dlg.setAttribute('open', '');
    expect(nav.refresh().map((t) => t.element.id)).toEqual(['dlg-close']);

    // Close modal while scrolled -> exits top layer and restores open-modal
    dlg.removeAttribute('open');
    expect(nav.refresh().map((t) => t.element.id)).toEqual([
      'hdr-dark',
      'hdr-menu',
      'hero-1',
      'hero-2',
      'nav-home',
      'open-modal',
    ]);
    expect(nav.getCurrent()?.element.id).toBe('open-modal');

    // Reverse flip order must walk hero before header
    const reverseOrder: string[] = [];
    for (let i = 0; i < 5; i++) {
      const next = nav.step(-1);
      if (next) {
        reverseOrder.push(next.element.id);
      }
    }
    expect(reverseOrder).toEqual(['nav-home', 'hero-2', 'hero-1', 'hdr-menu', 'hdr-dark']);

    nav.destroy();
  });

  it('keeps mid-page sticky toolbars and fixed bars in DOM segment order while preserving intra-segment visual sorting', () => {
    document.body.innerHTML = `
      <section><button id="s1">S1</button></section>
      <div style="position: sticky; top: 0">
        <button id="bar-right">Right</button>
        <button id="bar-left">Left</button>
      </div>
      <section><button id="s2">S2</button></section>
      <div style="position: fixed; bottom: 0">
        <button id="fab">FAB</button>
      </div>
      <section><button id="s3">S3</button></section>
    `;

    setRect(byId('s1'), { left: 10, top: -400 });
    setRect(byId('bar-right'), { left: 120, top: 0 });
    setRect(byId('bar-left'), { left: 20, top: 0 });
    setRect(byId('s2'), { left: 10, top: 200 });
    setRect(byId('fab'), { left: 300, top: 740 });
    setRect(byId('s3'), { left: 10, top: 1200 });

    const nav = createDomNavigator({ viewportOnly: false });
    expect(nav.refresh().map((t) => t.element.id)).toEqual([
      's1',
      'bar-left',
      'bar-right',
      's2',
      'fab',
      's3',
    ]);

    nav.destroy();
  });
});
