import type { MembersFacade } from "../../platform/container.js";
import type { MembersRepository } from "./repository.js";

export class MembersService implements MembersFacade {
  constructor(private repo: MembersRepository) {}

  getStatus(memberId: string) {
    return this.repo.getStatus(memberId);
  }

  block(memberId: string) {
    return this.repo.setStatus(memberId, "blocked");
  }
}
