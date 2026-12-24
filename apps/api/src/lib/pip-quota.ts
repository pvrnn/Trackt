import { and, eq, lt, or, sql } from 'drizzle-orm';
import { pipUsage, type Db } from '@trackt/db';

const MONTHLY_LIMIT = 10;

export async function reservePipQuestion(db: Db, userId: string, now: Date) {
  const month = now.toISOString().slice(0, 7) + '-01';
  // Reserve atomically across API replicas without holding a lock during the model call.
  const [reservation] = await db
    .insert(pipUsage)
    .values({ userId, month, questions: 1 })
    .onConflictDoUpdate({
      target: pipUsage.userId,
      set: {
        month,
        questions: sql`case when ${pipUsage.month} = ${month} then ${pipUsage.questions} + 1 else 1 end`,
      },
      setWhere: or(
        lt(pipUsage.month, month),
        and(eq(pipUsage.month, month), lt(pipUsage.questions, MONTHLY_LIMIT)),
      ),
    })
    .returning({ month: pipUsage.month });
  if (!reservation) {
    const nextMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    return { allowed: false, retryAfter: Math.ceil((nextMonth - now.getTime()) / 1000) } as const;
  }
  return {
    allowed: true,
    async refund() {
      await db
        .update(pipUsage)
        .set({ questions: sql`${pipUsage.questions} - 1` })
        .where(and(eq(pipUsage.userId, userId), eq(pipUsage.month, month)));
    },
  } as const;
}
