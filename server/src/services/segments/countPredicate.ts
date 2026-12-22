import { Prisma } from '@prisma/client';
import { behaviourPredicate } from './behaviourPredicate';
import { purchaseFields, rollingFields, type SegmentCriteria, type SegmentRule } from './criteria';

const comparisons: Record<string, Prisma.Sql> = {
    gt: Prisma.sql`>`, lt: Prisma.sql`<`, gte: Prisma.sql`>=`, lte: Prisma.sql`<=`, eq: Prisma.sql`=`
};

/** Only called for validated criteria. Values always use bound parameters. */
function rulePredicate(rule: SegmentRule, now: Date) {
    if (rollingFields.includes(rule.field) || purchaseFields.includes(rule.field)) {
        return behaviourPredicate(rule, now);
    }
    if (rule.field === 'totalSpent' || rule.field === 'ordersCount') {
        const column = rule.field === 'totalSpent' ? Prisma.sql`c."totalSpent"` : Prisma.sql`c."ordersCount"`;
        return Prisma.sql`${column} ${comparisons[rule.operator]} ${Number(rule.value)}::numeric`;
    }
    const column = rule.field === 'email' ? Prisma.sql`c.email`
        : rule.field === 'firstName' ? Prisma.sql`c."firstName"` : Prisma.sql`c."lastName"`;
    const pattern = rule.operator === 'contains' ? `%${rule.value}%`
        : rule.operator === 'startsWith' ? `${rule.value}%` : String(rule.value);
    return Prisma.sql`${column} ILIKE ${pattern}`;
}

export function countPredicate(criteria: SegmentCriteria, now: Date) {
    if (!criteria.rules.length) return Prisma.sql`TRUE`;
    return Prisma.join(criteria.rules.map(rule => rulePredicate(rule, now)), criteria.type === 'OR' ? ' OR ' : ' AND ');
}
