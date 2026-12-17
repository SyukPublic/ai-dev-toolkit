import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const loans = pgTable("loans", {
  id: uuid("id").primaryKey().defaultRandom(),
  memberId: uuid("member_id").notNull(),
  title: text("title").notNull(),
  dueAt: timestamp("due_at").notNull(),
  returnedAt: timestamp("returned_at"),
});

export const reportRuns = pgTable("report_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  report: text("report").notNull(),
  ranAt: timestamp("ran_at").notNull().defaultNow(),
});
