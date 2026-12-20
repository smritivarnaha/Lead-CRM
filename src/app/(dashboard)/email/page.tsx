import { EmailCampaignsView } from "@/components/email/EmailCampaignsView";
import { getEmailLeads } from "@/actions/leads";
import { getCachedEmailCampaigns } from "@/lib/emailCampaigns";
import { getAuthenticatedUser } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function EmailCampaignsPage() {
  const [user, res, initialCampaigns] = await Promise.all([
    getAuthenticatedUser(),
    getEmailLeads(),
    getCachedEmailCampaigns(),
  ]);

  if (!user) {
    redirect("/sign-in");
  }

  const leads = res.success && res.leads ? res.leads : [];

  return (
    <EmailCampaignsView
      initialLeads={leads}
      initialCampaigns={initialCampaigns || []}
    />
  );
}
