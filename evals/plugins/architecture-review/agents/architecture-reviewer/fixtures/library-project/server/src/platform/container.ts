import type { Db } from "./db.js";
import type { Mailer } from "./mailer.js";

export interface MembersFacade {
  getStatus(memberId: string): Promise<"active" | "blocked">;
  block(memberId: string): Promise<void>;
}

export interface EventBus {
  publish(event: { type: string; payload: unknown }): Promise<void>;
}

export interface Container {
  db: Db;
  mailer: Mailer;
  members: MembersFacade;
  events: EventBus;
}
