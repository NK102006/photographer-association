import Link from "next/link";
import { cardGrid, RequirementCard, StateBadge } from "@/components/requirements";
import { Page } from "@/components/ui";
import { requireApproved } from "@/lib/auth";
import { getT } from "@/lib/i18n";
import { listMyPosts, stateOf } from "@/services/requirements";

export default async function MyPostsPage() {
  const user = await requireApproved();
  const [t, posts] = await Promise.all([getT(), listMyPosts(user.id)]);
  return (
    <Page title={t("req_my_posts")} actions={<Link href="/requirements/new" className="btn">{t("req_new")}</Link>}>
      {posts.length === 0 ? <p className="panel">{t("req_no_posts")}</p> : (
        <ul className={cardGrid}>{posts.map((post) => (
          <li key={post.id}><RequirementCard item={post}>
            <span>{t("bp_confirmed")}: {post.confirmed} / {post.peopleNeeded}</span>
            <StateBadge state={stateOf(post)} />
          </RequirementCard></li>
        ))}</ul>
      )}
    </Page>
  );
}
