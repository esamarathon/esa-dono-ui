import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import SidebarLayout, { type SidebarNavGroup } from '../../src/components/SidebarLayout';

function DummyIcon(props: { className?: string }) {
  return <svg data-testid="dummy-icon" className={props.className} />;
}

// #238: the layout takes grouped navigation; two sections to see headings.
const GROUPS: SidebarNavGroup[] = [
  { heading: 'overview', items: [{ to: '/', label: 'dashboard', end: true, icon: DummyIcon }] },
  { heading: 'money', items: [{ to: '/other', label: 'other page', icon: DummyIcon }] },
];

function renderLayout(storageKey = 'test_sidebar_collapsed', path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/"
          element={
            <SidebarLayout
              title="admin"
              groups={GROUPS}
              storageKey={storageKey}
              header={<div>page-scoped control</div>}
            />
          }
        >
          <Route index element={<div>content</div>} />
          <Route path="other" element={<div>other content</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

function renderExpandedLayout(storageKey: string, path = '/') {
  // The component defaults to collapsed unless localStorage explicitly says
  // '0' — set that up front so these tests exercise the expanded state.
  localStorage.setItem(storageKey, '0');
  return renderLayout(storageKey, path);
}

describe('SidebarLayout', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('is collapsed by default (no stored preference)', () => {
    renderLayout();
    expect(screen.queryByText('dashboard', { selector: 'aside span' })).toBeNull();
    expect(screen.queryByText('other page', { selector: 'aside span' })).toBeNull();
    expect(screen.getByTitle('expand')).toBeDefined();
    expect(screen.getAllByTestId('dummy-icon').length).toBeGreaterThanOrEqual(2);
  });

  it('renders nav labels, group headings and title when explicitly expanded via storage', () => {
    renderExpandedLayout('expanded_key');
    expect(screen.getByText('admin')).toBeDefined();
    expect(screen.getByText('overview')).toBeDefined();
    expect(screen.getByText('money')).toBeDefined();
    expect(screen.getByText('dashboard', { selector: 'aside span' })).toBeDefined();
    expect(screen.getByText('other page', { selector: 'aside span' })).toBeDefined();
    expect(screen.getByTitle('collapse')).toBeDefined();
  });

  it('collapses on toggle click, hiding labels and group headings but keeping icons', () => {
    renderExpandedLayout('collapse_toggle_key');
    fireEvent.click(screen.getByTitle('collapse'));

    expect(screen.queryByText('dashboard', { selector: 'aside span' })).toBeNull();
    expect(screen.queryByText('other page', { selector: 'aside span' })).toBeNull();
    expect(screen.queryByText('overview')).toBeNull();
    expect(screen.getAllByTestId('dummy-icon').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByTitle('expand')).toBeDefined();
  });

  it('expands on toggle click when starting collapsed', () => {
    renderLayout('expand_toggle_key');
    fireEvent.click(screen.getByTitle('expand'));

    expect(screen.getByText('dashboard', { selector: 'aside span' })).toBeDefined();
    expect(screen.getByText('other page', { selector: 'aside span' })).toBeDefined();
    expect(screen.getByTitle('collapse')).toBeDefined();
  });

  it('persists collapsed state to localStorage under the given key', () => {
    renderExpandedLayout('my_storage_key');
    fireEvent.click(screen.getByTitle('collapse'));
    expect(localStorage.getItem('my_storage_key')).toBe('1');
  });

  it('restores collapsed state from localStorage on mount', () => {
    localStorage.setItem('my_storage_key', '1');
    renderLayout('my_storage_key');
    expect(screen.queryByText('dashboard', { selector: 'aside span' })).toBeNull();
    expect(screen.getByTitle('expand')).toBeDefined();
  });

  it('shows the active page label in the location bar (#238)', () => {
    renderExpandedLayout('location_bar_key', '/other');
    // Sidebar link and location-bar label share the same text.
    const labels = screen.getAllByText('other page');
    expect(labels.length).toBe(2);
  });

  it('drops the stale focus highlight when a new screen is selected (#466)', () => {
    renderExpandedLayout('stale_focus_key', '/other');
    const other = screen.getByRole('link', { name: 'other page' });
    other.focus();
    expect(document.activeElement).toBe(other);

    fireEvent.click(screen.getByRole('link', { name: 'dashboard' }));
    expect(document.activeElement).not.toBe(other);
  });

  it('keeps focus on the active entry so keyboard navigation holds its place (#466)', () => {
    renderExpandedLayout('keep_focus_key', '/');
    const other = screen.getByRole('link', { name: 'other page' });
    other.focus();
    fireEvent.click(other);

    expect(other).toHaveAttribute('aria-current', 'page');
    expect(document.activeElement).toBe(other);
  });

  it('renders page-scoped controls in the location bar header slot (#238)', () => {
    renderLayout('header_slot_key');
    expect(screen.getByText('page-scoped control')).toBeDefined();
  });

  it('keeps the site nav bar in the top bar slot above the shell (#467)', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route
            path="/"
            element={
              <SidebarLayout
                title="admin"
                groups={GROUPS}
                storageKey="topbar_key"
                topbar={<div>site nav bar</div>}
              />
            }
          >
            <Route index element={<div>content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const bar = screen.getByText('site nav bar');
    // First child of the viewport-pinned shell: the nav bar sits above the
    // sidebar/content row, not inside either.
    const outer = bar.parentElement as HTMLElement;
    expect(outer.className).toContain('h-screen');
    expect(outer.firstElementChild).toBe(bar);
    const row = outer.lastElementChild as HTMLElement;
    expect(row.querySelector('aside')).not.toBeNull();
  });

  it('renders the collapse-aware footer', () => {
    const storageKey = 'footer_test_key';
    localStorage.setItem(storageKey, '0');
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route
            path="/"
            element={
              <SidebarLayout
                title="admin"
                groups={GROUPS}
                storageKey={storageKey}
                footer={(collapsed) => <div>footer-{collapsed ? 'collapsed' : 'expanded'}</div>}
              />
            }
          >
            <Route index element={<div>content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('footer-expanded')).toBeDefined();
    fireEvent.click(screen.getByTitle('collapse'));
    expect(screen.getByText('footer-collapsed')).toBeDefined();
  });

  it('gives the sidebar and main content their own independent scroll viewport (#64)', () => {
    renderExpandedLayout('scroll_test_key');

    // Outer shell is pinned to exactly one viewport height and never
    // scrolls itself — the sidebar and main content each scroll on their
    // own (overflow-y-auto) instead of the whole document growing/scrolling
    // as one long page.
    const outer = screen.getByText('admin').closest('div.flex.h-screen') as HTMLElement;
    expect(outer).not.toBeNull();
    expect(outer.className).toContain('overflow-hidden');

    const aside = outer.querySelector('aside') as HTMLElement;
    expect(aside).not.toBeNull();
    expect(aside.className).toContain('overflow-y-auto');
    // No longer relies on sticky-positioning-within-document-scroll.
    expect(aside.className).not.toContain('sticky');

    const main = outer.querySelector('main') as HTMLElement;
    expect(main).not.toBeNull();
    expect(main.className).toContain('overflow-y-auto');
  });
});
