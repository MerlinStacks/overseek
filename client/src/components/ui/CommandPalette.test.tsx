import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CommandPalette } from './CommandPalette';

const scope = vi.hoisted(() => ({ id: 'first' }));
vi.mock('../../hooks/useCommandPalette', () => ({ useCommandPalette: () => ({ isOpen: true, close: vi.fn() }) }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ token: 'test' }) }));
vi.mock('../../context/AccountContext', () => ({ useAccount: () => ({ currentAccount: scope }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

const originalScroll = HTMLElement.prototype.scrollIntoView;
beforeEach(() => {
    scope.id = 'first';
    vi.useFakeTimers();
    HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
    cleanup();
    if (originalScroll) HTMLElement.prototype.scrollIntoView = originalScroll;
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

it('cancels a previous account search and ignores a late response after a tenant switch', async () => {
    let finish!: (response: Response) => void;
    const fetch = vi.fn()
        .mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }))
        .mockResolvedValueOnce(Response.json({ products: [{ id: 'new', name: 'New shirt' }] }));
    vi.stubGlobal('fetch', fetch);
    const view = render(<CommandPalette />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'shirt' } });
    await act(() => vi.advanceTimersByTimeAsync(300));
    scope.id = 'second';
    view.rerender(<CommandPalette />);
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(fetch.mock.calls[1][1].headers['X-Account-ID']).toBe('second');
    await act(async () => finish(Response.json({ products: [{ id: 'old', name: 'Old shirt' }] })));
    expect(screen.queryByText('Old shirt')).toBeNull();
    expect(screen.getByText('New shirt')).toBeTruthy();
});

it('shows an outage rather than no matches', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    render(<CommandPalette />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'shirt' } });
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(screen.getByText(/temporarily unavailable/)).toBeTruthy();
    expect(screen.queryByText('No results found.')).toBeNull();
});
