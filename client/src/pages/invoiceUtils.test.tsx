import type { ComponentProps, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DesignerCanvas, validInvoiceGeometry } from './DesignerCanvas';
import { getNextLayoutY, normalizeInvoiceTemplateData } from './invoiceUtils';

vi.mock('react-grid-layout/legacy', () => ({
    default: () => null,
    WidthProvider: () => (props: { children?: ReactNode }) => <div data-testid="paper-grid">{props.children}</div>,
}));

describe('invoiceUtils', () => {
    describe('getNextLayoutY', () => {
        it('returns 0 for empty layout and stacks below existing items', () => {
            expect(getNextLayoutY([])).toBe(0);
            expect(getNextLayoutY([
                { y: 0, h: 3 },
                { y: 3, h: 4 },
            ])).toBe(7);
        });

        it('ignores non-finite or malformed layout coordinates', () => {
            expect(getNextLayoutY([
                { y: Infinity, h: 2 },
                { y: Number.NaN, h: 2 },
                { y: 2, h: 3 },
            ])).toBe(5);
        });
    });

    describe('normalizeInvoiceTemplateData', () => {
        it('repairs y: null / y: Infinity, out-of-bounds widths, orphaned grid entries, and legacy item quirks', () => {
            const rawGrid = [
                { i: 'header-1', x: 0, y: 0, w: 12, h: 3 },
                // Serialized y: Infinity -> null
                { i: 'text-1', x: 0, y: null, w: 6, h: 2 },
                // Live y: Infinity
                { i: 'footer-1', x: 8, y: Infinity, w: 8, h: 2 },
                // Orphaned placeholder from legacy ResponsiveGridLayout isDroppable
                { i: '__dropping-elem__', x: 0, y: 0, w: 1, h: 1 },
                // Duplicate grid entry
                { i: 'header-1', x: 0, y: 5, w: 6, h: 2 },
                // Row container
                { i: 'row-1', x: 0, y: 3, w: 12, h: 3 },
            ];

            const rawItems = [
                {
                    id: 'header-1',
                    type: 'header',
                    logo: null,
                    businessDetails: 'Acme Pty Ltd',
                    children: [], // invalid on non-row
                },
                {
                    id: 'text-1',
                    type: 'text',
                    content: 'Hello',
                    style: {
                        fontSize: 16,
                        fontWeight: 700,
                        fontStyle: 'italic',
                        textAlign: 'center',
                        autoFit: true,
                        color: '#333333', // legacy unknown key
                    },
                },
                {
                    id: 'footer-1',
                    type: 'footer',
                    content: null,
                },
                {
                    id: 'row-1',
                    type: 'row',
                    children: ['child-1', 'missing-child', 'row-1', 'child-1'],
                },
                {
                    id: 'child-1',
                    type: 'order_details',
                },
                // Duplicate item ID
                {
                    id: 'child-1',
                    type: 'totals',
                },
                // Unsupported item type
                {
                    id: 'unknown-1',
                    type: 'legacy_widget',
                },
            ];

            const normalized = normalizeInvoiceTemplateData(rawGrid, rawItems);

            expect(validInvoiceGeometry(normalized.grid)).toBe(true);
            expect(normalized.grid.map(g => g.i)).toEqual(['header-1', 'text-1', 'footer-1', 'row-1']);

            // text-1 (y: null) and footer-1 (y: Infinity) are stacked below existing items (row-1 ends at y=6)
            expect(normalized.grid.find(g => g.i === 'text-1')).toMatchObject({ x: 0, y: 6, w: 6, h: 2 });
            expect(normalized.grid.find(g => g.i === 'footer-1')).toMatchObject({ x: 8, y: 8, w: 4, h: 2 });

            const textItem = normalized.items.find(i => i.id === 'text-1');
            expect(textItem?.style).toEqual({
                fontSize: '16px',
                fontWeight: '700',
                fontStyle: 'italic',
                textAlign: 'center',
                autoFit: true,
            });

            const headerItem = normalized.items.find(i => i.id === 'header-1');
            expect(headerItem?.logo).toBeUndefined();
            expect(headerItem?.children).toBeUndefined();

            const rowItem = normalized.items.find(i => i.id === 'row-1');
            expect(rowItem?.children).toEqual(['child-1']);

            // Renders cleanly in DesignerCanvas without the invalid configuration alert
            render(
                <DesignerCanvas
                    layout={normalized.grid}
                    items={normalized.items as unknown as ComponentProps<typeof DesignerCanvas>['items']}
                    selectedId={null}
                    onLayoutChange={vi.fn()}
                    onSelect={vi.fn()}
                />
            );
            expect(screen.queryByRole('alert')).toBeNull();
            expect(screen.getByTestId('paper-grid')).toBeTruthy();
        });
    });
});
