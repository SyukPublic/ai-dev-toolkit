export interface MembersRepository {
  getStatus(memberId: string): Promise<"active" | "blocked">;
  setStatus(memberId: string, status: "active" | "blocked"): Promise<void>;
}
