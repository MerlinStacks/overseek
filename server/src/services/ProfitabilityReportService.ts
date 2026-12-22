import { prisma } from '../utils/prisma';
import { getOrdersCOGS } from './orderCogs';

export class ProfitabilityCurrencyError extends Error {
    constructor() {
        super('Profitability requires a single known order currency. Choose a different date range.');
    }
}

export async function getProfitabilityReport(accountId: string, startDate: Date, endDate: Date) {
    if (!accountId?.trim()) throw new Error('Account ID required');
    const orders = await prisma.wooOrder.findMany({
        where: {
            accountId, dateCreated: { gte: startDate, lte: endDate },
            status: { in: ['completed', 'processing'] }
        },
        select: { id: true, number: true, dateCreated: true, currency: true, rawData: true },
        orderBy: { dateCreated: 'desc' }
    });
    const currency = orders[0]?.currency?.trim().toUpperCase() ?? null;
    if (orders.length && (!currency || !/^[A-Z]{3}$/.test(currency) ||
        orders.some(order => order.currency?.trim().toUpperCase() !== currency))) {
        throw new ProfitabilityCurrencyError();
    }

    const costs = await getOrdersCOGS(accountId, orders.map(order => order.rawData));
    let revenue = 0, cost = 0, paymentFees = 0;
    const breakdown = costs.flatMap((result, index) => {
        const order = orders[index];
        revenue += result.totalRevenue;
        cost += result.totalCOGS;
        paymentFees += result.paymentFees;
        // Processing fees belong to the order, not to individual products.
        return result.items.map(item => {
            const profit = item.lineRevenue - item.lineCOGS;
            const margin = item.lineRevenue > 0 ? (profit / item.lineRevenue) * 100 : 0;
            if (!Number.isFinite(profit) || !Number.isFinite(margin)) throw new RangeError('Invalid line profit');
            return {
                orderId: order.id, orderNumber: order.number, date: order.dateCreated,
                productId: item.productId, variationId: item.variationId, name: item.name, sku: item.sku,
                quantity: item.quantity, revenue: item.lineRevenue, cogsUnit: item.unitCOGS,
                cost: item.lineCOGS, profit, margin
            };
        });
    });
    const profit = revenue - cost - paymentFees;
    const margin = revenue > 0 ? (profit / revenue) * 100 : 0;
    const summary = { revenue, cost, paymentFees, profit, margin };
    if (!Object.values(summary).every(Number.isFinite)) throw new RangeError('Invalid profit summary');
    return { currency, summary, breakdown };
}
