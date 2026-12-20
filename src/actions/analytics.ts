"use server";

import "server-only";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUser } from "@/lib/auth";
import { unstable_cache } from "next/cache";

const getCachedDashboardStats = unstable_cache(
  async (websiteId: string | null) => {
    const whereScope = websiteId ? { websiteId } : {};

    const [totalLeads, convertedLeads, leadsByStatus, recentLeads] = await Promise.all([
      prisma.lead.count({ where: whereScope }),
      prisma.lead.count({ where: { ...whereScope, status: "CONVERTED" } }),
      prisma.lead.groupBy({
        by: ["status"],
        where: whereScope,
        _count: { status: true },
      }),
      prisma.lead.findMany({
        where: whereScope,
        take: 5,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          fullName: true,
          email: true,
          createdAt: true,
          status: true,
          website: { select: { name: true } },
        },
      }),
    ]);

    const conversionRate =
      totalLeads === 0 ? 0 : Math.round((convertedLeads / totalLeads) * 100);
    const estimatedPipelineValue = totalLeads * 1000;

    const chartData = leadsByStatus.map((statusGroup) => ({
      name: statusGroup.status,
      total: statusGroup._count.status,
    }));

    return {
      totalLeads,
      convertedLeads,
      conversionRate,
      estimatedPipelineValue,
      chartData,
      recentLeads: recentLeads.map((l) => ({
        id: l.id,
        name: l.fullName,
        email: l.email,
        website: l.website?.name || "Unknown",
        createdAt: l.createdAt,
        status: l.status,
      })),
    };
  },
  ["dashboard_stats_cache"],
  { revalidate: 30, tags: ["leads_cache", "websites_stats"] }
);

export async function getDashboardStats() {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const scopedWebsiteId =
      user.role === "CLIENT" && user.websiteId ? user.websiteId : null;
    const stats = await getCachedDashboardStats(scopedWebsiteId);

    return { success: true, stats };
  } catch (error: any) {
    if (error?.digest === "DYNAMIC_SERVER_USAGE") throw error;
    console.error("Error fetching analytics:", error);
    return { success: false, error: "Failed to load dashboard stats" };
  }
}
