import { NextResponse, after } from "next/server";
import { revalidateTag } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import prisma from "@/lib/prisma";
import { sendPushToAll } from "@/lib/push";
import { dispatchAdminAlertEmail } from "@/lib/adminAlertEmail";
import { processEmailAutomations } from "@/lib/emailAutomations";
import {
  flattenWebhookPayload,
  extractCanonicalLeadData,
  getDeduplicatedFields,
  normalizePhoneDigits,
} from "@/lib/fieldDeduplication";
import {
  analyzeLeadForSpam,
  escapeHtml,
  sanitizePlainHeader,
} from "@/lib/spamProtection";
import {
  appendBlockedDeviceFingerprint,
  isDeviceFingerprintBlocked,
  isIpBlockedByRules,
  parseWebsiteConfigJson,
  verifyServerSideCaptcha,
} from "@/lib/websiteSecurity";

export const dynamic = "force-dynamic";

// Fixed seed IDs — must match prisma/seed.ts
const WORKSPACE_ID = "mock_workspace_id";

// CORS headers — required for browser-based form submissions from external sites
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

// Handle CORS preflight requests
export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders });
}

// Also handle GET — some form plugins send a verification GET first
export async function GET() {
  return NextResponse.json(
    { success: true, message: "Webhook endpoint is active." },
    { headers: corsHeaders }
  );
}

// In-memory sliding window rate limiter (first line of defense against burst floods)
const ipRateLimitMap = new Map<string, { count: number; resetAt: number }>();

function isIpRateLimited(ip: string, maxRequests = 10, windowMs = 60000): boolean {
  if (!ip || ip === "unknown") return false;
  const now = Date.now();
  const record = ipRateLimitMap.get(ip);

  if (!record || now > record.resetAt) {
    ipRateLimitMap.set(ip, { count: 1, resetAt: now + windowMs });
    return false;
  }

  record.count += 1;
  return record.count > maxRequests;
}

function getSafeRedirectUrl(
  request: Request,
  body: Record<string, any>,
  contentType: string
): string | null {
  const explicitRedirect = body._redirect || body.redirect_url;
  if (typeof explicitRedirect === "string" && /^https?:\/\//i.test(explicitRedirect.trim())) {
    return explicitRedirect.trim();
  }

  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.includes("multipart/form-data")
  ) {
    const referer = request.headers.get("referer");
    if (referer && /^https?:\/\//i.test(referer.trim())) {
      const cleanRef = referer.trim();
      const separator = cleanRef.includes("?") ? "&" : "?";
      return `${cleanRef}${separator}lead_success=true`;
    }
  }

  return null;
}

function buildSilentDropResponse(
  request: Request,
  body: Record<string, any>,
  contentType: string
) {
  const redirectUrl = getSafeRedirectUrl(request, body, contentType);
  if (redirectUrl) {
    return NextResponse.redirect(redirectUrl, 302);
  }
  return NextResponse.json(
    { success: true, message: "Lead captured successfully" },
    { status: 200, headers: corsHeaders }
  );
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ websiteId: string }> }
) {
  try {
    // 0. Payload Size Guard (prevents memory exhaustion DOS attacks)
    const contentLength = parseInt(request.headers.get("content-length") || "0", 10);
    if (contentLength > 100 * 1024) {
      console.warn(`[WEBHOOK BLOCKED] Request payload too large (${contentLength} bytes).`);
      return NextResponse.json(
        { success: false, error: "Payload exceeds 100KB limit." },
        { status: 413, headers: corsHeaders }
      );
    }

    // 0. In-Memory Burst Rate Limiting Guard
    const clientIp =
      request.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
      request.headers.get("x-real-ip") ||
      "unknown";
    if (isIpRateLimited(clientIp, 25, 60000)) {
      console.warn(`[WEBHOOK RATE-LIMITED] IP ${clientIp} exceeded rate threshold.`);
      return NextResponse.json(
        { success: false, error: "Too many requests. Please wait a moment." },
        { status: 429, headers: corsHeaders }
      );
    }

    let { websiteId } = await params;

    // Parse body — support JSON, URL-encoded, and multipart/form-data
    let rawBody: Record<string, any> = {};
    const contentType = request.headers.get("content-type") || "";

    if (contentType.includes("application/json")) {
      try {
        rawBody = await request.json();
      } catch {
        rawBody = {};
      }
    } else if (
      contentType.includes("application/x-www-form-urlencoded") ||
      contentType.includes("multipart/form-data")
    ) {
      const formData = await request.formData();
      formData.forEach((value, key) => {
        // Ignore binary File uploads or empty File placeholders
        if (typeof value === "object" && value !== null && "arrayBuffer" in value) {
          const fileObj = value as File;
          if (fileObj.name) {
            rawBody[key] = fileObj.name;
          }
          return;
        }
        const strVal = String(value).trim();
        if (!strVal) return;

        const cleanKey = key.replace(/\[\]$/, "");
        if (rawBody[cleanKey] !== undefined) {
          rawBody[cleanKey] = `${rawBody[cleanKey]}, ${strVal}`;
        } else {
          rawBody[cleanKey] = strVal;
        }
      });
    } else {
      // Try JSON first, fall back to URLSearchParams
      try {
        const text = await request.text();
        if (text) {
          try {
            rawBody = JSON.parse(text);
          } catch {
            const paramsObj = new URLSearchParams(text);
            paramsObj.forEach((val, key) => {
              const cleanKey = key.replace(/\[\]$/, "");
              if (rawBody[cleanKey]) {
                rawBody[cleanKey] = `${rawBody[cleanKey]}, ${val}`;
              } else {
                rawBody[cleanKey] = val;
              }
            });
          }
        }
      } catch {
        rawBody = {};
      }
    }

    // Flatten nested structures (Elementor native webhooks, form_fields[...], nested JSON wrappers)
    const body = flattenWebhookPayload(rawBody);

    // ── Smart Canonical Field Extraction ────────────────────────────────
    const canonical = extractCanonicalLeadData(body);

    // ── Multi-Layer Lead Firewall (Honeypot + HTML/Link Injection + Bot Heuristics) ──
    const spamCheck = analyzeLeadForSpam(body, canonical);
    if (spamCheck.isSpam) {
      console.warn(
        `[WEBHOOK SPAM BLOCKED] Website: ${websiteId} | IP: ${clientIp} | Score: ${spamCheck.score} | Reason: ${spamCheck.reason}`
      );
      return buildSilentDropResponse(request, body, contentType);
    }

    // --- Automatic Website Detection by Domain ---
    if (websiteId === "auto") {
      const siteUrlOrDomain =
        body.site_url ||
        body.site_domain ||
        body.page_url ||
        body.pageUrl ||
        body.source_page ||
        body.source_url ||
        request.headers.get("referer") ||
        request.headers.get("origin");

      if (siteUrlOrDomain) {
        const cleanDomain = siteUrlOrDomain
          .toLowerCase()
          .replace(/^(https?:\/\/)?(www\.)?/, "") // remove protocol and www
          .split("/")[0] // remove path
          .split(":")[0] // remove port if any
          .trim();

        const detectedSite = await prisma.website.findFirst({
          where: {
            domain: {
              contains: cleanDomain,
              mode: "insensitive",
            },
          },
        });

        if (detectedSite) {
          websiteId = detectedSite.id;
          console.log(`[WEBHOOK AUTO-DETECT] Routed domain ${cleanDomain} to website ID: ${websiteId}`);
        } else {
          console.error(`[WEBHOOK AUTO-DETECT FAILED] Could not find website matching domain: ${cleanDomain}`);
          return NextResponse.json(
            {
              success: false,
              error: `Auto-detection failed: No website registered with domain matching ${cleanDomain}.`,
            },
            { status: 404, headers: corsHeaders }
          );
        }
      } else {
        console.error(`[WEBHOOK AUTO-DETECT FAILED] No site_url, referer, or origin found in request.`);
        return NextResponse.json(
          {
            success: false,
            error: "Auto-detection failed: No domain information found in the request.",
          },
          { status: 400, headers: corsHeaders }
        );
      }
    }

    const fullName = sanitizePlainHeader(canonical.fullName || "Unknown", 80) || "Unknown";
    const email = canonical.email;
    const phone = canonical.phone;
    const city = canonical.city ? sanitizePlainHeader(canonical.city, 80) : null;
    const state = canonical.state ? sanitizePlainHeader(canonical.state, 80) : null;
    const message = canonical.message;

    // Compute deduplicated fields early so we can also drop completely empty bot pings
    const { allDeduplicatedFields } = getDeduplicatedFields(body, {
      fullName,
      phone,
      email,
      message,
      city,
      state,
    });

    if (fullName === "Unknown" && !phone && !email && !message && allDeduplicatedFields.length === 0) {
      console.warn(`[WEBHOOK EMPTY PAYLOAD DROPPED] Website: ${websiteId} | IP: ${clientIp}`);
      return buildSilentDropResponse(request, body, contentType);
    }

    console.log(`[WEBHOOK RECEIVED] Website: ${websiteId}`, body);

    // Self-healing: ensure workspace exists (uses fixed seed ID)
    await prisma.workspace.upsert({
      where: { id: WORKSPACE_ID },
      create: { id: WORKSPACE_ID, name: "Default Workspace" },
      update: {},
    });

    // Ensure the website exists (use the ID from the URL)
    const existingSite = await prisma.website.findUnique({ where: { id: websiteId } });
    if (!existingSite) {
      return NextResponse.json(
        {
          success: false,
          error: `No website found with ID: ${websiteId}. Please check the webhook URL in your CRM.`,
        },
        { status: 404, headers: corsHeaders }
      );
    }

    const cleanStr = (val: any): string | null => {
      if (val === undefined || val === null || val === "") return null;
      if (typeof val === "object") {
        try {
          return Array.isArray(val) ? val.join(", ") : JSON.stringify(val);
        } catch {
          return String(val);
        }
      }
      const trimmed = String(val).trim();
      return trimmed.length > 0 ? trimmed : null;
    };

    const userAgent = request.headers.get("user-agent") || "";
    const isServerRelayIntegration =
      userAgent.includes("Google-Apps-Script") ||
      userAgent.includes("WordPress") ||
      userAgent.includes("Zapier") ||
      userAgent.includes("Make") ||
      userAgent.includes("Integromat") ||
      Boolean(body["_wpcf7"]);

    const ipAddress = cleanStr(
      body.ipAddress ||
        body.ip_address ||
        request.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
        request.headers.get("x-real-ip")
    );
    const deviceFp = cleanStr(
      body._device_fp || body.device_fp || body._client_uid || body.client_uid
    );
    const siteSecurityConfig = parseWebsiteConfigJson(existingSite.apiKey);

    const recordBlockedDeviceFp = async () => {
      if (!deviceFp) return;
      const updatedJson = appendBlockedDeviceFingerprint(existingSite.apiKey, deviceFp);
      if (updatedJson) {
        existingSite.apiKey = updatedJson;
        try {
          await prisma.website.update({
            where: { id: websiteId },
            data: { apiKey: updatedJson },
          });
        } catch {}
      }
    };

    // --- 1. Per-Website Blocked Device Fingerprint & Blocked IP / CIDR Subnet Shield ---
    if (!isServerRelayIntegration) {
      if (isDeviceFingerprintBlocked(deviceFp, siteSecurityConfig.blockedDeviceHashes)) {
        console.warn(
          `[WEBHOOK DEVICE BLOCKED] Blocked device fingerprint "${deviceFp}" on ${websiteId} (IP: ${ipAddress}).`
        );
        return buildSilentDropResponse(request, body, contentType);
      }

      const ipBlockCheck = isIpBlockedByRules(ipAddress, siteSecurityConfig.blockedIpsOrCidrs);
      if (ipBlockCheck.blocked) {
        console.warn(
          `[WEBHOOK SUBNET/IP BLOCKED] IP ${ipAddress} matched rule "${ipBlockCheck.matchedRule}" on ${websiteId}.`
        );
        await recordBlockedDeviceFp();
        return buildSilentDropResponse(request, body, contentType);
      }

      // --- 2. Optional Server-Side Google reCAPTCHA (v2/v3) & Cloudflare Turnstile Verification ---
      const captchaCheck = await verifyServerSideCaptcha({
        config: siteSecurityConfig,
        body,
        clientIp: ipAddress,
        isServerRelayIntegration,
      });
      if (!captchaCheck.allowed) {
        console.warn(
          `[WEBHOOK CAPTCHA BLOCKED] Website: ${websiteId} | IP: ${ipAddress} | Reason: ${captchaCheck.reason}`
        );
        return buildSilentDropResponse(request, body, contentType);
      }
    }

    // --- DB-Backed IP Flood & Multi-Lead Form-Stuffing Shield (Serverless-Safe) ---
    // Protects direct HTML / JS form endpoints from automated floods AND human multi-name form stuffing.
    if (
      !isServerRelayIntegration &&
      ipAddress &&
      ipAddress !== "unknown" &&
      ipAddress !== "127.0.0.1" &&
      ipAddress !== "::1"
    ) {
      const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000);

      const recentIpLeads = await prisma.lead.findMany({
        where: {
          websiteId,
          ipAddress,
          createdAt: { gte: twentyFourHoursAgo },
        },
        select: {
          id: true,
          fullName: true,
          phone: true,
          message: true,
          createdAt: true,
        },
      });

      const recent15mLeads = recentIpLeads.filter((l) => l.createdAt >= fifteenMinutesAgo);
      const isGenericPlaceholderMsg =
        !message ||
        ["appointment", "book appointment", "consultation", "test", "hi", "hello"].includes(
          message.trim().toLowerCase()
        );
      const prevHadGenericMsg = recent15mLeads.some(
        (l) =>
          !l.message ||
          ["appointment", "book appointment", "consultation", "test", "hi", "hello"].includes(
            l.message.trim().toLowerCase()
          )
      );

      // 1) Block if same IP already submitted >= 3 leads in 24h OR >= 2 leads in 15m
      // 2) Block immediately on 2nd lead in 15m if submitting back-to-back generic "Appointment" leads with different names
      if (
        recentIpLeads.length >= 3 ||
        recent15mLeads.length >= 2 ||
        (recent15mLeads.length >= 1 && isGenericPlaceholderMsg && prevHadGenericMsg)
      ) {
        console.warn(
          `[WEBHOOK IP STUFFING BLOCKED] IP ${ipAddress} submitted ${recent15mLeads.length} leads in 15m (${recentIpLeads.length} in 24h) for ${websiteId}. Silently dropping "${fullName}".`
        );
        await recordBlockedDeviceFp();
        return buildSilentDropResponse(request, body, contentType);
      }
    }

    // --- 30-Day Repeat Lead Deduplication & Alert Shield ---
    // Prevents repeat fake-lead stuffing (same phone, email, or full name + city within 30 days)
    // from creating duplicate CRM rows or firing duplicate client Email/SMS/Push alerts.
    const normalizedPhone10 = phone ? normalizePhoneDigits(phone) : "";
    const cleanEmailLower = email ? email.trim().toLowerCase() : "";
    const hasMultiWordName = fullName !== "Unknown" && fullName.trim().split(/\s+/).length >= 2;

    const repeatMatchConditions: any[] = [];
    if (normalizedPhone10.length >= 10) {
      repeatMatchConditions.push({ phone: { contains: normalizedPhone10 } });
    }
    if (cleanEmailLower) {
      repeatMatchConditions.push({ email: { equals: cleanEmailLower, mode: "insensitive" } });
    }
    if (hasMultiWordName && city) {
      repeatMatchConditions.push({
        AND: [
          { fullName: { equals: fullName, mode: "insensitive" } },
          { city: { equals: city, mode: "insensitive" } },
        ],
      });
    }

    if (repeatMatchConditions.length > 0) {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const existingRepeatLead = await prisma.lead.findFirst({
        where: {
          websiteId,
          createdAt: { gte: thirtyDaysAgo },
          OR: repeatMatchConditions,
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, fullName: true, message: true, createdAt: true },
      });

      if (existingRepeatLead) {
        console.warn(
          `[WEBHOOK 30D REPEAT DEDUPLICATED] Dropped repeat submission for website ${websiteId} (${fullName} / ${
            phone || email
          }) matching lead ${existingRepeatLead.id} from ${existingRepeatLead.createdAt.toISOString()}.`
        );

        // If a genuine patient returns days later with a real, detailed new medical note (not generic "Appointment"),
        // quietly log an internal note on their existing lead without creating a duplicate row or spamming client alerts.
        const sixtySecondsAgo = new Date(Date.now() - 60 * 1000);
        const trimmedNewMsg = (message || "").trim();
        const isDetailedNewMedicalNote =
          existingRepeatLead.createdAt < sixtySecondsAgo &&
          trimmedNewMsg.length >= 15 &&
          !["appointment", "book appointment", "consultation", "enquiry"].includes(
            trimmedNewMsg.toLowerCase()
          ) &&
          trimmedNewMsg.toLowerCase() !== (existingRepeatLead.message || "").trim().toLowerCase();

        if (isDetailedNewMedicalNote) {
          try {
            await prisma.note.create({
              data: {
                leadId: existingRepeatLead.id,
                authorName: "System (Repeat Form Note)",
                content: `Repeat form enquiry received: ${trimmedNewMsg}`,
              },
            });
          } catch {}
        } else if (
          existingRepeatLead.createdAt < sixtySecondsAgo &&
          (!trimmedNewMsg ||
            ["appointment", "book appointment", "consultation"].includes(
              trimmedNewMsg.toLowerCase()
            ))
        ) {
          // Repeat fake-lead stuffer re-using old names/phones days later with generic "Appointment":
          // automatically blacklist their hardware/browser device fingerprint!
          await recordBlockedDeviceFp();
        }

        const redirectUrl = getSafeRedirectUrl(request, body, contentType);
        if (redirectUrl) {
          return NextResponse.redirect(redirectUrl, 302);
        }

        return NextResponse.json(
          {
            success: true,
            message: "Lead captured successfully",
            leadId: existingRepeatLead.id,
            deduplicated: true,
          },
          { status: 200, headers: corsHeaders }
        );
      }
    }

    // Advanced Source Detection
    let detectedSource = "";

    if (
      userAgent.includes("Google-Apps-Script") ||
      body.source?.toLowerCase() === "google sheets" ||
      body.source?.toLowerCase() === "sheets"
    ) {
      detectedSource = "Google Sheets";
    } else if (userAgent.includes("WordPress") || body["_wpcf7"]) {
      detectedSource = body.source || "WordPress";
    } else if (userAgent.includes("Zapier")) {
      detectedSource = "Zapier";
    } else if (userAgent.includes("Make") || userAgent.includes("Integromat")) {
      detectedSource = "Make.com";
    } else {
      detectedSource =
        body.source ||
        body.source_portal ||
        body.form_name ||
        body.formName ||
        body.form_id ||
        "Website Form";
    }

    const source = cleanStr(detectedSource);
    const formName = cleanStr(body.form_name || body.formName || body.form_id);
    const utmSource = cleanStr(body.utm_source || body.utmSource);
    const utmMedium = cleanStr(body.utm_medium || body.utmMedium);
    const utmCampaign = cleanStr(body.utm_campaign || body.utmCampaign);
    const utmContent = cleanStr(body.utm_content || body.utmContent);
    const utmTerm = cleanStr(body.utm_term || body.utmTerm);

    const pageUrl = cleanStr(
      body.pageUrl ||
        body.page_url ||
        body.source_page ||
        body.source_url ||
        request.headers.get("referer")
    );
    const pageTitle = cleanStr(body.pageTitle || body.page_title || body.referer_title);

    // --- Smart Lead Routing ---
    let assignedToId: string | null = null;
    const allText = `${message || ""} ${JSON.stringify(body)}`.toLowerCase();

    let targetUserKeyword = null;
    if (allText.includes("orthodontic") || allText.includes("braces")) {
      targetUserKeyword = "Smith";
    } else if (allText.includes("general") || allText.includes("cleaning")) {
      targetUserKeyword = "Jones";
    }

    if (targetUserKeyword) {
      const targetUser = await prisma.user.findFirst({
        where: {
          workspaceId: WORKSPACE_ID,
          OR: [
            { lastName: { contains: targetUserKeyword, mode: "insensitive" } },
            { firstName: { contains: targetUserKeyword, mode: "insensitive" } },
          ],
        },
      });
      if (targetUser) {
        assignedToId = targetUser.id;
      }
    }

    // Strip bulky one-time CAPTCHA response tokens (~2KB each) before persisting rawFields
    const sanitizedRawBody: Record<string, any> = { ...body };
    for (const tokenKey of [
      "g-recaptcha-response",
      "g_recaptcha_response",
      "cf-turnstile-response",
      "cf_turnstile_response",
      "h-captcha-response",
      "h_captcha_response",
      "captchaToken",
      "recaptchaToken",
      "turnstileToken",
    ]) {
      delete sanitizedRawBody[tokenKey];
    }

    // Save lead to database with flattened & normalized rawFields
    const newLead = await prisma.lead.create({
      data: {
        fullName,
        email,
        phone,
        city,
        state,
        message,
        source,
        formName,
        utmSource,
        utmMedium,
        utmCampaign,
        utmContent,
        utmTerm,
        pageUrl,
        pageTitle,
        ipAddress,
        rawFields: JSON.stringify(sanitizedRawBody),
        status: "NEW",
        priority: "NORMAL",
        temperature: "WARM",
        websiteId,
        workspaceId: WORKSPACE_ID,
        assignedToId,
      },
    });

    try {
      (revalidateTag as any)("leads_cache", { expire: 0 });
      (revalidateTag as any)("websites_stats", { expire: 0 });
      (revalidateTag as any)("activity_cache", { expire: 0 });
    } catch {}

    const requestOrigin = new URL(request.url).origin;
    const leadPayload = JSON.parse(JSON.stringify(newLead));
    leadPayload.websiteName = existingSite.name;

    // Dispatch all external notifications (SMS, Email, Realtime, Web Push, Auto-Reply) asynchronously
    // after returning the fast HTTP response so form submissions return in ~80ms instead of 3-4s.
    after(async () => {
      try {
        let smsSent = false;
        let pushSent = false;
        let emailAlertSent = false;

        const workspace = await prisma.workspace.findUnique({
          where: { id: WORKSPACE_ID },
        });

        const targetPhone = existingSite.adminPhone || workspace?.adminPhone;
        const smsPromise = (async () => {
          if (existingSite.smsAlertsEnabled !== false && workspace?.fast2smsApiKey && targetPhone) {
            try {
              const allFieldsText = allDeduplicatedFields
                .map((f) => `${f.label}: ${f.value}`)
                .join("\n");

              const smsTemplate = workspace.smsTemplate || "🔥 New Lead: {{name}}\n\n{{all_fields}}";
              let smsMessage = smsTemplate
                .replace(/{{name}}/g, fullName)
                .replace(/{{source}}/g, source || "Website");

              if (smsMessage.includes("{{all_fields}}")) {
                smsMessage = smsMessage.replace(
                  /{{all_fields}}/g,
                  allFieldsText || "No additional fields"
                );
              } else if (allFieldsText) {
                smsMessage += `\n\n${allFieldsText}`;
              }

              const cleanPhone = targetPhone.replace(/\D/g, "").slice(-10);

              if (cleanPhone.length === 10) {
                const smsRes = await fetch("https://www.fast2sms.com/dev/bulkV2", {
                  method: "POST",
                  headers: {
                    authorization: workspace.fast2smsApiKey,
                    "Content-Type": "application/json",
                  },
                  body: JSON.stringify({
                    route: "q",
                    message: smsMessage,
                    language: "english",
                    flash: 0,
                    numbers: cleanPhone,
                  }),
                });

                const smsData = await smsRes.json();
                if (smsData.return === true) {
                  smsSent = true;
                }
              } else {
                console.warn("[SMS] Invalid Indian phone number length:", cleanPhone);
              }
            } catch (smsErr) {
              console.error("[SMS ERROR]", smsErr);
            }
          }
        })();

        const emailPromise = (async () => {
          const dispatchRes = await dispatchAdminAlertEmail({
            lead: newLead,
            website: existingSite,
            workspace,
            ignoreEnabledFlag: false,
          });
          if (dispatchRes.success) {
            emailAlertSent = true;
          }
        })();

        const realtimePromise = (async () => {
          try {
            const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
            const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
            const supabase = createClient(supabaseUrl, supabaseAnonKey);
            await Promise.all([
              supabase.channel(`website-${websiteId}`).send({
                type: "broadcast",
                event: "new-lead",
                payload: leadPayload,
              }),
              supabase.channel("leads-channel").send({
                type: "broadcast",
                event: "new-lead",
                payload: leadPayload,
              }),
            ]);
          } catch (realtimeErr) {
            console.warn("[WEBHOOK] Realtime broadcast failed (non-critical):", realtimeErr);
          }
        })();

        const pushPromise = (async () => {
          const siteName = existingSite.name || "Website";
          const contactLine = [fullName !== "Unknown" ? fullName : null, phone, email]
            .filter(Boolean)
            .join(" · ");

          try {
            const pushTitle = sanitizePlainHeader(
              workspace?.pushTitleTemplate
                ? workspace.pushTitleTemplate.replace(/{{name}}/g, fullName)
                : `🔔 New Lead — ${siteName}`,
              100
            );

            const pushBody = sanitizePlainHeader(
              workspace?.pushBodyTemplate
                ? workspace.pushBodyTemplate.replace(/{{name}}/g, fullName)
                : contactLine || "A new lead just arrived.",
              180
            );

            const clientBadgeUrl = existingSite.logoUrl || workspace?.pushBadgeUrl;

            const defaultActionUrl = `/client/${websiteId}?leadId=${newLead.id}`;
            let resolvedActionUrl = defaultActionUrl;

            if (workspace?.pushCtaUrl && workspace.pushCtaUrl.trim() !== "") {
              let customUrl = workspace.pushCtaUrl
                .replace(/\[websiteId\]/g, websiteId)
                .replace(/\{\{websiteId\}\}/g, websiteId)
                .replace(/\[leadId\]/g, newLead.id)
                .replace(/\{\{leadId\}\}/g, newLead.id);

              if (customUrl.startsWith("/")) {
                if (!customUrl.includes("leadId=")) {
                  customUrl += (customUrl.includes("?") ? "&" : "?") + `leadId=${newLead.id}`;
                }
              }
              resolvedActionUrl = customUrl;
            }

            const pushStatus = await sendPushToAll({
              title: pushTitle,
              body: pushBody,
              url: resolvedActionUrl,
              icon: workspace?.pushIconUrl?.startsWith("data:")
                ? `${requestOrigin}/api/settings/icon?t=${Date.now()}`
                : workspace?.pushIconUrl?.startsWith("http")
                ? workspace.pushIconUrl
                : `${requestOrigin}${workspace?.pushIconUrl || "/icon-192.png"}`,
              badge: clientBadgeUrl?.startsWith("data:")
                ? `${requestOrigin}/api/settings/client-badge?siteId=${websiteId}&t=${Date.now()}`
                : clientBadgeUrl?.startsWith("http")
                ? clientBadgeUrl
                : `${requestOrigin}${clientBadgeUrl || "/badge-72x72.png"}`,
              actions: [
                {
                  action: "view",
                  title: workspace?.pushCtaLabel || "View Lead",
                  url: resolvedActionUrl,
                },
                { action: "dismiss", title: "Dismiss" },
              ],
              data: {
                leadId: newLead.id,
              },
            });

            const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
            const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
            const supabase = createClient(supabaseUrl, supabaseAnonKey);
            await supabase.channel("leads-channel").send({
              type: "broadcast",
              event: "push-status",
              payload: {
                success: pushStatus.success,
                count: pushStatus.count,
                leadId: newLead.id,
              },
            });
            if (pushStatus.success) {
              pushSent = true;
            }
          } catch (err) {
            console.warn("[PUSH] Non-critical push error:", err);
          }
        })();

        const autoResponderPromise = processEmailAutomations(newLead, "NEW_LEAD");

        const customerAutoReplyPromise = (async () => {
          if (
            email &&
            existingSite.customerAutoReplyEnabled &&
            workspace?.emailApiKey &&
            spamCheck.score < 25
          ) {
            try {
              const siteName = existingSite.name || "Our Team";
              const safeSiteNameHtml = escapeHtml(siteName);
              const safeCustomerNamePlain =
                fullName !== "Unknown" ? sanitizePlainHeader(fullName, 60) : "Valued Customer";
              const safeCustomerNameHtml = escapeHtml(safeCustomerNamePlain);

              const fromStr = `${sanitizePlainHeader(siteName, 80)} <${
                workspace.fromEmailAddress || "alerts@rankved.com"
              }>`;

              const rawSubject =
                existingSite.customerEmailSubject ||
                `Thank you for contacting ${siteName} — We received your details!`;
              const subject = sanitizePlainHeader(
                rawSubject
                  .replace(/{{name}}/g, fullName !== "Unknown" ? safeCustomerNamePlain : "there")
                  .replace(/{{company}}/g, siteName)
                  .replace(/{{website}}/g, siteName),
                160
              );

              const rawMessage =
                existingSite.customerEmailMessage ||
                `Dear ${safeCustomerNamePlain},\n\nThank you for reaching out to ${siteName}. We have successfully received your enquiry.\n\nOur specialized team is reviewing your information and will contact you shortly.`;

              const interpolatedPlainMessage = rawMessage
                .replace(/{{name}}/g, safeCustomerNamePlain)
                .replace(/{{company}}/g, siteName)
                .replace(/{{website}}/g, siteName);

              const messageHtml = escapeHtml(interpolatedPlainMessage).replace(/\n/g, "<br />");

              const workingHours = escapeHtml(
                existingSite.customerWorkingHours || "Mon - Sat: 9:00 AM - 7:00 PM"
              );

              const customerEmailHtml = `
                <!DOCTYPE html>
                <html>
                  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
                  <body style="margin: 0; padding: 20px; background-color: #f9fafb; font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
                    <div style="max-width: 580px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e5e7eb; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.04);">
                      <div style="background: linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%); padding: 28px 24px; text-align: center;">
                        <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.5px;">${safeSiteNameHtml}</h1>
                        <p style="color: #e9d5ff; margin: 6px 0 0; font-size: 13px;">Details Received · We Will Contact You Soon</p>
                      </div>
                      <div style="padding: 32px 24px; color: #374151; font-size: 15px; line-height: 1.6;">
                        <div style="margin-bottom: 24px;">${messageHtml}</div>

                        <div style="margin: 24px 0; padding: 18px; background: #f9fafb; border-radius: 8px; border: 1px solid #f3f4f6;">
                          <h4 style="margin: 0 0 10px; font-size: 12px; text-transform: uppercase; color: #6b7280; font-weight: 700; letter-spacing: 0.05em;">Summary of Your Submission:</h4>
                          <div style="font-size: 13.5px; color: #4b5563; line-height: 1.6;">
                            <div>• <strong>Name:</strong> ${safeCustomerNameHtml}</div>
                            ${phone ? `<div>• <strong>Phone:</strong> ${escapeHtml(phone)}</div>` : ""}
                            ${city ? `<div>• <strong>Location:</strong> ${escapeHtml(city)}</div>` : ""}
                            <div>• <strong>Status:</strong> <span style="color: #10b981; font-weight: 600;">Received &amp; In Queue</span></div>
                            <div>• <strong>Date Received:</strong> ${new Date().toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })}</div>
                          </div>
                        </div>

                        <div style="padding: 12px 16px; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; font-size: 12.5px; color: #166534; display: flex; align-items: center; justify-content: space-between;">
                          <span>🕒 <strong>Response Window:</strong> Our team will get back to you during working hours (${workingHours}).</span>
                        </div>
                      </div>
                      <div style="background: #fdfdfd; padding: 16px 24px; border-top: 1px solid #f3f4f6; text-align: center; font-size: 12px; color: #9ca3af;">
                        This is an automated confirmation sent by ${safeSiteNameHtml}. You do not need to reply to this email.
                      </div>
                    </div>
                  </body>
                </html>
              `;

              await fetch("https://api.resend.com/emails", {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${workspace.emailApiKey.trim()}`,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  from: fromStr,
                  to: [email],
                  subject: subject,
                  html: customerEmailHtml,
                }),
              });
            } catch (autoErr) {
              console.warn("[CUSTOMER AUTO-REPLY ERROR]", autoErr);
            }
          }
        })();

        await Promise.allSettled([
          smsPromise,
          emailPromise,
          realtimePromise,
          pushPromise,
          customerAutoReplyPromise,
          autoResponderPromise,
        ]);

        if (smsSent || pushSent || emailAlertSent) {
          await prisma.lead.update({
            where: { id: newLead.id },
            data: {
              emailSent: emailAlertSent,
              smsSent,
              pushSent,
            },
          });
          try {
            (revalidateTag as any)("leads_cache", { expire: 0 });
            (revalidateTag as any)("activity_cache", { expire: 0 });
          } catch {}
        }
      } catch (bgErr) {
        console.error("[WEBHOOK AFTER DISPATCH ERROR]", bgErr);
      }
    });

    console.log(`[WEBHOOK SUCCESS] Lead saved: ${newLead.id} for website: ${websiteId}`);

    const redirectUrl = getSafeRedirectUrl(request, body, contentType);
    if (redirectUrl) {
      return NextResponse.redirect(redirectUrl, 302);
    }

    return NextResponse.json(
      {
        success: true,
        message: "Lead captured successfully",
        leadId: newLead.id,
      },
      { status: 200, headers: corsHeaders }
    );
  } catch (error) {
    console.error("[WEBHOOK ERROR]", error);
    // Always return 200 so form plugins don't show errors to site visitors
    return NextResponse.json(
      { success: false, error: "Internal error — lead may not have been saved. Check server logs." },
      { status: 200, headers: corsHeaders }
    );
  }
}
