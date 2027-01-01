import { isActiveAdmin, isApproved } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";
import { idSchema } from "@/lib/validation";
import { getListedPhoto, getPhoto } from "@/services/members";

/** Own photo and admins: always. Approved members: photos of members in the directory. */
export async function GET(_: Request, { params }: { params: Promise<{ userId: string }> }) {
  const id = idSchema.safeParse((await params).userId).data;
  const user = await getCurrentUser();
  // The same answer for "no access" and "no photo", so member ids cannot be probed.
  let photo: Buffer | null = null;
  if (user && id) {
    if (user.id === id || isActiveAdmin(user)) photo = await getPhoto(id);
    else if (isApproved(user)) photo = await getListedPhoto(id);
  }
  if (!photo) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(new Uint8Array(photo), {
    headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store" },
  });
}
