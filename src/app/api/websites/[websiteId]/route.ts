import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getAuthenticatedUser } from "@/lib/auth";
import { mergeWebsiteConfigJson, unpackWebsiteConfig } from "@/lib/websiteSecurity";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ websiteId: string }> }
) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { websiteId } = await params;

    // Restrict CLIENT users to only updating their assigned websiteId
    if (user.role === "CLIENT" && user.websiteId !== websiteId) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();

    const data: any = {};
    if (body.name !== undefined) data.name = body.name;
    if (
      body.logoUrl !== undefined &&
      !(typeof body.logoUrl === "string" && body.logoUrl.startsWith("/api/settings/client-badge"))
    ) {
      data.logoUrl = body.logoUrl;
    }
    if (body.adminPhone !== undefined) data.adminPhone = body.adminPhone;
    if (body.adminEmail !== undefined) data.adminEmail = body.adminEmail;
    if (body.smsAlertsEnabled !== undefined) data.smsAlertsEnabled = body.smsAlertsEnabled;
    if (body.emailAlertsEnabled !== undefined) data.emailAlertsEnabled = body.emailAlertsEnabled;
    if (body.customerAutoReplyEnabled !== undefined) {
      data.customerAutoReplyEnabled = body.customerAutoReplyEnabled;
    }
    if (body.customerEmailSubject !== undefined) data.customerEmailSubject = body.customerEmailSubject;
    if (body.customerEmailMessage !== undefined) data.customerEmailMessage = body.customerEmailMessage;
    if (body.customerSupportPhone !== undefined) data.customerSupportPhone = body.customerSupportPhone;
    if (body.customerWorkingHours !== undefined) data.customerWorkingHours = body.customerWorkingHours;

    // Merge any Admin Email or Security/CAPTCHA/Blocklist updates into existing apiKey JSON safely
    const currentSite = await prisma.website.findUnique({
      where: { id: websiteId },
      select: { apiKey: true },
    });

    const mergedConfigJson = mergeWebsiteConfigJson(currentSite?.apiKey, body);
    if (mergedConfigJson !== undefined) {
      data.apiKey = mergedConfigJson;
    } else if (body.apiKey !== undefined && typeof body.apiKey === "string") {
      data.apiKey = body.apiKey;
    }

    const updatedWebsite = await prisma.website.update({
      where: { id: websiteId },
      data,
    });

    try {
      const { revalidateTag } = await import("next/cache");
      (revalidateTag as any)("websites_list", { expire: 0 });
      (revalidateTag as any)("websites_stats", { expire: 0 });
    } catch {}

    return NextResponse.json({
      success: true,
      website: unpackWebsiteConfig(updatedWebsite),
    });
  } catch (error) {
    console.error("Error updating website:", error);
    return NextResponse.json(
      { success: false, error: "Internal Server Error" },
      { status: 500 }
    );
  }
}
