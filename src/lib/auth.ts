import { notFound, redirect } from "next/navigation";
import { type CurrentUser, getCurrentUser } from "./session";

export const homeFor = (user: Pick<CurrentUser, "role">) => (user.role === "admin" ? "/admin" : "/home");

export const isActiveAdmin = (user: CurrentUser) =>
  user.role === "admin" && user.status === "approved" && !user.mustChangePassword;

/** Only these accounts may see other members. Admins are approved too. */
export const isApproved = (user: CurrentUser) => user.status === "approved" && !user.mustChangePassword;

/** Call at the top of every signed-in page and action. A layout check alone does not protect them. */
export async function requireUser(options?: { allowTemporaryPassword?: boolean }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword && !options?.allowTemporaryPassword) redirect("/change-password");
  return user;
}

/** For pages that show other members. Everyone else gets "not found". */
export async function requireApproved() {
  const user = await requireUser();
  if (!isApproved(user)) notFound();
  return user;
}

export async function requireAdmin() {
  const user = await requireUser();
  if (!isActiveAdmin(user)) notFound();
  return user;
}
