import type { DomNavigator, FlipTarget, NavigatorOptions } from './types.js';

export const DEFAULT_TARGET_SELECTOR =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="switch"], [role="slider"], [tabindex]:not([tabindex="-1"]), [data-flip-target]';

export const DEFAULT_REGION_SELECTOR =
  'header, nav, main, aside, footer, [role="region"], [data-flip-region]';

const ACTIVE_ATTR = 'data-flip-active';
const ACTIVE_WITHIN_ATTR = 'data-flip-active-within';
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
  readonly pinnedRoot: Element | null;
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

function isPinnedPosition(style: CSSStyleDeclaration | null): boolean {
  if (!style) {
    return false;
  }
  const pos = style.position;
  return pos === 'sticky' || pos === 'fixed' || pos === '-webkit-sticky';
}

function isSubtreeSkippedWithoutStyle(el: Element, win: Window | null): boolean {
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
  return false;
}

function isSubtreeSkipped(
  el: Element,
  win: Window | null,
  computedStyle?: CSSStyleDeclaration | null,
): boolean {
  if (isSubtreeSkippedWithoutStyle(el, win)) {
    return true;
  }
  const style = computedStyle === undefined ? getComputedStyleSafe(el, win) : computedStyle;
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
  visitor: (el: Element, pinnedRoot: Element | null) => void,
  includeSelf = false,
): void {
  if (isSubtreeSkipped(container, win)) {
    return;
  }

  if (includeSelf) {
    visitor(container, null);
  }

  const visited = new Set<Element>();
  const walkNode = (el: Element, inheritedPinnedRoot: Element | null): void => {
    if (visited.has(el) || isSubtreeSkippedWithoutStyle(el, win)) {
      return;
    }
    const style = getComputedStyleSafe(el, win);
    if (style && style.display === 'none') {
      return;
    }
    visited.add(el);
    const nextPinnedRoot = isPinnedPosition(style) ? el : inheritedPinnedRoot;
    visitor(el, nextPinnedRoot);

    if (el.tagName === 'SLOT') {
      const slot = el as HTMLSlotElement;
      const assigned =
        typeof slot.assignedElements === 'function' ? slot.assignedElements({ flatten: true }) : [];
      const slotChildren = assigned.length > 0 ? assigned : el.children;
      for (let i = 0; i < slotChildren.length; i++) {
        const child = slotChildren[i];
        if (child) {
          walkNode(child, nextPinnedRoot);
        }
      }
      return;
    }

    const children = el.shadowRoot ? el.shadowRoot.children : el.children;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child) {
        walkNode(child, nextPinnedRoot);
      }
    }
  };

  const startChildren = container.shadowRoot ? container.shadowRoot.children : container.children;
  for (let i = 0; i < startChildren.length; i++) {
    const child = startChildren[i];
    if (child) {
      walkNode(child, null);
    }
  }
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

export function getShadowHost(node: Node): HTMLElement | null {
  const rootNode = node.getRootNode();
  if (rootNode && rootNode !== node.ownerDocument && 'host' in rootNode) {
    const host = (rootNode as ShadowRoot).host;
    if (host && host.nodeType === 1) {
      return host as HTMLElement;
    }
  }
  return null;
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

function getFlattenedText(node: Node, visited = new Set<Node>()): string {
  if (visited.has(node)) {
    return '';
  }
  visited.add(node);
  if (node.nodeType === 3) {
    return node.textContent ?? '';
  }
  if (node.nodeType !== 1) {
    return '';
  }
  const el = node as Element;
  if (el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('hidden')) {
    return '';
  }
  if (el.tagName === 'SLOT') {
    const slot = el as HTMLSlotElement;
    const assigned =
      typeof slot.assignedNodes === 'function' ? slot.assignedNodes({ flatten: true }) : [];
    const nodes = assigned.length > 0 ? assigned : Array.from(el.childNodes);
    return nodes.map((child) => getFlattenedText(child, visited)).join('');
  }
  return Array.from(el.childNodes)
    .map((child) => getFlattenedText(child, visited))
    .join('');
}

function normalizeLabel(value: string | null | undefined): string {
  return value ? value.replace(/\s+/g, ' ').trim() : '';
}

function resolveAriaLabelledBy(el: Element, doc: Document | null): string {
  const labelledBy = el.getAttribute('aria-labelledby')?.trim();
  if (!labelledBy) {
    return '';
  }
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
    const labelText = labelEl ? normalizeLabel(getFlattenedText(labelEl)) : '';
    if (labelText) {
      parts.push(labelText);
    }
  }
  return normalizeLabel(parts.join(' '));
}

function resolveAssociatedLabels(el: HTMLElement, doc: Document | null): string {
  const nativeLabels = (el as HTMLInputElement).labels;
  if (nativeLabels && nativeLabels.length > 0) {
    const text = normalizeLabel(
      Array.from(nativeLabels)
        .map((labelEl) => getFlattenedText(labelEl))
        .join(' '),
    );
    if (text) {
      return text;
    }
  }
  if (!el.id) {
    return '';
  }
  const rootNode = el.getRootNode() as ParentNode;
  const escapedId =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(el.id)
      : el.id.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const queryLabels = (scope: ParentNode | null): string => {
    if (!scope || typeof scope.querySelectorAll !== 'function') {
      return '';
    }
    try {
      const nodes = scope.querySelectorAll(`label[for="${escapedId}"]`);
      if (nodes.length === 0) {
        return '';
      }
      return normalizeLabel(
        Array.from(nodes)
          .map((labelEl) => getFlattenedText(labelEl))
          .join(' '),
      );
    } catch {
      return '';
    }
  };
  return queryLabels(rootNode) || (rootNode !== doc ? queryLabels(doc) : '');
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

function resolveOwnLabel(el: HTMLElement, doc: Document | null): string {
  const ariaLabel = normalizeLabel(el.getAttribute('aria-label'));
  if (ariaLabel) {
    return ariaLabel;
  }

  const labelledBy = resolveAriaLabelledBy(el, doc);
  if (labelledBy) {
    return labelledBy;
  }

  const associated = resolveAssociatedLabels(el, doc);
  if (associated) {
    return associated;
  }

  const textContent = normalizeLabel(getFlattenedText(el));
  if (textContent) {
    return textContent;
  }

  const title = normalizeLabel(el.getAttribute('title'));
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

  return '';
}

function resolveLabel(el: HTMLElement, doc: Document | null): string {
  const own = resolveOwnLabel(el, doc);
  if (own) {
    return own;
  }

  let host = getShadowHost(el);
  while (host) {
    const hostAriaLabel = normalizeLabel(host.getAttribute('aria-label'));
    if (hostAriaLabel) {
      return hostAriaLabel;
    }
    const hostLabelledBy = resolveAriaLabelledBy(host, doc);
    if (hostLabelledBy) {
      return hostLabelledBy;
    }
    const hostText = normalizeLabel(getFlattenedText(host));
    if (hostText) {
      return hostText;
    }
    host = getShadowHost(host);
  }

  return el.tagName.toLowerCase();
}

function sortTargetSegment(entries: readonly TargetEntry[]): readonly FlipTarget[] {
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

function sortTargetsVisually(entries: readonly TargetEntry[]): readonly FlipTarget[] {
  if (entries.length <= 1) {
    return entries.map((entry) => entry.target);
  }

  let hasMultipleSegments = false;
  const firstPinned = entries[0]?.pinnedRoot ?? null;
  for (let i = 1; i < entries.length; i++) {
    if (entries[i]?.pinnedRoot !== firstPinned) {
      hasMultipleSegments = true;
      break;
    }
  }
  if (!hasMultipleSegments) {
    return sortTargetSegment(entries);
  }

  const sorted: FlipTarget[] = [];
  let segmentStart = 0;
  for (let i = 1; i <= entries.length; i++) {
    if (i === entries.length || entries[i]?.pinnedRoot !== entries[segmentStart]?.pinnedRoot) {
      const segment = entries.slice(segmentStart, i);
      for (const target of sortTargetSegment(segment)) {
        sorted.push(target);
      }
      segmentStart = i;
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
  let activeHosts: HTMLElement[] = [];
  let activeLayer: HTMLElement | null = null;
  let layerStack: Array<{ readonly layer: HTMLElement; readonly preTarget: HTMLElement | null }> =
    [];
  let pendingInitialTarget: HTMLElement | null = options?.initialTarget ?? null;

  const clearActiveHosts = (): void => {
    for (const host of activeHosts) {
      host.removeAttribute(ACTIVE_WITHIN_ATTR);
    }
    activeHosts = [];
  };

  const applyActiveHosts = (el: HTMLElement): void => {
    const hosts: HTMLElement[] = [];
    let host = getShadowHost(el);
    while (host) {
      host.setAttribute(ACTIVE_WITHIN_ATTR, 'true');
      hosts.push(host);
      host = getShadowHost(host);
    }
    activeHosts = hosts;
  };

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
      clearActiveHosts();
    }

    currentTarget = next;

    if (next) {
      next.element.setAttribute(ACTIVE_ATTR, 'true');
      if (prev?.element !== next.element) {
        applyActiveHosts(next.element);
      }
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
      layerStack = [];
      setActiveTarget(null);
      targets = [];
      return targets;
    }

    const doc = getOwnerDocument(root);
    const win = getWindow(doc);
    if (isSubtreeSkipped(root, win)) {
      activeLayer = null;
      layerStack = [];
      setActiveTarget(null);
      targets = [];
      return targets;
    }

    const prevLayer = activeLayer;
    const topLayer = findTopmostLayer(root, win);
    let exitedLayer = false;
    let restoredPreLayerTarget: HTMLElement | null = null;
    if (topLayer !== prevLayer) {
      if (topLayer === null) {
        exitedLayer = prevLayer !== null;
        restoredPreLayerTarget = layerStack[0]?.preTarget ?? null;
        layerStack = [];
      } else {
        const existingIdx = layerStack.findIndex((entry) => entry.layer === topLayer);
        if (existingIdx !== -1) {
          exitedLayer = true;
          restoredPreLayerTarget = layerStack[existingIdx + 1]?.preTarget ?? null;
          layerStack = layerStack.slice(0, existingIdx + 1);
        } else {
          layerStack.push({ layer: topLayer, preTarget: currentTarget?.element ?? null });
        }
      }
    }
    activeLayer = topLayer;
    const scanContainer = topLayer ?? root;

    const regionMemo = new Map<Element, string>();
    let regionCounter = 0;
    const nextRegionIndex = (): number => regionCounter++;

    const collected: TargetEntry[] = [];
    let domIndex = 0;

    walkTree(scanContainer, win, (el, pinnedRoot) => {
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
      collected.push({ target, domIndex: domIndex++, pinnedRoot });
    });

    targets = sortTargetsVisually(collected);

    if (currentTarget) {
      const preserved = targets.find((item) => item.element === currentTarget?.element) ?? null;
      if (preserved) {
        currentTarget = preserved;
        preserved.element.setAttribute(ACTIVE_ATTR, 'true');
      } else {
        const preLayerMatch =
          exitedLayer && restoredPreLayerTarget
            ? (targets.find((item) => item.element === restoredPreLayerTarget) ?? null)
            : null;
        const deepActive = getDeepActiveElement(doc);
        const activeMatch =
          !preLayerMatch && deepActive
            ? (targets.find((item) => item.element === deepActive) ?? null)
            : null;
        const fallback = preLayerMatch ?? activeMatch;
        if (fallback) {
          setActiveTarget(fallback, preLayerMatch !== null && focusStrategy === 'native-focus');
        } else {
          currentTarget.element.removeAttribute(ACTIVE_ATTR);
          clearActiveHosts();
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
      const preLayerMatch = restoredPreLayerTarget
        ? (targets.find((item) => item.element === restoredPreLayerTarget) ?? null)
        : null;
      const deepActive = getDeepActiveElement(doc);
      const activeMatch =
        !preLayerMatch && deepActive
          ? (targets.find((item) => item.element === deepActive) ?? null)
          : null;
      const fallback = preLayerMatch ?? activeMatch;
      if (fallback) {
        setActiveTarget(fallback, preLayerMatch !== null && focusStrategy === 'native-focus');
      }
    }

    return targets;
  };

  const syncToElement = (el: HTMLElement): FlipTarget | null => {
    const prevLayer = activeLayer;
    const prevDepth = layerStack.length;
    ensureLayerSync();
    const exitedAnyLayer =
      prevLayer !== null && (activeLayer === null || layerStack.length < prevDepth);
    if (exitedAnyLayer && currentTarget !== null && currentTarget.element !== el) {
      return currentTarget;
    }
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
      const dialog = layer as HTMLDialogElement & { requestClose?: () => void };
      if (typeof dialog.requestClose === 'function') {
        dialog.requestClose();
        refresh();
        return true;
      }
      const EventCtor = (win as (Window & { Event?: typeof Event }) | null)?.Event ?? Event;
      const cancelEvent = new EventCtor('cancel', { cancelable: true });
      const allowed = dialog.dispatchEvent(cancelEvent);
      if (!allowed) {
        refresh();
        return true;
      }
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
      refresh();
      return true;
    }

    const popoverEl = layer as HTMLElement & { hidePopover?: () => void };
    if (isPopoverOpen(layer)) {
      const KeyboardEventCtor =
        (win as (Window & { KeyboardEvent?: typeof KeyboardEvent }) | null)?.KeyboardEvent ??
        KeyboardEvent;
      const escEvent = new KeyboardEventCtor('keydown', {
        key: 'Escape',
        bubbles: true,
        composed: true,
        cancelable: true,
      });
      const allowed = layer.dispatchEvent(escEvent);
      if (!allowed) {
        refresh();
        return true;
      }
      if (typeof popoverEl.hidePopover === 'function') {
        popoverEl.hidePopover();
        refresh();
        return true;
      }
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
    clearActiveHosts();
    activeLayer = null;
    layerStack = [];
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
