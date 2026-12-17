import type { Container } from "../../platform/container.js";
import { LoansRepository } from "./repository.js";

export class LoansService {
  private repo: LoansRepository;

  constructor(private container: Container) {
    this.repo = new LoansRepository(container.db);
  }

  async remindOverdue(now: Date) {
    const overdue = await this.repo.listOverdue(now);
    return overdue.length;
  }
}
