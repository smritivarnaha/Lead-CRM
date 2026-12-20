import { IntegrationsView } from "@/components/integrations/IntegrationsView";
import { getIntegrationsData } from "@/actions/websites";
import { getAuthenticatedUser } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function IntegrationsPage() {
  const [user, res] = await Promise.all([
    getAuthenticatedUser(),
    getIntegrationsData(),
  ]);

  if (!user) {
    redirect("/sign-in");
  }

  const isClient = user.role === "CLIENT" && !!user.websiteId;
  const websites = res.success && res.websites ? res.websites : [];
  const leads = res.success && res.leads ? res.leads : [];

  return (
    <IntegrationsView
      initialWebsites={websites}
      initialLeads={leads}
      isClient={isClient}
    />
  );
}
