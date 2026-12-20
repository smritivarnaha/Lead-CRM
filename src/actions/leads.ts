"use server";

import prisma from "@/lib/prisma";
import { getAuthenticatedUser } from "@/lib/auth";
import { isExistingLeadSpam } from "@/lib/spamProtection";
import { AdminAlertDispatchResult, sendLeadAdminAlertById } from "@/lib/adminAlertEmail";
import { revalidatePath, revalidateTag, updateTag, unstable_cache } from "next/cache";
import { cache } from "react";

const LEAD_SELECT_FIELDS = {
  id: true,
  websiteId: true,
  fullName: true,
  email: true,
  phone: true,
  city: true,
  state: true,
  message: true,
  source: true,
  pageUrl: true,
  pageTitle: true,
  ipAddress: true,
  formName: true,
  utmSource: true,
  utmMedium: true,
  utmCampaign: true,
  utmContent: true,
  utmTerm: true,
  status: true,
  priority: true,
  temperature: true,
  score: true,
  createdAt: true,
  followUpAt: true,
  rawFields: true,
  emailSent: true,
  smsSent: true,
  pushSent: true,
  callNotes: true,
  website: { select: { id: true, name: true, domain: true, adminPhone: true } },
};

const CAPTCHA_TOKEN_KEYS = [
  "g-recaptcha-response",
  "g_recaptcha_response",
  "cf-turnstile-response",
  "cf_turnstile_response",
  "h-captcha-response",
  "h_captcha_response",
  "captchaToken",
  "recaptchaToken",
  "turnstileToken",
];

function stripCaptchaTokensFromRawFields(rawFields: string | null): string | null {
  if (!rawFields || !rawFields.includes("captcha") && !rawFields.includes("turnstile")) {
    return rawFields;
  }
  try {
    const parsed = JSON.parse(rawFields);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return rawFields;
    let changed = false;
    for (const k of CAPTCHA_TOKEN_KEYS) {
      if (k in parsed) {
        delete parsed[k];
        changed = true;
      }
    }
    return changed ? JSON.stringify(parsed) : rawFields;
  } catch {
    return rawFields;
  }
}

const getCachedLeads = unstable_cache(
  async (websiteId: string | null) => {
    const leads = await prisma.lead.findMany({
      where: websiteId ? { websiteId } : {},
      orderBy: { createdAt: "desc" },
      take: 300,
      select: LEAD_SELECT_FIELDS,
    });
    const enriched = leads.map((lead) => ({
      ...lead,
      rawFields: stripCaptchaTokensFromRawFields(lead.rawFields),
      _isSpam: isExistingLeadSpam(lead),
    }));
    return JSON.parse(JSON.stringify(enriched));
  },
  ["leads_list_cache_v2"],
  { revalidate: 15, tags: ["leads_cache"] }
);

const getCachedAnalyticsLeads = unstable_cache(
  async (websiteId: string | null) => {
    const leads = await prisma.lead.findMany({
      where: websiteId ? { websiteId } : {},
      orderBy: { createdAt: "desc" },
      take: 500,
      select: {
        id: true,
        websiteId: true,
        status: true,
        temperature: true,
        source: true,
        pageUrl: true,
        createdAt: true,
      },
    });
    return JSON.parse(JSON.stringify(leads));
  },
  ["analytics_leads_cache"],
  { revalidate: 20, tags: ["leads_cache"] }
);

const getCachedEmailLeads = unstable_cache(
  async (websiteId: string | null) => {
    const leads = await prisma.lead.findMany({
      where: websiteId ? { websiteId } : {},
      orderBy: { createdAt: "desc" },
      take: 300,
      select: {
        id: true,
        websiteId: true,
        fullName: true,
        email: true,
        status: true,
        createdAt: true,
      },
    });
    return JSON.parse(JSON.stringify(leads));
  },
  ["email_leads_cache"],
  { revalidate: 20, tags: ["leads_cache"] }
);

function invalidateLeadCaches() {
  for (const tag of ["leads_cache", "websites_stats", "activity_cache"]) {
    try {
      updateTag(tag);
    } catch {
      try {
        (revalidateTag as any)(tag, { expire: 0 });
      } catch {}
    }
  }
  try {
    revalidatePath("/leads");
    revalidatePath("/contacts");
    revalidatePath("/followups");
    revalidatePath("/analytics");
    revalidatePath("/activity");
    revalidatePath("/integrations");
    revalidatePath("/");
  } catch {}
}

/**
 * Safely deletes leads along with any child Notes, EmailRecipients, and EmailQueues
 * inside a single database transaction so foreign key constraints never block removal.
 */
async function deleteLeadIdsWithChildren(leadIds: string[]): Promise<number> {
  if (leadIds.length === 0) return 0;

  const [, , , deletedLeads] = await prisma.$transaction([
    prisma.note.deleteMany({ where: { leadId: { in: leadIds } } }),
    prisma.emailRecipient.deleteMany({ where: { leadId: { in: leadIds } } }),
    prisma.emailQueue.deleteMany({ where: { leadId: { in: leadIds } } }),
    prisma.lead.deleteMany({ where: { id: { in: leadIds } } }),
  ]);

  return deletedLeads.count;
}

export const getLeads = cache(async () => {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const isClient = user.role === "CLIENT" && !!user.websiteId;
    const filterWebsiteId = isClient ? (user.websiteId as string) : null;

    const leads = await getCachedLeads(filterWebsiteId);
    return { success: true, leads };
  } catch (error: any) {
    if (error?.digest === "DYNAMIC_SERVER_USAGE") throw error;
    console.error("Error fetching leads:", error);
    return { success: false, error: "Failed to fetch leads" };
  }
});

export const getAnalyticsLeads = cache(async () => {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const isClient = user.role === "CLIENT" && !!user.websiteId;
    const filterWebsiteId = isClient ? (user.websiteId as string) : null;

    const leads = await getCachedAnalyticsLeads(filterWebsiteId);
    return { success: true, leads };
  } catch (error: any) {
    if (error?.digest === "DYNAMIC_SERVER_USAGE") throw error;
    console.error("Error fetching analytics leads:", error);
    return { success: false, error: "Failed to fetch analytics leads" };
  }
});

export const getEmailLeads = cache(async () => {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const isClient = user.role === "CLIENT" && !!user.websiteId;
    const filterWebsiteId = isClient ? (user.websiteId as string) : null;

    const leads = await getCachedEmailLeads(filterWebsiteId);
    return { success: true, leads };
  } catch (error: any) {
    if (error?.digest === "DYNAMIC_SERVER_USAGE") throw error;
    console.error("Error fetching email leads:", error);
    return { success: false, error: "Failed to fetch email leads" };
  }
});

export const getLeadsByWebsite = cache(async (websiteId: string) => {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    // Security check for CLIENT users
    if (user.role === "CLIENT" && user.websiteId && user.websiteId !== websiteId) {
      return { success: false, error: "Forbidden" };
    }

    const leads = await getCachedLeads(websiteId);
    return { success: true, leads };
  } catch (error: any) {
    if (error?.digest === "DYNAMIC_SERVER_USAGE") throw error;
    console.error("Error fetching leads by website:", error);
    return { success: false, error: "Failed to fetch leads" };
  }
});

export async function updateLeadStatus(leadId: string, status: string) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const updatedLead = await prisma.lead.update({
      where: {
        id: leadId,
        ...(user.role === "CLIENT" && user.websiteId ? { websiteId: user.websiteId } : {}),
      },
      data: { status },
    });

    invalidateLeadCaches();
    return { success: true, lead: JSON.parse(JSON.stringify(updatedLead)) };
  } catch (error) {
    console.error("Error updating lead:", error);
    return { success: false, error: "Failed to update lead" };
  }
}

export async function updateLeadPriority(leadId: string, priority: string) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const updatedLead = await prisma.lead.update({
      where: {
        id: leadId,
        ...(user.role === "CLIENT" && user.websiteId ? { websiteId: user.websiteId } : {}),
      },
      data: { priority },
    });

    invalidateLeadCaches();
    return { success: true, lead: JSON.parse(JSON.stringify(updatedLead)) };
  } catch (error) {
    console.error("Error updating priority:", error);
    return { success: false, error: "Failed to update priority" };
  }
}

export async function deleteLead(leadId: string) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const target = await prisma.lead.findFirst({
      where: {
        id: leadId,
        ...(user.role === "CLIENT" && user.websiteId ? { websiteId: user.websiteId } : {}),
      },
      select: { id: true },
    });

    if (!target) {
      return { success: false, error: "Lead not found or already deleted" };
    }

    await deleteLeadIdsWithChildren([target.id]);
    invalidateLeadCaches();
    return { success: true };
  } catch (error) {
    console.error("Error deleting lead:", error);
    return { success: false, error: "Failed to delete lead" };
  }
}

export async function bulkDeleteLeads(leadIds: string[]) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    if (!leadIds || leadIds.length === 0) {
      return { success: true, count: 0 };
    }

    const authorizedLeads = await prisma.lead.findMany({
      where: {
        id: { in: leadIds },
        ...(user.role === "CLIENT" && user.websiteId ? { websiteId: user.websiteId } : {}),
      },
      select: { id: true },
    });

    const authorizedIds = authorizedLeads.map((l) => l.id);
    const count = await deleteLeadIdsWithChildren(authorizedIds);

    invalidateLeadCaches();
    return { success: true, count };
  } catch (error) {
    console.error("Error bulk deleting leads:", error);
    return { success: false, error: "Failed to bulk delete leads" };
  }
}

export async function purgeSpamLeads(targetWebsiteId?: string | null) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const scopedWebsiteId =
      user.role === "CLIENT" && user.websiteId
        ? user.websiteId
        : targetWebsiteId && targetWebsiteId !== "all"
        ? targetWebsiteId
        : null;

    const candidates = await prisma.lead.findMany({
      where: scopedWebsiteId ? { websiteId: scopedWebsiteId } : {},
      orderBy: { createdAt: "desc" },
      take: 2500,
      select: {
        id: true,
        fullName: true,
        phone: true,
        email: true,
        city: true,
        state: true,
        message: true,
        rawFields: true,
      },
    });

    const spamIds = candidates.filter((lead) => isExistingLeadSpam(lead)).map((lead) => lead.id);

    if (spamIds.length === 0) {
      return { success: true, count: 0, deletedIds: [] as string[] };
    }

    const deletedCount = await deleteLeadIdsWithChildren(spamIds);

    invalidateLeadCaches();
    return { success: true, count: deletedCount, deletedIds: spamIds };
  } catch (error) {
    console.error("Error purging spam leads:", error);
    return { success: false, error: "Failed to purge spam leads" };
  }
}

export async function logCallAction(
  leadId: string,
  status: string,
  callNotes?: string,
  followUpAt?: Date | null
) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const dataToUpdate: any = { status };
    if (callNotes !== undefined) dataToUpdate.callNotes = callNotes;
    if (followUpAt !== undefined) dataToUpdate.followUpAt = followUpAt;

    const updatedLead = await prisma.lead.update({
      where: {
        id: leadId,
        ...(user.role === "CLIENT" && user.websiteId ? { websiteId: user.websiteId } : {}),
      },
      data: dataToUpdate,
      select: LEAD_SELECT_FIELDS,
    });

    invalidateLeadCaches();
    return { success: true, lead: JSON.parse(JSON.stringify(updatedLead)) };
  } catch (error) {
    console.error("Error logging call:", error);
    return { success: false, error: "Failed to log call" };
  }
}

export async function updateLeadFollowup(
  leadId: string,
  followUpAt: Date | null,
  status?: string
) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const data: Record<string, any> = { followUpAt };
    if (status !== undefined) {
      data.status = status;
    }

    const updatedLead = await prisma.lead.update({
      where: {
        id: leadId,
        ...(user.role === "CLIENT" && user.websiteId ? { websiteId: user.websiteId } : {}),
      },
      data,
    });

    invalidateLeadCaches();
    return { success: true, lead: JSON.parse(JSON.stringify(updatedLead)) };
  } catch (error) {
    console.error("Error updating followup date:", error);
    return { success: false, error: "Failed to update followup date" };
  }
}

export async function resendLeadAdminEmail(
  leadId: string
): Promise<AdminAlertDispatchResult & { leadName?: string; websiteName?: string }> {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, recipients: [], error: "Unauthorized" };

    const target = await prisma.lead.findFirst({
      where: {
        id: leadId,
        ...(user.role === "CLIENT" && user.websiteId ? { websiteId: user.websiteId } : {}),
      },
      select: { id: true },
    });

    if (!target) {
      return { success: false, recipients: [], error: "Lead not found or access denied" };
    }

    const result = await sendLeadAdminAlertById(target.id, { ignoreEnabledFlag: true });
    if (result.success) {
      invalidateLeadCaches();
    }

    return result;
  } catch (error) {
    console.error("Error resending lead admin alert email:", error);
    return { success: false, recipients: [], error: "Failed to resend lead alert email" };
  }
}
