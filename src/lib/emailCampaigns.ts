import prisma from "@/lib/prisma";
import { unstable_cache } from "next/cache";

const WORKSPACE_ID = "mock_workspace_id";

export const getCachedEmailCampaigns = unstable_cache(
  async () => {
    const campaigns = await prisma.emailCampaign.findMany({
      where: { workspaceId: WORKSPACE_ID },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        subject: true,
        status: true,
        isABTest: true,
        sentAt: true,
        createdAt: true,
        _count: {
          select: { recipients: true },
        },
        recipients: {
          select: {
            openedAt: true,
            clickedAt: true,
          },
        },
      },
    });

    // Precompute openedCount and clickedCount so we don't ship large recipients arrays over the wire
    const lightweight = campaigns.map(({ recipients, ...rest }) => ({
      ...rest,
      openedCount: recipients.filter((r) => Boolean(r.openedAt)).length,
      clickedCount: recipients.filter((r) => Boolean(r.clickedAt)).length,
    }));

    return JSON.parse(JSON.stringify(lightweight));
  },
  ["email_campaigns_list_cache"],
  { revalidate: 30, tags: ["email_campaigns"] }
);
