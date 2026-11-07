import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { escapeHtml, sanitizePlainHeader, isExistingLeadSpam } from "@/lib/spamProtection";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    // 1. Fetch pending queue items that are due
    const pendingItems = await prisma.emailQueue.findMany({
      where: {
        status: "PENDING",
        scheduledFor: { lte: new Date() },
      },
      include: {
        template: true,
        lead: true,
        workspace: true,
      },
      take: 50, // process in batches
    });

    if (pendingItems.length === 0) {
      return NextResponse.json({ success: true, message: "No pending items" });
    }

    const processed = [];

    // 2. Process each item
    for (const item of pendingItems) {
      if (
        !item.lead.email ||
        !item.workspace.emailApiKey ||
        item.workspace.emailProvider !== "RESEND" ||
        isExistingLeadSpam(item.lead)
      ) {
        await prisma.emailQueue.update({
          where: { id: item.id },
          data: { status: "FAILED" },
        });
        continue;
      }

      const { template, lead, workspace } = item;

      const safeNameText = sanitizePlainHeader(lead.fullName || "", 80);
      const safeEmailText = sanitizePlainHeader(lead.email || "", 120);
      const safeSourceText = sanitizePlainHeader(lead.source || "Website", 80);

      const safeNameHtml = escapeHtml(safeNameText);
      const safeEmailHtml = escapeHtml(safeEmailText);
      const safeSourceHtml = escapeHtml(safeSourceText);
      const safeCompanyHtml = escapeHtml(workspace.name || "Our Company");

      // Replace variables safely
      const subject = sanitizePlainHeader(
        template.subject
          .replace(/{{name}}/g, safeNameText)
          .replace(/{{email}}/g, safeEmailText)
          .replace(/{{source}}/g, safeSourceText)
          .replace(/{{company}}/g, workspace.name || "Our Company"),
        180
      );

      const rawBody = template.bodyHtml
        .replace(/{{name}}/g, safeNameHtml)
        .replace(/{{email}}/g, safeEmailHtml)
        .replace(/{{source}}/g, safeSourceHtml)
        .replace(/{{company}}/g, safeCompanyHtml);

      const footer = `<br/><br/><hr style="border:0;border-top:1px solid #eee;"/><p style="font-size:11px;color:#888;">You are receiving this email because you recently contacted us. <a href="#">Unsubscribe</a></p>`;
      const finalHtmlBody = rawBody + footer;

      const fromStr = workspace.fromEmailName
        ? `${sanitizePlainHeader(workspace.fromEmailName, 80)} <${workspace.fromEmailAddress || "onboarding@resend.dev"}>`
        : workspace.fromEmailAddress || "onboarding@resend.dev";

      try {
        const emailRes = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${(workspace.emailApiKey || "").trim()}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: fromStr,
            to: [lead.email],
            subject: subject,
            html: finalHtmlBody,
          }),
        });

        if (!emailRes.ok) {
          throw new Error("Resend API failed");
        }

        const resendData = await emailRes.json();

        // Mark queue item as sent
        await prisma.emailQueue.update({
          where: { id: item.id },
          data: { status: "SENT" },
        });

        // Log campaign
        const campaign = await prisma.emailCampaign.create({
          data: {
            subject,
            body: finalHtmlBody,
            status: "SENT",
            sentAt: new Date(),
            workspaceId: workspace.id,
          },
        });

        await prisma.emailRecipient.create({
          data: {
            emailCampaignId: campaign.id,
            leadId: lead.id,
            status: "SENT",
            sentAt: new Date(),
            resendId: resendData.id || null,
          },
        });

        processed.push(item.id);
      } catch {
        await prisma.emailQueue.update({
          where: { id: item.id },
          data: { status: "FAILED" },
        });
      }
    }

    return NextResponse.json({ success: true, processedCount: processed.length });
  } catch (error) {
    console.error("[CRON ERROR]", error);
    return NextResponse.json({ success: false, error: "Internal Server Error" }, { status: 500 });
  }
}
