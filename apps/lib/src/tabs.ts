/**
 * Interactive WAI-ARIA tab controller for `<md2-tabs>` elements.
 *
 * Uses event delegation on `root`, so it works across re-renders and nested
 * `<md2-tabs>` without per-button listener leaks.
 */

function directTabs(container: Element): HTMLButtonElement[] {
  const list = container.querySelector(':scope > md2-tablist');
  if (!list) return [];
  return [...list.querySelectorAll<HTMLButtonElement>(':scope > button[role="tab"]')];
}

function directPanels(container: Element): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(':scope > md2-tabpanel')];
}

/** Activate a single tab button within its owning `<md2-tabs>`. */
export function activateTab(tab: HTMLButtonElement, opts: { focus?: boolean; syncRoot?: ParentNode } = {}): void {
  const container = tab.closest('md2-tabs');
  if (!container) return;
  const tabs = directTabs(container);
  const idx = tabs.indexOf(tab);
  if (idx < 0) return;

  const panels = directPanels(container);
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    const active = i === idx;
    if (t) {
      t.setAttribute('aria-selected', active ? 'true' : 'false');
      t.tabIndex = active ? 0 : -1;
    }
    const p = panels[i];
    if (p) {
      if (active) {
        p.hidden = false;
        p.setAttribute('data-m2-active', 'true');
      } else {
        p.hidden = true;
        p.removeAttribute('data-m2-active');
      }
    }
  }
  if (opts.focus === true) tab.focus();

  // Synchronise sibling tab groups that share the same named `group` and tab label.
  const group = container.getAttribute('group');
  if (opts.syncRoot && group !== null && group !== '') {
    const label = tab.textContent?.trim() ?? '';
    if (label !== '') {
      for (const other of opts.syncRoot.querySelectorAll('md2-tabs[group]')) {
        if (other === container || other.getAttribute('group') !== group) continue;
        const match = directTabs(other).find((t) => (t.textContent?.trim() ?? '') === label);
        if (match && match.getAttribute('aria-selected') !== 'true') {
          activateTab(match);
        }
      }
    }
  }
}

/**
 * If `el` sits inside one or more hidden `<md2-tabpanel>` elements, activate
 * their controlling tabs so `el` becomes visible.
 */
export function revealTabPanel(el: Element): void {
  const chain: HTMLElement[] = [];
  let cur: Element | null = el.closest('md2-tabpanel');
  while (cur instanceof HTMLElement) {
    chain.push(cur);
    cur = cur.parentElement?.closest('md2-tabpanel') ?? null;
  }
  for (let i = chain.length - 1; i >= 0; i--) {
    const panel = chain[i];
    if (!panel) continue;
    const container = panel.parentElement;
    if (!container || container.tagName.toLowerCase() !== 'md2-tabs') continue;
    const panels = directPanels(container);
    const idx = panels.indexOf(panel);
    const tab = directTabs(container)[idx];
    if (tab) activateTab(tab);
  }
}

/**
 * Wire up click and WAI-ARIA keyboard navigation (ArrowLeft, ArrowRight,
 * Home, End) for all `<md2-tabs>` inside `root`. Returns a cleanup function.
 */
export function installTabs(root: ParentNode = document): () => void {
  const onClick = (e: Event): void => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const tab = target.closest<HTMLButtonElement>('md2-tablist > button[role="tab"]');
    if (!tab) return;
    activateTab(tab, { syncRoot: root });
  };

  const onKeyDown = (e: Event): void => {
    if (!(e instanceof KeyboardEvent)) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    const tab = target.closest<HTMLButtonElement>('md2-tablist > button[role="tab"]');
    if (!tab) return;
    const container = tab.closest('md2-tabs');
    if (!container) return;
    const tabs = directTabs(container);
    const idx = tabs.indexOf(tab);
    if (idx < 0 || tabs.length < 2) return;

    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else return;

    e.preventDefault();
    const targetTab = tabs[next];
    if (targetTab) activateTab(targetTab, { focus: true, syncRoot: root });
  };

  root.addEventListener('click', onClick);
  root.addEventListener('keydown', onKeyDown);
  return () => {
    root.removeEventListener('click', onClick);
    root.removeEventListener('keydown', onKeyDown);
  };
}
