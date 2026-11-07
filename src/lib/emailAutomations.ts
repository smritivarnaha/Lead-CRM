import prisma from "@/lib/prisma";
import { escapeHtml, sanitizePlainHeader, isExistingLeadSpam } from "@/lib/spamProtection";

export async function processEmailAutomations(lead: any, trigger: string, newStatus?: string) {
  try {
    // Safety guard: never send automated emails to spam/bot leads
    if (isExistingLeadSpam(lead)) {
      console.warn("[AUTOMATIONS] Blocked automated email for suspected spam lead:", lead?.id);
      return;
    }

    // Check if automations are globally enabled for this workspace
    const workspace = await prisma.workspace.findUnique({
      where: { id: lead.workspaceId },
    });

    if (!workspace || !workspace.emailAutomationsEnabled) {
      return;
    }

    if (!workspace.emailProvider || workspace.emailProvider !== "RESEND" || !workspace.emailApiKey) {
      console.warn("[AUTOMATIONS] Resend is not configured for workspace", workspace.id);
      return;
    }

    // Find active automations for this trigger
    const automations = await prisma.emailAutomation.findMany({
      where: {
        workspaceId: lead.workspaceId,
        isActive: true,
        trigger: trigger,
        ...(newStatus ? { statusValue: newStatus } : {}),
      },
      include: { template: true },
    });

    if (!automations || automations.length === 0) {
      return;
    }

    const safeNameText = sanitizePlainHeader(lead.fullName || "", 80);
    const safeEmailText = sanitizePlainHeader(lead.email || "", 120);
    const safeSourceText = sanitizePlainHeader(lead.source || "Website", 80);

    const safeNameHtml = escapeHtml(safeNameText);
    const safeEmailHtml = escapeHtml(safeEmailText);
    const safeSourceHtml = escapeHtml(safeSourceText);
    const safeCompanyHtml = escapeHtml(workspace.name || "Our Company");

    // Process each automation
    for (const automation of automations) {
      if (!automation.template) continue;

      const { template } = automation;

      // Replace variables in subject (plain text) and body (strictly HTML-escaped)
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

      const footer = `<br/><br/><hr style="border:0;border-top:1px solid #eee;"/><p style="font-size:11px;color:#888;text-align:center;">You are receiving this email because you recently contacted us. <a href="#">Unsubscribe</a><br/><br/><span style="text-transform:uppercase;letter-spacing:0.5px;">Lead Automation CRM Developed By Rankved Healthcare Martech</span></p>`;
      const finalHtmlBody = rawBody + footer;

      const fromStr = workspace.fromEmailName
        ? `${sanitizePlainHeader(workspace.fromEmailName, 80)} <${workspace.fromEmailAddress || "onboarding@resend.dev"}>`
        : workspace.fromEmailAddress || "onboarding@resend.dev";

      if (automation.delayMinutes === 0) {
        if (lead.email) {
          const emailRes = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${workspace.emailApiKey.trim()}`,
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
            console.error("[AUTOMATION EMAIL FAILED]", await emailRes.json());
          } else {
            const resendData = await emailRes.json();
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
          }
        }
      } else {
        if (lead.email) {
          const scheduledFor = new Date(Date.now() + automation.delayMinutes * 60000);
          await prisma.emailQueue.create({
            data: {
              automationId: automation.id,
              templateId: template.id,
              leadId: lead.id,
              workspaceId: workspace.id,
              scheduledFor: scheduledFor,
              status: "PENDING",
            },
          });
          console.log(
            `[AUTOMATION] Queued email with delay ${automation.delayMinutes} mins. Scheduled for ${scheduledFor.toISOString()}`
          );
        }
      }
    }
  } catch (error) {
    console.error("[AUTOMATION ERROR]", error);
  }
}
