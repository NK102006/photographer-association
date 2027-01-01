import { isActiveAdmin, isApproved } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";
import { idSchema } from "@/lib/validation";
import { getPhotoFile } from "@/services/portfolio";

/**
 * A portfolio photo, `?size=large` for the full screen. A photo never changes, but who may see it
 * does. So browsers keep a copy and ask every time whether they may still use it.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = idSchema.safeParse((await params).id).data;
  const size = new URL(request.url).searchParams.get("size") === "large" ? "large" : "small";
  const user = await getCurrentUser();
  // The same answer for "no access" and "no photo".
  const none = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!user || !id || !isApproved(user)) return none();
  const read = await getPhotoFile(id, size, { id: user.id, isAdmin: isActiveAdmin(user) });
  if (!read) return none();
  const headers = { ETag: `"${id}-${size}"`, "Cache-Control": "private, no-cache" };
  if (request.headers.get("if-none-match") === headers.ETag) return new Response(null, { status: 304, headers });
  const photo = await read();
  return photo ? new Response(photo, { headers: { ...headers, "Content-Type": "image/webp" } }) : none();
}
