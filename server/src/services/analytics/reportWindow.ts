import { Prisma } from '@prisma/client';

/** Woo analytics timestamps are UTC. Session activity and purchases have
 * independent clocks, including when only one end of the range is supplied. */
export function reportWindow(column: Prisma.Sql, start?: string, end?: string) {
    const lower = start ? Prisma.sql`AND ${column} >= ${new Date(start).toISOString()}::timestamp` : Prisma.empty;
    const upper = end ? Prisma.sql`AND ${column} <= ${new Date(end).toISOString()}::timestamp` : Prisma.empty;
    return Prisma.sql`${lower} ${upper}`;
}
