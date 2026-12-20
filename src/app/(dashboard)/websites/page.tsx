import { WebsitesView } from "@/components/websites/WebsitesView";
import { getWebsites } from "@/actions/websites";
import { getAuthenticatedUser } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function WebsitesPage() {
  const [user, res] = await Promise.all([
    getAuthenticatedUser(),
    getWebsites(),
  ]);

  if (!user) {
    redirect("/sign-in");
  }

  const websites = res.success && res.websites ? res.websites : [];

  return <WebsitesView initialWebsites={websites} />;
}
