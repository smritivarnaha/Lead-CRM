import { getDeduplicatedFields } from "@/lib/fieldDeduplication";

const IST_DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

export interface ShareableLead {
  id?: string;
  fullName?: string | null;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  state?: string | null;
  message?: string | null;
  source?: string | null;
  pageUrl?: string | null;
  rawFields?: string | Record<string, any> | null;
  createdAt?: string | Date | null;
  website?: {
    id?: string;
    name?: string | null;
    domain?: string | null;
    adminPhone?: string | null;
  } | null;
}

export function normalizeWhatsAppTargetPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const firstPhone = String(phone).split(/[,;/]+/)[0]?.trim() || "";
  let digits = firstPhone.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  if (digits.length === 10) {
    digits = `91${digits}`;
  }
  if (digits.length < 10 || digits.length > 15) {
    return null;
  }
  return digits;
}

export function formatLeadShareMessage(lead: ShareableLead): string {
  const siteName = lead.website?.name || lead.source || "Website";
  const fullName = (lead.fullName || "Unknown").trim();

  const { customFieldsOnly, technicalFields } = getDeduplicatedFields(lead.rawFields, {
    fullName: lead.fullName,
    phone: lead.phone,
    email: lead.email,
    message: lead.message,
    city: lead.city,
    state: lead.state,
  });

  const fallbackPageUrl = technicalFields.find((f) =>
    ["pageurl", "page_url", "source_page", "source_url"].includes(f.key.toLowerCase())
  )?.value;
  const resolvedPageUrl = lead.pageUrl || fallbackPageUrl || null;
  const location = [lead.city, lead.state].filter(Boolean).join(", ");

  const lines: string[] = [];
  lines.push(`🔔 *New Lead Enquiry — ${siteName}*`);
  lines.push("");
  lines.push(`👤 *Name:* ${fullName}`);

  if (lead.phone) {
    lines.push(`📞 *Phone:* ${lead.phone.trim()}`);
  }
  if (lead.email) {
    lines.push(`📧 *Email:* ${lead.email.trim()}`);
  }
  if (location) {
    lines.push(`📍 *Location:* ${location}`);
  }
  if (lead.message && lead.message.trim()) {
    lines.push(`📝 *Enquiry:* ${lead.message.trim()}`);
  }

  for (const field of customFieldsOnly) {
    if (field.value && field.value.trim()) {
      lines.push(`• *${field.label}:* ${field.value.trim()}`);
    }
  }

  if (resolvedPageUrl && resolvedPageUrl !== "—") {
    lines.push(`🌐 *Source:* ${resolvedPageUrl.trim()}`);
  }

  if (lead.createdAt) {
    try {
      const dt = new Date(lead.createdAt);
      if (!Number.isNaN(dt.getTime())) {
        const formatted = IST_DATE_TIME_FORMATTER.format(dt);
        lines.push(`🕒 *Received:* ${formatted} IST`);
      }
    } catch {}
  }

  lines.push("");
  lines.push(`_Shared via Rankved Lead CRM_`);

  return lines.join("\n");
}

/**
 * Builds a WhatsApp share URL (`https://wa.me/?text=...` to choose any contact/group,
 * or `https://wa.me/<digits>?text=...` when a specific recipient phone is provided).
 */
export function buildLeadWhatsAppShareUrl(
  lead: ShareableLead,
  targetPhone?: string | null
): string {
  const message = formatLeadShareMessage(lead);
  const encoded = encodeURIComponent(message);
  const normalizedTarget = normalizeWhatsAppTargetPhone(targetPhone);

  if (normalizedTarget) {
    return `https://wa.me/${normalizedTarget}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}
