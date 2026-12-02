import prisma from "@/lib/prisma";
import { generateEmailHtml, EmailTheme } from "@/lib/emailTemplates";
import { getDeduplicatedFields } from "@/lib/fieldDeduplication";
import {
  escapeHtml,
  sanitizePlainHeader,
  sanitizeHttpUrl,
  isExistingLeadSpam,
} from "@/lib/spamProtection";

export interface AdminAlertDispatchResult {
  success: boolean;
  recipients: string[];
  resendId?: string | null;
  subject?: string;
  error?: string;
  details?: any;
}

export function parseRecipientEmails(raw?: string | null): string[] {
  if (!raw || typeof raw !== "string") return [];
  const seen = new Set<string>();
  const valid: string[] = [];

  for (const part of raw.split(/[,;\r\n]+/)) {
    const email = part.trim();
    if (!email) continue;
    if (!/^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(email)) {
      continue;
    }
    const lower = email.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      valid.push(email);
    }
  }

  return valid;
}

export async function dispatchAdminAlertEmail({
  lead,
  website,
  workspace,
  ignoreEnabledFlag = false,
  overrideRecipients,
}: {
  lead: {
    id?: string;
    fullName: string;
    email?: string | null;
    phone?: string | null;
    city?: string | null;
    state?: string | null;
    message?: string | null;
    source?: string | null;
    pageUrl?: string | null;
    ipAddress?: string | null;
    rawFields?: string | Record<string, any> | null;
    createdAt?: Date | string | null;
  };
  website: {
    id: string;
    name?: string | null;
    domain?: string | null;
    adminEmail?: string | null;
    emailAlertsEnabled?: boolean | null;
    apiKey?: string | null;
  };
  workspace: {
    id: string;
    name?: string | null;
    emailProvider?: string | null;
    emailApiKey?: string | null;
    fromEmailAddress?: string | null;
    fromEmailName?: string | null;
    adminEmail?: string | null;
    emailAlertTemplate?: string | null;
    emailDesignTheme?: string | null;
  } | null;
  ignoreEnabledFlag?: boolean;
  overrideRecipients?: string | null;
}): Promise<AdminAlertDispatchResult> {
  if (isExistingLeadSpam(lead)) {
    return {
      success: false,
      recipients: [],
      error: "Lead was flagged as suspected bot/spam and blocked from email dispatch.",
    };
  }

  if (!ignoreEnabledFlag && website.emailAlertsEnabled === false) {
    return {
      success: false,
      recipients: [],
      error: "Instant email alerts are paused for this website profile.",
    };
  }

  const recipients = parseRecipientEmails(
    overrideRecipients || website.adminEmail || workspace?.adminEmail
  );

  if (recipients.length === 0) {
    return {
      success: false,
      recipients: [],
      error:
        "No valid recipient email address is configured in Settings for this website profile.",
    };
  }

  if (!workspace || workspace.emailProvider !== "RESEND" || !workspace.emailApiKey) {
    return {
      success: false,
      recipients,
      error: "Resend email provider or API key is missing in Workspace Settings.",
    };
  }

  const fullName = sanitizePlainHeader(lead.fullName || "Unknown", 80) || "Unknown";
  const email = lead.email || null;
  const phone = lead.phone || null;
  const city = lead.city || null;
  const state = lead.state || null;
  const message = lead.message || null;
  const source = lead.source || "Website Form";

  const { allDeduplicatedFields, technicalFields } = getDeduplicatedFields(lead.rawFields, {
    fullName,
    phone,
    email,
    message,
    city,
    state,
  });

  const fallbackIp = technicalFields.find((f) =>
    ["ipaddress", "ip_address", "ip", "client_ip"].includes(f.key.toLowerCase())
  )?.value;
  const fallbackPageUrl = technicalFields.find((f) =>
    ["pageurl", "page_url", "source_page", "source_url"].includes(f.key.toLowerCase())
  )?.value;

  const resolvedIp = lead.ipAddress || fallbackIp || null;
  const resolvedPageUrl = lead.pageUrl || fallbackPageUrl || null;

  const fromStr = workspace.fromEmailName
    ? `${sanitizePlainHeader(workspace.fromEmailName, 80)} <${
        workspace.fromEmailAddress || "onboarding@resend.dev"
      }>`
    : workspace.fromEmailAddress || "onboarding@resend.dev";

  const siteName = website.name || "Website";
  const siteDomain = website.domain || siteName;

  let noticeText = `This verified lead was received from your website ${siteName} (${siteDomain}) via Rankved Healthcare Martech.`;
  let messageBody = `You have received a new hot lead on ${siteName}!\n\nReview the contact details below and connect immediately.`;
  let ctaLabel = `Open Lead in CRM`;
  let ctaUrl = resolvedPageUrl || "https://crm.rankved.com";
  let subjectTemplate = `🔔 New Lead: {{name}} - {{company}}`;

  const rawConfig = website.apiKey;
  if (rawConfig && typeof rawConfig === "string" && rawConfig.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(rawConfig);
      if (parsed.subject || parsed.adminEmailSubject) {
        subjectTemplate = parsed.subject || parsed.adminEmailSubject;
      }
      if (parsed.notice || parsed.adminEmailSourceNote) {
        noticeText = (parsed.notice || parsed.adminEmailSourceNote)
          .replace(/{{company}}/g, siteName)
          .replace(/{{website}}/g, siteName)
          .replace(/{{domain}}/g, siteDomain)
          .replace(/{{source}}/g, source)
          .replace(/{{url}}/g, resolvedPageUrl || siteName);
      }
      if (parsed.message || parsed.adminEmailMessage) {
        messageBody = (parsed.message || parsed.adminEmailMessage)
          .replace(/{{company}}/g, siteName)
          .replace(/{{website}}/g, siteName)
          .replace(/{{domain}}/g, siteDomain)
          .replace(/{{source}}/g, source)
          .replace(/{{name}}/g, fullName);
      }
      if (parsed.cta || parsed.adminEmailCtaLabel) {
        ctaLabel = parsed.cta || parsed.adminEmailCtaLabel;
      }
      if (parsed.ctaUrl || parsed.adminEmailCtaUrl) {
        ctaUrl = parsed.ctaUrl || parsed.adminEmailCtaUrl;
      }
    } catch {
      messageBody = rawConfig;
    }
  } else if (workspace.emailAlertTemplate) {
    messageBody = workspace.emailAlertTemplate;
  }

  let receivedAtFormatted = "";
  if (lead.createdAt) {
    try {
      const dt = new Date(lead.createdAt);
      if (!Number.isNaN(dt.getTime())) {
        receivedAtFormatted =
          dt.toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
          }) + " IST";
      }
    } catch {}
  }

  const safeIpHtml = escapeHtml(resolvedIp || "Unknown");
  const safePageUrlHref = sanitizeHttpUrl(resolvedPageUrl, "#");
  const safePageUrlText = escapeHtml(resolvedPageUrl || "Direct (Hidden)");

  const systemFieldsHtml = `
  <div style="margin-top: 16px; padding-top: 12px; border-top: 1px dashed rgba(229, 231, 235, 0.8);">
    ${
      receivedAtFormatted
        ? `<div style="margin-bottom: 6px;">
      <span style="font-size: 11px; text-transform: uppercase; color: #9ca3af; font-weight: 700; letter-spacing: 0.05em;">Received At:</span> 
      <span style="font-size: 12px; color: #4b5563; font-weight: 600;">${escapeHtml(receivedAtFormatted)}</span>
    </div>`
        : ""
    }
    <div style="margin-bottom: 6px;">
      <span style="font-size: 11px; text-transform: uppercase; color: #9ca3af; font-weight: 700; letter-spacing: 0.05em;">IP Address:</span> 
      <span style="font-size: 12px; color: #6b7280; font-family: monospace;">${safeIpHtml}</span>
    </div>
    <div>
      <span style="font-size: 11px; text-transform: uppercase; color: #9ca3af; font-weight: 700; letter-spacing: 0.05em;">Source URL:</span> 
      <a href="${safePageUrlHref}" style="font-size: 12px; color: #6366f1; word-break: break-all; text-decoration: none;">${safePageUrlText}</a>
    </div>
  </div>`;

  const allFieldsHtml = `
<div style="background: rgba(243, 244, 246, 0.7); border: 1px solid rgba(229, 231, 235, 1); border-radius: 8px; padding: 16px; margin-top: 20px;">
  ${allDeduplicatedFields
    .map(
      (f) => `
    <div style="margin-bottom: 14px; border-bottom: 1px solid rgba(229, 231, 235, 0.5); padding-bottom: 8px;">
      <div style="font-size: 11.5px; text-transform: uppercase; color: #6366f1; font-weight: 700; letter-spacing: 0.05em; margin-bottom: 4px;">${escapeHtml(f.label)}</div>
      <div style="font-size: 15px; font-weight: 500; margin: 0; word-break: break-word; color: #1f2937;">${escapeHtml(f.value)}</div>
    </div>
  `
    )
    .join("")}
  ${systemFieldsHtml}
</div>`;

  const rankvedHeaderHtml = `
<div style="text-align: center; padding-bottom: 16px; border-bottom: 1px solid #e2e8f0; margin-bottom: 20px;">
  <img src="https://rankved.com/wp-content/uploads/2025/04/Rankved-Logo-Official-Black.avif" alt="Rankved Healthcare Martech" style="height: 38px; max-width: 220px; object-fit: contain; margin-bottom: 6px; display: inline-block;" />
  <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; color: #6366f1; letter-spacing: 0.08em;">
    Lead Automation Engine · Rankved Healthcare Martech
  </div>
</div>`;

  const websiteNoticeHtml = `
<div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-left: 4px solid #16a34a; padding: 14px 16px; border-radius: 8px; margin-bottom: 20px;">
  <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; color: #15803d; letter-spacing: 0.05em; margin-bottom: 4px;">
    🌐 Verified Website Lead Source
  </div>
  <div style="font-size: 13.5px; color: #166534; line-height: 1.5; font-weight: 500;">
    ${escapeHtml(noticeText)}
  </div>
</div>`;

  const textBody = messageBody
    .replace(/{{name}}/g, fullName)
    .replace(/{{email}}/g, email || "N/A")
    .replace(/{{phone}}/g, phone || "N/A")
    .replace(/{{message}}/g, message || "N/A")
    .replace(/{{company}}/g, siteName)
    .replace(/{{website}}/g, siteName)
    .replace(/{{domain}}/g, siteDomain)
    .replace(/{{source}}/g, source)
    .replace(/{{url}}/g, resolvedPageUrl || "N/A")
    .replace(/{{ip}}/g, resolvedIp || "Unknown");

  const ALL_FIELDS_TOKEN = "___RANKVED_ALL_FIELDS_BLOCK___";
  const tokenizedText = textBody.replace(/{{all_fields}}/g, ALL_FIELDS_TOKEN);
  const safeHtmlBody = escapeHtml(tokenizedText).replace(/\n/g, "<br />");

  const ctaButtonHtml = `
<div style="text-align: center; margin-top: 24px; margin-bottom: 20px;">
  <a href="${sanitizeHttpUrl(ctaUrl, "https://crm.rankved.com")}" style="background: #1A1523; color: #ffffff; padding: 12px 28px; border-radius: 8px; font-weight: 700; font-size: 13.5px; text-decoration: none; display: inline-block;">
    ${escapeHtml(ctaLabel)} ↗
  </a>
</div>`;

  let finalContentHtml = `${rankvedHeaderHtml}${websiteNoticeHtml}<div style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 14px 16px; border-radius: 8px; margin-bottom: 16px; color: #1e293b; font-size: 14px; line-height: 1.6;">${safeHtmlBody}</div>`;

  if (safeHtmlBody.includes(ALL_FIELDS_TOKEN)) {
    finalContentHtml = finalContentHtml.replace(new RegExp(ALL_FIELDS_TOKEN, "g"), allFieldsHtml);
  } else if (allDeduplicatedFields.length > 0) {
    finalContentHtml += allFieldsHtml;
  }

  finalContentHtml += ctaButtonHtml;

  const finalHtmlBody = generateEmailHtml(
    ((workspace.emailDesignTheme as EmailTheme) || "modern_minimal") as EmailTheme,
    `New Lead: ${escapeHtml(fullName)}`,
    finalContentHtml
  );

  const emailSubject = sanitizePlainHeader(
    subjectTemplate
      .replace(/{{name}}/g, fullName)
      .replace(/{{company}}/g, siteName)
      .replace(/{{website}}/g, siteName)
      .replace(/{{domain}}/g, siteDomain)
      .replace(/{{phone}}/g, phone || "N/A")
      .replace(/{{source}}/g, source),
    160
  );

  try {
    const emailRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${workspace.emailApiKey.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromStr,
        to: recipients,
        subject: emailSubject,
        html: finalHtmlBody,
      }),
    });

    const resData = await emailRes.json().catch(() => ({}));
    if (!emailRes.ok) {
      console.error("[ADMIN EMAIL ALERT FAILED]", resData);
      return {
        success: false,
        recipients,
        subject: emailSubject,
        error:
          resData?.message ||
          resData?.error ||
          `Resend API rejected the request (HTTP ${emailRes.status}).`,
        details: resData,
      };
    }

    return {
      success: true,
      recipients,
      resendId: resData?.id || null,
      subject: emailSubject,
    };
  } catch (err: any) {
    console.error("[ADMIN EMAIL ALERT ERROR]", err);
    return {
      success: false,
      recipients,
      subject: emailSubject,
      error: err?.message || "Unexpected network error while contacting Resend API.",
    };
  }
}

export async function sendLeadAdminAlertById(
  leadId: string,
  options?: { ignoreEnabledFlag?: boolean; overrideRecipients?: string | null }
): Promise<AdminAlertDispatchResult & { leadName?: string; websiteName?: string }> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    include: {
      website: true,
      workspace: true,
    },
  });

  if (!lead || !lead.website) {
    return {
      success: false,
      recipients: [],
      error: "Lead or associated website profile not found.",
    };
  }

  const result = await dispatchAdminAlertEmail({
    lead,
    website: lead.website,
    workspace: lead.workspace,
    ignoreEnabledFlag: options?.ignoreEnabledFlag ?? true,
    overrideRecipients: options?.overrideRecipients,
  });

  if (result.success) {
    await prisma.lead.update({
      where: { id: lead.id },
      data: { emailSent: true },
    });
  }

  return {
    ...result,
    leadName: lead.fullName,
    websiteName: lead.website.name,
  };
}
