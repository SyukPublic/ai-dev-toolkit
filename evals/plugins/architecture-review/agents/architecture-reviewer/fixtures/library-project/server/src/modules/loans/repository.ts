import { and, isNull, lt } from "drizzle-orm";
import type { Db } from "../../platform/db.js";
import { loans } from "../../platform/schema.js";

export class LoansRepository {
  constructor(private db: Db) {}

  listOverdue(now: Date) {
    return this.db.select().from(loans).where(and(isNull(loans.returnedAt), lt(loans.dueAt, now)));
  }
}
