// Display names are not identities: SSP uses an internal username in 719.
export function isAssignedToCurrentUser(
  node: {assignee_id: number | null; assignee: string} | undefined,
  userId: number | undefined,
  username: string,
): boolean {
  if (!node) return false;
  return userId !== undefined ? node.assignee_id === userId : !!username && node.assignee === username;
}
