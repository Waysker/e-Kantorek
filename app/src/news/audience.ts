// Who an announcement is for. No `roles` = everyone; otherwise only members
// whose primary role is listed (a feature only the board has is not announced
// to the orchestra). No Expo or React imports, so scripts/news-audience.test.mjs
// runs it in Node.
export type NewsRole = "member" | "section" | "board" | "admin";

export function isNewsVisibleTo(roles: readonly NewsRole[] | undefined, role: NewsRole): boolean {
  return !roles || roles.length === 0 || roles.includes(role);
}
