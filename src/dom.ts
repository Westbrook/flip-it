import type { DomNavigator, FlipTarget, NavigatorOptions } from './types.js';

export const DEFAULT_TARGET_SELECTOR =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="switch"], [role="slider"], [tabindex]:not([tabindex="-1"]), [data-flip-target]';

export const DEFAULT_REGION_SELECTOR =
  'header, nav, main, aside, footer, [role="region"], [data-flip-region]';

const ACTIVE_ATTR = 'data-flip-active';
const ROW_TOLERANCE_PX = 8;
const DEFAULT_SCROLL_STEP_PX = 240;

const HAPTIC_PATTERNS: Record<'step' | 'activate' | 'error', number | number[]> = {
  step: 12,
  activate: [18, 25, 22],
  error: [40, 40, 40],
};

export function triggerHaptic(pattern: 'step' | 'activate' | 'error'): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return;
  }
  try {
    navigator.vibrate(HAPTIC_PATTERNS[pattern]);
  } catch {
    // Ignore errors when vibration is blocked outside sticky user activation
  }
}

interface TargetEntry {
  readonly target: FlipTarget;
  readonly domIndex: number;
}

function getOwnerDocument(root: HTMLElement | null): Document | null {
  if (root?.ownerDocument) {
    return root.ownerDocument;
  }
  return typeof document !== 'undefined' ? document : null;
}

function getWindow(doc: Document | null): Window | null {
  if (doc?.defaultView) {
    return doc.defaultView;
  }
  return typeof window !== 'undefined' ? window : null;
}

function isHTMLElement(el: Element, win: Window | null): el is HTMLElement {
  const winCtor = (win as (Window & { HTMLElement?: typeof HTMLElement }) | null)?.HTMLElement;
  if (winCtor && el instanceof winCtor) {
    return true;
  }
  return typeof HTMLElement !== 'undefined' && el instanceof HTMLElement;
}

function safeMatches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

function isPopoverOpen(el: Element): boolean {
  return safeMatches(el, ':popover-open');
}

function isDialogOpen(el: Element): boolean {
  return el.tagName === 'DIALOG' && el.hasAttribute('open');
}

function isAriaModal(el: Element): boolean {
  return el.getAttribute('aria-modal') === 'true';
}

function getComputedStyleSafe(el: Element, win: Window | null): CSSStyleDeclaration | null {
  if (!win || typeof win.getComputedStyle !== 'function') {
    return null;
  }
  try {
    return win.getComputedStyle(el);
  } catch {
    return null;
  }
}

function isSubtreeSkipped(el: Element, win: Window | null): boolean {
  if (el.hasAttribute('data-flip-ignore')) {
    return true;
  }
  if (el.hasAttribute('inert')) {
    return true;
  }
  if (el.hasAttribute('hidden') || (isHTMLElement(el, win) && el.hidden)) {
    return true;
  }
  if (el.getAttribute('aria-hidden') === 'true') {
    return true;
  }
  if (el.tagName === 'DIALOG' && !el.hasAttribute('open')) {
    return true;
  }
  if (el.hasAttribute('popover') && !isPopoverOpen(el)) {
    return true;
  }
  const style = getComputedStyleSafe(el, win);
  if (style && style.display === 'none') {
    return true;
  }
  return false;
}

function isElementVisible(el: Element, win: Window | null): boolean {
  if (isSubtreeSkipped(el, win)) {
    return false;
  }
  const style = getComputedStyleSafe(el, win);
  if (style && style.visibility === 'hidden') {
    return false;
  }
  return true;
}

function isElementDisabled(el: HTMLElement): boolean {
  if ('disabled' in el && (el as HTMLElement & { disabled?: unknown }).disabled) {
    return true;
  }
  if (el.getAttribute('aria-disabled') === 'true') {
    return true;
  }
  return false;
}

function isInViewport(rect: DOMRectReadOnly, win: Window | null): boolean {
  if (!win || typeof win.innerWidth !== 'number' || typeof win.innerHeight !== 'number') {
    return true;
  }
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < win.innerHeight &&
    rect.left < win.innerWidth
  );
}

function walkTree(
  container: Element,
  win: Window | null,
  visitor: (el: Element) => void,
  includeSelf = false,
): void {
  if (isSubtreeSkipped(container, win)) {
    return;
  }

  if (includeSelf) {
    visitor(container);
  }

  const walkChildren = (children: HTMLCollection): void => {
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!child || isSubtreeSkipped(child, win)) {
        continue;
      }
      visitor(child);
      if (child.shadowRoot) {
        walkChildren(child.shadowRoot.children);
      }
      walkChildren(child.children);
    }
  };

  if (container.shadowRoot) {
    walkChildren(container.shadowRoot.children);
  }
  walkChildren(container.children);
}

function findTopmostLayer(root: HTMLElement, win: Window | null): HTMLElement | null {
  let topmost: HTMLElement | null = null;

  walkTree(
    root,
    win,
    (el) => {
      if (!isHTMLElement(el, win) || !isElementVisible(el, win)) {
        return;
      }
      if (isDialogOpen(el) || isAriaModal(el) || isPopoverOpen(el)) {
        topmost = el;
      }
    },
    true,
  );

  return topmost;
}

function getParentCrossingShadow(el: Element, doc: Document | null): Element | null {
  if (el.parentElement) {
    return el.parentElement;
  }
  const rootNode = el.getRootNode();
  if (rootNode && rootNode !== doc && 'host' in rootNode) {
    const host = (rootNode as ShadowRoot).host;
    if (host && host.nodeType === 1) {
      return host;
    }
  }
  return null;
}

function resolveRegionId(
  el: HTMLElement,
  regionSelector: string,
  doc: Document | null,
  memo: Map<Element, string>,
  nextIndex: () => number,
): string {
  let current: Element | null = getParentCrossingShadow(el, doc);
  while (current) {
    if (safeMatches(current, regionSelector)) {
      const cached = memo.get(current);
      if (cached !== undefined) {
        return cached;
      }
      const explicitId = current.id.trim();
      const dataRegion = current.getAttribute('data-flip-region')?.trim();
      const ariaLabel = current.getAttribute('aria-label')?.trim();
      const resolved =
        explicitId || dataRegion || ariaLabel || `${current.tagName.toLowerCase()}-${nextIndex()}`;
      memo.set(current, resolved);
      return resolved;
    }
    current = getParentCrossingShadow(current, doc);
  }
  return '__root__';
}

function resolveLabel(el: HTMLElement, doc: Document | null): string {
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel) {
    return ariaLabel;
  }

  const labelledBy = el.getAttribute('aria-labelledby')?.trim();
  if (labelledBy) {
    const rootNode = el.getRootNode() as Document | ShadowRoot;
    const parts: string[] = [];
    for (const id of labelledBy.split(/\s+/)) {
      if (!id) {
        continue;
      }
      const labelEl =
        (typeof rootNode.getElementById === 'function' ? rootNode.getElementById(id) : null) ??
        doc?.getElementById(id) ??
        null;
      const labelText = labelEl?.textContent?.trim();
      if (labelText) {
        parts.push(labelText);
      }
    }
    const joined = parts.join(' ').trim();
    if (joined) {
      return joined;
    }
  }

  const textContent = el.textContent?.trim().replace(/\s+/g, ' ');
  if (textContent) {
    return textContent;
  }

  const title = el.getAttribute('title')?.trim();
  if (title) {
    return title;
  }

  if ('value' in el) {
    const rawValue = (el as HTMLInputElement).value;
    if (typeof rawValue === 'string') {
      const trimmedValue = rawValue.trim();
      if (trimmedValue) {
        return trimmedValue;
      }
    }
  }

  return el.tagName.toLowerCase();
}

function sortTargetsVisually(entries: readonly TargetEntry[]): readonly FlipTarget[] {
  if (entries.length <= 1) {
    return entries.map((entry) => entry.target);
  }

  const first = entries[0];
  let allSamePosition = true;
  if (first) {
    for (let i = 1; i < entries.length; i++) {
      const entry = entries[i];
      if (
        entry &&
        (entry.target.rect.top !== first.target.rect.top ||
          entry.target.rect.left !== first.target.rect.left)
      ) {
        allSamePosition = false;
        break;
      }
    }
  }

  if (allSamePosition) {
    return entries.map((entry) => entry.target);
  }

  const byTop = [...entries].sort((a, b) => {
    const topDiff = a.target.rect.top - b.target.rect.top;
    if (topDiff !== 0) {
      return topDiff;
    }
    const leftDiff = a.target.rect.left - b.target.rect.left;
    if (leftDiff !== 0) {
      return leftDiff;
    }
    return a.domIndex - b.domIndex;
  });

  const rows: TargetEntry[][] = [];
  let currentRow: TargetEntry[] = [];
  let rowAnchorTop = 0;

  for (const entry of byTop) {
    if (currentRow.length === 0) {
      currentRow = [entry];
      rowAnchorTop = entry.target.rect.top;
    } else if (entry.target.rect.top - rowAnchorTop <= ROW_TOLERANCE_PX) {
      currentRow.push(entry);
    } else {
      rows.push(currentRow);
      currentRow = [entry];
      rowAnchorTop = entry.target.rect.top;
    }
  }
  if (currentRow.length > 0) {
    rows.push(currentRow);
  }

  const sorted: FlipTarget[] = [];
  for (const row of rows) {
    row.sort((a, b) => {
      const leftDiff = a.target.rect.left - b.target.rect.left;
      if (leftDiff !== 0) {
        return leftDiff;
      }
      return a.domIndex - b.domIndex;
    });
    for (const entry of row) {
      sorted.push(entry.target);
    }
  }

  return sorted;
}

export function createDomNavigator(options?: NavigatorOptions): DomNavigator {
  const targetSelector = options?.targetSelector ?? DEFAULT_TARGET_SELECTOR;
  const regionSelector = options?.regionSelector ?? DEFAULT_REGION_SELECTOR;
  const viewportOnly = options?.viewportOnly ?? true;
  const focusStrategy = options?.focusStrategy ?? 'attribute';
  const scrollStepPx = options?.scrollStepPx ?? DEFAULT_SCROLL_STEP_PX;

  let targets: readonly FlipTarget[] = [];
  let currentTarget: FlipTarget | null = null;
  let activeLayer: HTMLElement | null = null;
  let lastPreLayerTarget: HTMLElement | null = null;
  let pendingInitialTarget: HTMLElement | null = options?.initialTarget ?? null;

  const getDeepActiveElement = (doc: Document | null): Element | null => {
    let active: Element | null = doc?.activeElement ?? null;
    while (active?.shadowRoot?.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active;
  };

  const getRoot = (): HTMLElement | null => {
    if (options?.root) {
      return options.root;
    }
    if (typeof document !== 'undefined') {
      return document.body ?? null;
    }
    return null;
  };

  const getActiveLayer = (): HTMLElement | null => {
    const root = getRoot();
    if (!root) {
      return null;
    }
    const doc = getOwnerDocument(root);
    const win = getWindow(doc);
    return findTopmostLayer(root, win);
  };

  const setActiveTarget = (next: FlipTarget | null, syncNativeFocus = true): FlipTarget | null => {
    const prev = currentTarget;
    if (prev && prev.element !== next?.element) {
      prev.element.removeAttribute(ACTIVE_ATTR);
    }

    currentTarget = next;

    if (next) {
      next.element.setAttribute(ACTIVE_ATTR, 'true');
      if (
        syncNativeFocus &&
        focusStrategy === 'native-focus' &&
        typeof next.element.focus === 'function'
      ) {
        try {
          next.element.focus({ preventScroll: true });
        } catch {
          // Ignore focus errors on detached or non-focusable elements
        }
      }
    }

    return next;
  };

  const refresh = (): readonly FlipTarget[] => {
    const root = getRoot();
    if (!root) {
      activeLayer = null;
      lastPreLayerTarget = null;
      setActiveTarget(null);
      targets = [];
      return targets;
    }

    const doc = getOwnerDocument(root);
    const win = getWindow(doc);
    if (isSubtreeSkipped(root, win)) {
      activeLayer = null;
      lastPreLayerTarget = null;
      setActiveTarget(null);
      targets = [];
      return targets;
    }

    const prevLayer = activeLayer;
    const topLayer = findTopmostLayer(root, win);
    if (prevLayer === null && topLayer !== null && currentTarget !== null) {
      lastPreLayerTarget = currentTarget.element;
    }
    activeLayer = topLayer;
    const scanContainer = topLayer ?? root;

    const regionMemo = new Map<Element, string>();
    let regionCounter = 0;
    const nextRegionIndex = (): number => regionCounter++;

    const collected: TargetEntry[] = [];
    let domIndex = 0;

    walkTree(scanContainer, win, (el) => {
      if (!isHTMLElement(el, win)) {
        return;
      }
      if (!safeMatches(el, targetSelector)) {
        return;
      }
      if (isElementDisabled(el) || !isElementVisible(el, win)) {
        return;
      }
      const rect = el.getBoundingClientRect();
      if (viewportOnly && !isInViewport(rect, win)) {
        return;
      }

      const target: FlipTarget = {
        element: el,
        regionId: resolveRegionId(el, regionSelector, doc, regionMemo, nextRegionIndex),
        rect,
        label: resolveLabel(el, doc),
      };
      collected.push({ target, domIndex: domIndex++ });
    });

    targets = sortTargetsVisually(collected);

    const exitedLayer = prevLayer !== null && topLayer === null;
    if (currentTarget) {
      const preserved = targets.find((item) => item.element === currentTarget?.element) ?? null;
      if (preserved) {
        currentTarget = preserved;
        preserved.element.setAttribute(ACTIVE_ATTR, 'true');
      } else {
        const deepActive = getDeepActiveElement(doc);
        const activeMatch = deepActive
          ? (targets.find((item) => item.element === deepActive) ?? null)
          : null;
        const preLayerMatch =
          !activeMatch && exitedLayer && lastPreLayerTarget
            ? (targets.find((item) => item.element === lastPreLayerTarget) ?? null)
            : null;
        const fallback = activeMatch ?? preLayerMatch;
        if (fallback) {
          setActiveTarget(fallback, false);
        } else {
          currentTarget.element.removeAttribute(ACTIVE_ATTR);
          currentTarget = null;
        }
      }
    } else if (pendingInitialTarget) {
      const match = targets.find((item) => item.element === pendingInitialTarget) ?? null;
      pendingInitialTarget = null;
      if (match) {
        setActiveTarget(match, false);
      }
    } else if (exitedLayer) {
      const deepActive = getDeepActiveElement(doc);
      const activeMatch = deepActive
        ? (targets.find((item) => item.element === deepActive) ?? null)
        : null;
      const preLayerMatch =
        !activeMatch && lastPreLayerTarget
          ? (targets.find((item) => item.element === lastPreLayerTarget) ?? null)
          : null;
      const fallback = activeMatch ?? preLayerMatch;
      if (fallback) {
        setActiveTarget(fallback, false);
      }
    }

    if (exitedLayer) {
      lastPreLayerTarget = null;
    }

    return targets;
  };

  const syncToElement = (el: HTMLElement): FlipTarget | null => {
    ensureLayerSync();
    let match = targets.find((item) => item.element === el) ?? null;
    if (!match) {
      refresh();
      match = targets.find((item) => item.element === el) ?? null;
    }
    if (!match) {
      return currentTarget;
    }
    if (match.element === currentTarget?.element) {
      return currentTarget;
    }
    return setActiveTarget(match, false);
  };

  const ensureLayerSync = (): void => {
    const root = getRoot();
    if (!root) {
      return;
    }
    const doc = getOwnerDocument(root);
    const win = getWindow(doc);
    const currentLayer = findTopmostLayer(root, win);
    if (currentLayer !== activeLayer || targets.length === 0) {
      refresh();
    }
  };

  const step = (delta: 1 | -1): FlipTarget | null => {
    ensureLayerSync();
    if (targets.length === 0) {
      return setActiveTarget(null);
    }

    const currentIndex = currentTarget
      ? targets.findIndex((item) => item.element === currentTarget?.element)
      : -1;

    let nextIndex: number;
    if (currentIndex === -1) {
      nextIndex = delta === 1 ? 0 : targets.length - 1;
    } else {
      nextIndex = (currentIndex + delta + targets.length) % targets.length;
    }

    return setActiveTarget(targets[nextIndex] ?? null);
  };

  const stepRegion = (delta: 1 | -1): FlipTarget | null => {
    ensureLayerSync();
    if (targets.length === 0) {
      return setActiveTarget(null);
    }

    const regionIds: string[] = [];
    const firstTargetIndexByRegion = new Map<string, number>();

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (!target) {
        continue;
      }
      if (!firstTargetIndexByRegion.has(target.regionId)) {
        firstTargetIndexByRegion.set(target.regionId, i);
        regionIds.push(target.regionId);
      }
    }

    if (regionIds.length === 0) {
      return setActiveTarget(null);
    }

    let nextRegionIndex: number;
    if (!currentTarget) {
      nextRegionIndex = delta === 1 ? 0 : regionIds.length - 1;
    } else {
      const currentRegionIndex = regionIds.indexOf(currentTarget.regionId);
      if (currentRegionIndex === -1) {
        nextRegionIndex = delta === 1 ? 0 : regionIds.length - 1;
      } else {
        nextRegionIndex = (currentRegionIndex + delta + regionIds.length) % regionIds.length;
      }
    }

    const nextRegionId = regionIds[nextRegionIndex];
    if (nextRegionId === undefined) {
      return setActiveTarget(null);
    }
    const targetIndex = firstTargetIndexByRegion.get(nextRegionId);
    if (targetIndex === undefined) {
      return setActiveTarget(null);
    }
    return setActiveTarget(targets[targetIndex] ?? null);
  };

  const snapToTilt = (tiltX: number, tiltY: number): FlipTarget | null => {
    ensureLayerSync();
    if (targets.length === 0) {
      return setActiveTarget(null);
    }

    const root = getRoot();
    const doc = getOwnerDocument(root);
    const win = getWindow(doc);
    const viewportW = typeof win?.innerWidth === 'number' ? win.innerWidth : 0;
    const viewportH = typeof win?.innerHeight === 'number' ? win.innerHeight : 0;

    const clampedX = Number.isFinite(tiltX) ? Math.max(-1, Math.min(1, tiltX)) : 0;
    const clampedY = Number.isFinite(tiltY) ? Math.max(-1, Math.min(1, tiltY)) : 0;

    const cursorX = ((clampedX + 1) / 2) * viewportW;
    const cursorY = ((clampedY + 1) / 2) * viewportH;

    let bestTarget: FlipTarget | null = null;
    let bestDistSq = Number.POSITIVE_INFINITY;

    for (const target of targets) {
      const centerX = target.rect.left + target.rect.width / 2;
      const centerY = target.rect.top + target.rect.height / 2;
      const dx = centerX - cursorX;
      const dy = centerY - cursorY;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestTarget = target;
      }
    }

    return setActiveTarget(bestTarget);
  };

  const activateCurrent = (): FlipTarget | null => {
    ensureLayerSync();
    if (!currentTarget) {
      return null;
    }
    currentTarget.element.click();
    return currentTarget;
  };

  const hasDismissibleLayer = (): boolean => getActiveLayer() !== null;

  const dismissCurrent = (): boolean => {
    const layer = getActiveLayer();
    if (!layer) {
      return false;
    }
    const root = getRoot();
    const doc = getOwnerDocument(root);
    const win = getWindow(doc);

    if (isDialogOpen(layer)) {
      const dialog = layer as HTMLDialogElement;
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
      refresh();
      return true;
    }

    const popoverEl = layer as HTMLElement & { hidePopover?: () => void };
    if (isPopoverOpen(layer) && typeof popoverEl.hidePopover === 'function') {
      popoverEl.hidePopover();
      refresh();
      return true;
    }

    if (isAriaModal(layer)) {
      const KeyboardEventCtor =
        (win as (Window & { KeyboardEvent?: typeof KeyboardEvent }) | null)?.KeyboardEvent ??
        KeyboardEvent;
      layer.dispatchEvent(
        new KeyboardEventCtor('keydown', {
          key: 'Escape',
          bubbles: true,
          composed: true,
          cancelable: true,
        }),
      );
      refresh();
      return true;
    }

    return false;
  };

  const scroll = (direction: 'up' | 'down', px?: number): void => {
    const amount = px ?? scrollStepPx;
    const delta = (direction === 'down' ? 1 : -1) * amount;
    const layer = getActiveLayer();
    if (layer !== null) {
      if (layer.scrollHeight > layer.clientHeight && typeof layer.scrollBy === 'function') {
        try {
          layer.scrollBy({ top: delta, behavior: 'smooth' });
        } catch {
          layer.scrollBy(0, delta);
        }
      }
      return;
    }

    const root = getRoot();
    const doc = getOwnerDocument(root);
    const win = getWindow(doc);
    if (!win || typeof win.scrollBy !== 'function') {
      return;
    }

    try {
      win.scrollBy({ top: delta, behavior: 'smooth' });
    } catch {
      win.scrollBy(0, delta);
    }
  };

  const getCurrent = (): FlipTarget | null => currentTarget;

  const destroy = (): void => {
    if (currentTarget) {
      currentTarget.element.removeAttribute(ACTIVE_ATTR);
      currentTarget = null;
    }
    activeLayer = null;
    lastPreLayerTarget = null;
    targets = [];
  };

  return {
    refresh,
    step,
    stepRegion,
    snapToTilt,
    activateCurrent,
    dismissCurrent,
    hasDismissibleLayer,
    getActiveLayer,
    scroll,
    getCurrent,
    getRoot,
    syncToElement,
    destroy,
  };
}
