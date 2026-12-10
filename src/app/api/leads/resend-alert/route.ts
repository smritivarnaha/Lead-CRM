import crypto from "crypto";
import { NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import prisma from "@/lib/prisma";
import { getAuthenticatedUser } from "@/lib/auth";
import { parseRecipientEmails, sendLeadAdminAlertById } from "@/lib/adminAlertEmail";
import { mergeWebsiteConfigJson, unpackWebsiteConfig } from "@/lib/websiteSecurity";

export const dynamic = "force-dynamic";

function verifyAdminBearerToken(authHeader: string | null): boolean {
  const configuredSecret = process.env.CRM_ADMIN_API_TOKEN;
  if (!configuredSecret || configuredSecret.trim().length < 32) {
    return false;
  }
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }
  const provided = authHeader.slice("Bearer ".length).trim();
  const expected = configuredSecret.trim();
  if (provided.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get("authorization");
    const isBearerAuthorized = verifyAdminBearerToken(authHeader);

    let sessionUser: any = null;
    if (!isBearerAuthorized) {
      sessionUser = await getAuthenticatedUser();
      if (!sessionUser) {
        return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
      }
    }

    const body = await req.json().catch(() => ({}));
    const {
      leadId,
      queryName,
      websiteId,
      deleteLeadIds,
      securityUpdates,
      dryRun = false,
      overrideRecipients,
    } = body as {
      leadId?: string;
      queryName?: string;
      websiteId?: string;
      deleteLeadIds?: string[];
      securityUpdates?: Record<string, any>;
      dryRun?: boolean;
      overrideRecipients?: string;
    };

    if (websiteId && securityUpdates && typeof securityUpdates === "object") {
      if (sessionUser?.role === "CLIENT" && sessionUser?.websiteId !== websiteId) {
        return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
      }
      const currentSite = await prisma.website.findUnique({
        where: { id: websiteId },
        select: { apiKey: true },
      });
      if (!currentSite) {
        return NextResponse.json({ success: false, error: "Website not found" }, { status: 404 });
      }
      const merged = mergeWebsiteConfigJson(currentSite.apiKey, securityUpdates);
      const updated = await prisma.website.update({
        where: { id: websiteId },
        data: merged !== undefined ? { apiKey: merged } : {},
      });
      try {
        (revalidateTag as any)("websites_list", { expire: 0 });
        (revalidateTag as any)("websites_stats", { expire: 0 });
      } catch {}
      return NextResponse.json({
        success: true,
        website: unpackWebsiteConfig(updated),
      });
    }

    if (Array.isArray(deleteLeadIds) && deleteLeadIds.length > 0) {
      const clientFilter =
        sessionUser?.role === "CLIENT" && sessionUser?.websiteId
          ? { websiteId: sessionUser.websiteId }
          : {};

      const authorized = await prisma.lead.findMany({
        where: {
          id: { in: deleteLeadIds },
          ...clientFilter,
        },
        select: { id: true },
      });
      const ids = authorized.map((l) => l.id);

      let deletedCount = 0;
      if (ids.length > 0) {
        const [, , , deleted] = await prisma.$transaction([
          prisma.note.deleteMany({ where: { leadId: { in: ids } } }),
          prisma.emailRecipient.deleteMany({ where: { leadId: { in: ids } } }),
          prisma.emailQueue.deleteMany({ where: { leadId: { in: ids } } }),
          prisma.lead.deleteMany({ where: { id: { in: ids } } }),
        ]);
        deletedCount = deleted.count;

        try {
          (revalidateTag as any)("leads_cache", { expire: 0 });
          (revalidateTag as any)("websites_stats", { expire: 0 });
          (revalidateTag as any)("activity_cache", { expire: 0 });
          revalidatePath("/", "layout");
        } catch {}
      }

      return NextResponse.json({
        success: true,
        deletedCount,
        deletedIds: ids,
      });
    }

    if (dryRun) {
      if (!leadId && !queryName && !websiteId) {
        return NextResponse.json(
          { success: false, error: "Provide leadId, queryName, or websiteId for dryRun lookup." },
          { status: 400 }
        );
      }

      const clientWebsiteFilter =
        sessionUser?.role === "CLIENT" && sessionUser?.websiteId
          ? { websiteId: sessionUser.websiteId }
          : websiteId
          ? { websiteId }
          : {};

      const matches = await prisma.lead.findMany({
        where: {
          ...clientWebsiteFilter,
          ...(leadId
            ? { id: leadId }
            : queryName
            ? { fullName: { contains: String(queryName).trim(), mode: "insensitive" } }
            : {}),
        },
        orderBy: { createdAt: "desc" },
        take: 40,
        include: {
          website: {
            include: {
              users: { select: { email: true, role: true } },
            },
          },
          workspace: {
            select: {
              id: true,
              name: true,
              adminEmail: true,
              emailAlertsEnabled: true,
              emailProvider: true,
              fromEmailAddress: true,
              fromEmailName: true,
              emailApiKey: true,
            },
          },
        },
      });

      return NextResponse.json({
        success: true,
        dryRun: true,
        count: matches.length,
        leads: matches.map((l) => ({
          id: l.id,
          fullName: l.fullName,
          phone: l.phone,
          email: l.email,
          city: l.city,
          state: l.state,
          message: l.message,
          source: l.source,
          pageUrl: l.pageUrl,
          ipAddress: l.ipAddress,
          createdAt: l.createdAt,
          emailSent: l.emailSent,
          smsSent: l.smsSent,
          websiteId: l.websiteId,
          websiteName: l.website?.name,
          websiteDomain: l.website?.domain,
          websiteAdminEmail: l.website?.adminEmail,
          websiteEmailAlertsEnabled: l.website?.emailAlertsEnabled,
          websiteUsers: l.website?.users || [],
          workspaceAdminEmail: l.workspace?.adminEmail,
          resolvedRecipients: parseRecipientEmails(
            overrideRecipients || l.website?.adminEmail || l.workspace?.adminEmail
          ),
          resendConfigured: Boolean(
            l.workspace?.emailProvider === "RESEND" && l.workspace?.emailApiKey
          ),
          fromEmailAddress: l.workspace?.fromEmailAddress,
          fromEmailName: l.workspace?.fromEmailName,
        })),
      });
    }

    if (!leadId) {
      return NextResponse.json(
        { success: false, error: "leadId is required to resend alert email." },
        { status: 400 }
      );
    }

    if (sessionUser?.role === "CLIENT" && sessionUser?.websiteId) {
      const allowed = await prisma.lead.findFirst({
        where: { id: leadId, websiteId: sessionUser.websiteId },
        select: { id: true },
      });
      if (!allowed) {
        return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
      }
    }

    const result = await sendLeadAdminAlertById(leadId, {
      ignoreEnabledFlag: true,
      overrideRecipients: overrideRecipients || null,
    });

    if (result.success) {
      try {
        (revalidateTag as any)("leads_cache", { expire: 0 });
        (revalidateTag as any)("websites_stats", { expire: 0 });
        (revalidateTag as any)("activity_cache", { expire: 0 });
        revalidatePath("/", "layout");
      } catch {}
    }

    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  } catch (error: any) {
    console.error("[RESEND LEAD ALERT API ERROR]", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Internal Server Error" },
      { status: 500 }
    );
  }
}
