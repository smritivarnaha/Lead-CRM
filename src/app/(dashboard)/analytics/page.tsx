import { AnalyticsView } from "@/components/analytics/AnalyticsView";
import { getAnalyticsLeads } from "@/actions/leads";
import { getAuthenticatedUser } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function AnalyticsPage() {
  const [user, res] = await Promise.all([
    getAuthenticatedUser(),
    getAnalyticsLeads(),
  ]);

  if (!user) {
    redirect("/sign-in");
  }

  const leads = res.success && res.leads ? res.leads : [];

  return <AnalyticsView initialLeads={leads} />;
}
