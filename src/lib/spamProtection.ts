/**
 * Multi-Layer Lead Firewall, Spam Heuristics & HTML Email Sanitizer
 *
 * Protects all webhook endpoints (/api/webhook/receive/[websiteId]) from:
 * 1. Auto-responder email relay / HTML & phishing link injection attacks
 * 2. Automated casino / crypto / SEO spam botnets (e.g. 1win / go-bv.php)
 * 3. Random alphanumeric gibberish bots targeting native HTML forms
 * 4. Honeypot & sub-second automated submissions
 *
 * Designed for zero false positives on legitimate healthcare / clinic forms,
 * including multi-step forms with `source_page`, medical report file uploads
 * (`report_url`, `file_url`, `attachment`, etc.), and multi-alias payloads.
 */

export interface CanonicalLeadFields {
  fullName: string;
  phone: string | null;
  email: string | null;
  city: string | null;
  state: string | null;
  message: string | null;
}

export interface SpamAnalysisResult {
  isSpam: boolean;
  score: number;
  reason?: string;
}

/**
 * Strictly escapes HTML special characters so user-submitted lead fields
 * can NEVER inject links, hidden divs, styles, or scripts into outgoing emails.
 */
export function escapeHtml(input: string | null | undefined): string {
  if (input === null || input === undefined) return "";
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Strips CR/LF and HTML tags from email Subject lines and push notification titles
 * to prevent header injection and raw markup leakage.
 */
export function sanitizePlainHeader(input: string | null | undefined, maxLen = 100): string {
  if (!input) return "";
  return String(input)
    .replace(/<[^>]*>/g, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLen);
}

/**
 * Ensures a URL interpolated into an <a href="..."> attribute is strictly http(s)
 * and HTML-escaped, preventing javascript: URIs or attribute breakout.
 */
export function sanitizeHttpUrl(url: string | null | undefined, fallback = "#"): string {
  if (!url) return fallback;
  const trimmed = String(url).trim();
  if (!/^https?:\/\//i.test(trimmed)) return fallback;
  return escapeHtml(trimmed);
}

// System, tracking, page-url, and captcha keys that legitimately carry URLs or tokens
const SYSTEM_METADATA_KEYS = new Set([
  "page_url",
  "pageurl",
  "source_page",
  "sourcepage",
  "source_url",
  "sourceurl",
  "current_url",
  "currenturl",
  "form_url",
  "formurl",
  "page_link",
  "pagelink",
  "landing_page",
  "landingpage",
  "entry_url",
  "entryurl",
  "referrer_url",
  "referrerurl",
  "referer_url",
  "refererurl",
  "origin_url",
  "originurl",
  "site_url",
  "siteurl",
  "site_domain",
  "sitedomain",
  "referer",
  "referrer",
  "origin",
  "_redirect",
  "redirect_url",
  "redirecturl",
  "ipaddress",
  "ip_address",
  "form_id",
  "formid",
  "post_id",
  "postid",
  "queried_id",
  "queriedid",
  "g-recaptcha-response",
  "grecaptcharesponse",
  "recaptcha",
  "recaptcha_token",
  "recaptchatoken",
  "recaptcha_site_key",
  "recaptchasitekey",
  "recaptcha_secret",
  "recaptchasecret",
  "cf-turnstile-response",
  "cfturnstileresponse",
  "h-captcha-response",
  "hcaptcharesponse",
  "turnstile_token",
  "turnstiletoken",
  "captcha_token",
  "captchatoken",
  "_form_loaded_at",
  "formloadedat",
  "_device_fp",
  "device_fp",
  "devicefp",
  "_client_uid",
  "client_uid",
  "clientuid",
  "submitted_at",
  "submittedat",
  "timestamp",
]);

const HONEYPOT_KEYS = [
  "_honeypot",
  "honeypot",
  "website_url_hp",
  "hp_field",
  "_gotcha",
  "fax_number_hp",
];

const DISPOSABLE_OR_BOT_EMAIL_DOMAINS = new Set([
  "1win.xyz",
  "gof.work.gd",
  "mailinator.com",
  "guerrillamail.com",
  "guerrillamailblock.com",
  "sharklasers.com",
  "tempmail.com",
  "temp-mail.org",
  "10minutemail.com",
  "yopmail.com",
  "trashmail.com",
  "getnada.com",
  "maildrop.cc",
  "dispostable.com",
  "fakeinbox.com",
]);

const HIGH_RISK_FOREIGN_RELAY_DOMAINS = new Set([
  "ya.ru",
  "yandex.ru",
  "mail.ru",
  "bk.ru",
  "list.ru",
  "inbox.ru",
  "rambler.ru",
  "autorambler.ru",
]);

// High-confidence phishing, casino, gambling, and botnet relay patterns
const SPAM_CONTENT_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /<\/?(a|div|table|tr|td|script|iframe|style|img|form|input|button|svg|meta|link)\b/i, label: "HTML tag injection" },
  { pattern: /\bstyle\s*=\s*["'][^"']*display\s*:\s*none/i, label: "Hidden CSS injection" },
  { pattern: /\bhref\s*=\s*["']?https?:\/\//i, label: "HTML anchor link injection" },
  { pattern: /\[url\s*=|\[\/url\]/i, label: "BBCode link spam" },
  { pattern: /\/go-[a-z0-9]{1,6}\.php/i, label: "Botnet PHP redirector link" },
  { pattern: /\b(1win\.|gof\.work\.gd|rdccii\.com|xlirdr\.com)\b/i, label: "Known botnet spam domain" },
  { pattern: /\b(bonus\s+account|bonus\s+balance|claim\s*\$\d+|zero\s+deposit|no[\s\-]deposit\s+required|free\s+spins|online\s+casino|sports\s+betting|martingale\s+strateg)/i, label: "Casino / bonus phishing spam" },
  { pattern: /\b(crypto\s+giveaway|airdrop\s+claim|bitcoin\s+investment|double\s+your\s+btc|buy\s+viagra|buy\s+cialis|buy\s+backlinks)\b/i, label: "Commercial / scam spam keywords" },
  { pattern: /\*\s*\*\s*\*[\s\S]{10,}\*\s*\*\s*\*/, label: "Botnet banner wrapper (* * *)" },
];

// Valid English / Hindi temporal words that a real patient might type into a text-based date field
const VALID_DATE_WORDS_REGEX =
  /\b(today|tomorrow|tmrw|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun|jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december|week|month|morning|afternoon|evening|night|urgent|emergency|asap|soon|anytime|any\s*day|flexible|later|not\s*sure|na|n\/a|none|nil|aaj|kal|parso)\b/i;

/**
 * Checks if a field key legitimately allows URLs (e.g. uploaded medical reports,
 * attachments, page/source URLs, website/portfolio links, or free-text message/remarks).
 */
function isUrlAllowedInFieldKey(keyNorm: string): boolean {
  if (SYSTEM_METADATA_KEYS.has(keyNorm)) return true;
  return [
    "url",
    "link",
    "page",
    "site",
    "website",
    "domain",
    "report",
    "file",
    "attachment",
    "document",
    "upload",
    "media",
    "image",
    "photo",
    "scan",
    "xray",
    "mri",
    "prescription",
    "message",
    "query",
    "remark",
    "note",
    "comment",
    "description",
    "detail",
    "concern",
    "symptom",
    "linkedin",
    "portfolio",
    "social",
  ].some((token) => keyNorm.includes(token));
}

/**
 * Checks if a URL belongs to trusted cloud storage, WordPress media uploads,
 * or the submitting website's own domain.
 */
function isTrustedOrSameSiteUrl(urlStr: string, knownSiteHost: string | null): boolean {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const path = parsed.pathname.toLowerCase();

    if (knownSiteHost && (host === knownSiteHost || host.endsWith(`.${knownSiteHost}`))) {
      return true;
    }

    if (path.includes("/wp-content/uploads/")) {
      return true;
    }

    if (
      [
        "drive.google.com",
        "docs.google.com",
        "dropbox.com",
        "dl.dropboxusercontent.com",
        "icloud.com",
        "onedrive.live.com",
        "1drv.ms",
      ].some((trusted) => host === trusted || host.endsWith(`.${trusted}`)) ||
      host.endsWith(".amazonaws.com") ||
      host.endsWith(".cloudinary.com") ||
      host.endsWith(".supabase.co")
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Detects whether a date field (e.g. `appointment_date`) contains random bot gibberish
 * like `3e1a7u`, `fwqarp`, `dt8efe`, `x657ow`, `9iugu1`.
 */
function isGibberishDateValue(val: string): boolean {
  const s = val.trim();
  if (!s) return false;

  // Contains HTML or URL -> definitely invalid
  if (/<[^>]+>|https?:\/\/|www\./i.test(s)) return true;

  // Standard numeric or ISO dates (2026-11-12, 2026-11-12T10:30:00Z, 12/11/2026, 12.11.26)
  if (/^\d{1,4}[\-\/\.\s]\d{1,2}([\-\/\.\sT]\d{1,4})?/.test(s)) return false;

  // Purely numeric day/year or time (e.g. "15", "1030", "20261112")
  if (/^[\d\s:\-\/\.]+$/.test(s)) return false;

  // Contains any valid month, weekday, or temporal word ("Tomorrow", "15 Nov", "Next Monday", "ASAP")
  if (VALID_DATE_WORDS_REGEX.test(s)) return false;

  // Valid ordinal / time shorthand like "15th", "2nd", "10am", "4:30pm"
  if (/^\d{1,2}(st|nd|rd|th)?(\s+\d{1,2}(:\d{2})?\s*(am|pm)?)?$/i.test(s)) return false;
  if (/^\d{1,2}(:\d{2})?\s*(am|pm)$/i.test(s)) return false;

  // Single random alphanumeric token mixing letters and digits (e.g. "3e1a7u", "x657ow", "9iugu1")
  if (/^[a-z0-9]{4,14}$/i.test(s) && /[a-z]/i.test(s) && /\d/.test(s)) {
    return true;
  }

  // Random non-date word with zero digits and zero recognized temporal words (e.g. "fwqarp", "dussnt")
  if (!/\d/.test(s) && /^[a-z]{5,12}$/i.test(s)) {
    return true;
  }

  return false;
}

/**
 * Detects random bot-generated tokens in a City field (e.g. `lehge3`, `73bgad`, `cq4rx0`, `ecf1fb`).
 * Preserves real cities ("Pune", "Navi Mumbai"), addresses ("Sector 17, Vashi"), and 6-digit PIN codes ("411038").
 */
function isGibberishCityValue(val: string): boolean {
  const s = val.trim();
  if (!s) return false;

  if (/<[^>]+>|https?:\/\/|www\./i.test(s)) return true;

  // Allow valid 5-6 digit PIN/ZIP codes, but reject 1-4 digit or 7+ digit numeric probes (e.g. city: "1")
  if (/^\d{5,6}$/.test(s)) return false;
  if (/^\d+$/.test(s)) return true;

  // Single continuous token (no spaces) mixing letters and digits (e.g. "lehge3", "73bgad", "cq4rx0")
  // Real cities never mix digits inside a single spaceless word.
  if (!/\s/.test(s) && s.length >= 4 && s.length <= 14 && /[a-z]/i.test(s) && /\d/.test(s)) {
    // Allow common Indian sector shorthand like "Sec-17" or "Phase-2"
    if (/^(sec|sector|phase|ward|block|plot|flat|nh)[\-_]?\d+[a-z]?$/i.test(s)) {
      return false;
    }
    return true;
  }

  return false;
}

/**
 * Checks if a phone number looks bot-generated (e.g. random 12-digit numbers `747542207583`,
 * `310973839224`, `009038237072` with no `+` prefix and not starting with `91[6-9]`).
 */
function analyzePhoneSuspicion(phone: string | null): { instantBlockReason?: string; suspicionScore: number } {
  if (!phone) return { suspicionScore: 0 };
  const trimmed = phone.trim();

  if (/<[^>]+>|https?:\/\/|www\./i.test(trimmed)) {
    return { instantBlockReason: "HTML or URL injected into phone field", suspicionScore: 100 };
  }

  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 0) return { suspicionScore: 0 };

  // Starts with 000 (invalid phone prefix, e.g. 0000000000 or 009038...)
  if (/^000/.test(digits)) {
    return { instantBlockReason: "Invalid all-zero prefix in phone number", suspicionScore: 100 };
  }

  // Repeating digits (e.g. 9999999999 used by QA testers -> mild score only so real tests pass,
  // while bots combining fake digits with gibberish city or .ru email still get blocked)
  if (digits.length >= 8 && /^(\d)\1+$/.test(digits)) {
    return { suspicionScore: 30 };
  }

  // Botnet signature: exact 12 raw digits with NO '+' sign, NOT starting with Indian 91[6-9]
  // (e.g. "747542207583", "310973839224", "518238960549", "009038237072", "146646853747")
  if (/^\d{12}$/.test(trimmed) && !/^91[6-9]\d{9}$/.test(trimmed)) {
    return { suspicionScore: 45 };
  }

  // 10-digit number starting with 0 or 1 (invalid Indian mobile & invalid US/NRI without country code)
  if (/^[01]\d{9}$/.test(trimmed) && !/^0[1-9]\d{8,9}$/.test(trimmed)) {
    return { suspicionScore: 35 };
  }

  return { suspicionScore: 0 };
}

function extractKnownSiteHost(flatBody: Record<string, any>): string | null {
  const candidates = [
    flatBody.site_url,
    flatBody.siteUrl,
    flatBody.site_domain,
    flatBody.page_url,
    flatBody.pageUrl,
    flatBody.source_page,
    flatBody.sourcePage,
    flatBody.source_url,
  ];
  for (const c of candidates) {
    if (!c || typeof c !== "string") continue;
    const raw = c.trim();
    if (!raw) continue;
    try {
      const url = /^https?:\/\//i.test(raw) ? new URL(raw) : new URL(`https://${raw}`);
      return url.hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Analyzes an incoming flattened webhook payload and extracted canonical lead fields
 * to determine if the submission is automated spam or abuse.
 */
export function analyzeLeadForSpam(
  flatBody: Record<string, any>,
  canonical: CanonicalLeadFields
): SpamAnalysisResult {
  let score = 0;
  const reasons: string[] = [];

  // 1. Honeypot check across all common honeypot field names
  for (const hpKey of HONEYPOT_KEYS) {
    const hpVal = flatBody[hpKey];
    if (hpVal !== undefined && hpVal !== null && String(hpVal).trim() !== "") {
      return { isSpam: true, score: 100, reason: `Honeypot triggered (${hpKey})` };
    }
  }

  // 2. Optional client-side load timestamp check (_form_loaded_at in epoch ms)
  if (flatBody._form_loaded_at) {
    const loadedAt = Number(flatBody._form_loaded_at);
    if (!Number.isNaN(loadedAt) && loadedAt > 1_700_000_000_000) {
      const elapsedMs = Date.now() - loadedAt;
      if (elapsedMs >= 0 && elapsedMs < 1200) {
        return { isSpam: true, score: 100, reason: `Sub-second bot submission (${elapsedMs}ms)` };
      }
    }
  }

  const fullName = (canonical.fullName || "").trim();
  const email = (canonical.email || "").trim().toLowerCase();
  const phone = canonical.phone ? canonical.phone.trim() : null;
  const city = canonical.city ? canonical.city.trim() : null;
  const state = canonical.state ? canonical.state.trim() : null;
  const knownSiteHost = extractKnownSiteHost(flatBody);

  // 3. Strict validation on Person Name (blocks the 3,500-char HTML casino relay payload immediately)
  if (fullName && fullName !== "Unknown") {
    if (fullName.length > 85) {
      return {
        isSpam: true,
        score: 100,
        reason: `Abnormally long name field (${fullName.length} chars)`,
      };
    }
    if (/<[^>]+>|https?:\/\/|www\.|\[url=/i.test(fullName)) {
      return {
        isSpam: true,
        score: 100,
        reason: "HTML markup or URL injected into Name field",
      };
    }
    if (/\b(claim\s*\$|bonus|casino|free\s*spins|promo\s*code)\b/i.test(fullName)) {
      return {
        isSpam: true,
        score: 100,
        reason: "Promotional spam text in Name field",
      };
    }
    // Reject scanner probes like name: "1", name: "a", or purely numeric/symbol names
    if (fullName.replace(/[^a-zA-Z\u0900-\u097F]/g, "").length < 2) {
      return {
        isSpam: true,
        score: 100,
        reason: `Invalid or single-character/numeric Name probe ("${fullName.slice(0, 20)}")`,
      };
    }
  }

  // Require at least a valid phone OR valid email when no meaningful message exists (blocks empty scanner probes)
  if (!phone && !email && (!canonical.message || canonical.message.trim().length < 5)) {
    const rawEmailAttempt = flatBody.email || flatBody.your_email || flatBody.patient_email;
    const rawPhoneAttempt = flatBody.phone || flatBody.mobile || flatBody.phone_number;
    if (rawEmailAttempt || rawPhoneAttempt || fullName === "Unknown") {
      return {
        isSpam: true,
        score: 100,
        reason: "Probe submission without a valid phone number or email address",
      };
    }
  }

  // 4. Scan non-system user-submitted fields for HTML injection, phishing links, & casino keywords
  const distinctUntrustedExternalUrls = new Set<string>();

  for (const [rawKey, rawVal] of Object.entries(flatBody)) {
    if (rawVal === null || rawVal === undefined) continue;
    const keyLower = rawKey.toLowerCase().trim();
    const keyNorm = keyLower.replace(/[\s_\-]+/g, "");

    if (
      SYSTEM_METADATA_KEYS.has(keyLower) ||
      SYSTEM_METADATA_KEYS.has(keyNorm) ||
      rawKey.startsWith("_") ||
      keyNorm.includes("recaptcha") ||
      keyNorm.includes("turnstile") ||
      keyNorm.includes("nonce")
    ) {
      continue;
    }

    const strVal = typeof rawVal === "string" ? rawVal : JSON.stringify(rawVal);
    if (!strVal) continue;

    for (const { pattern, label } of SPAM_CONTENT_PATTERNS) {
      if (pattern.test(strVal)) {
        return {
          isSpam: true,
          score: 100,
          reason: `${label} in field "${rawKey}"`,
        };
      }
    }

    // Check raw name keys even if canonical.fullName fell back to something else
    if (
      (keyNorm === "name" ||
        keyNorm === "fullname" ||
        keyNorm === "patientname" ||
        keyNorm === "yourname" ||
        keyNorm === "firstname" ||
        keyNorm === "lastname") &&
      (strVal.length > 85 || /https?:\/\/|www\.|<[a-z]/i.test(strVal))
    ) {
      return {
        isSpam: true,
        score: 100,
        reason: `Invalid markup/URL/length in raw "${rawKey}" field`,
      };
    }

    // Check appointment / preferred date fields for bot gibberish (e.g. "3e1a7u", "fwqarp", "x657ow")
    // Only match actual date keys (exact "date", "dob", or ending with "date")
    if (keyNorm === "date" || keyNorm === "dob" || keyNorm.endsWith("date")) {
      if (isGibberishDateValue(strVal)) {
        return {
          isSpam: true,
          score: 100,
          reason: `Bot gibberish in date field "${rawKey}" ("${strVal.slice(0, 24)}")`,
        };
      }
    }

    // Inspect URLs in user fields:
    // - Never allowed in non-URL fields like treatment/age/gender/procedure
    // - Allowed in URL/page/report/file/attachment/website/message/remarks fields
    // - Deduplicated across alias keys so multi-alias payloads (e.g. report_url + file_url) are never penalized
    const urlMatches = strVal.match(/https?:\/\/[^\s"'<>]+/gi);
    if (urlMatches) {
      for (const matchedUrl of urlMatches) {
        const cleanUrl = matchedUrl.replace(/[.,;)\]]+$/, "");
        if (isTrustedOrSameSiteUrl(cleanUrl, knownSiteHost)) {
          continue;
        }
        if (!isUrlAllowedInFieldKey(keyNorm)) {
          return {
            isSpam: true,
            score: 100,
            reason: `Unexpected external URL in "${rawKey}"`,
          };
        }
        distinctUntrustedExternalUrls.add(cleanUrl.toLowerCase());
      }
    }
  }

  if (distinctUntrustedExternalUrls.size >= 3) {
    return {
      isSpam: true,
      score: 100,
      reason: `Multiple untrusted external URLs (${distinctUntrustedExternalUrls.size}) in submission`,
    };
  }

  // 5. Email domain & bot probe checks (blocks "load.test.570@gof.work.gd", "*@1win.xyz", etc.)
  if (email) {
    const [localPart = "", domainPart = ""] = email.split("@");
    if (
      DISPOSABLE_OR_BOT_EMAIL_DOMAINS.has(domainPart) ||
      domainPart.endsWith(".work.gd") ||
      domainPart.endsWith(".1win.xyz")
    ) {
      return {
        isSpam: true,
        score: 100,
        reason: `Blocked bot/disposable email domain (${domainPart})`,
      };
    }

    if (/^(load\.test|bot\.test|spam\.test|pentest|scanner)\b/i.test(localPart)) {
      return {
        isSpam: true,
        score: 100,
        reason: `Automated probe email address (${email})`,
      };
    }

    if (HIGH_RISK_FOREIGN_RELAY_DOMAINS.has(domainPart) || domainPart.endsWith(".ru")) {
      score += 50;
      reasons.push(`High-risk relay email domain (${domainPart})`);
    }
  }

  // 6. City & State gibberish checks (e.g. "lehge3", "73bgad", "cq4rx0")
  if (city && isGibberishCityValue(city)) {
    score += 65;
    reasons.push(`Random alphanumeric token in city ("${city.slice(0, 24)}")`);
  }
  if (state && isGibberishCityValue(state)) {
    score += 65;
    reasons.push(`Random alphanumeric token in state ("${state.slice(0, 24)}")`);
  }

  // 7. Phone number sanity check
  const phoneCheck = analyzePhoneSuspicion(phone);
  if (phoneCheck.instantBlockReason) {
    return {
      isSpam: true,
      score: 100,
      reason: phoneCheck.instantBlockReason,
    };
  }
  if (phoneCheck.suspicionScore > 0) {
    score += phoneCheck.suspicionScore;
    reasons.push(`Suspicious phone format ("${phone}")`);
  }

  if (score >= 60) {
    return {
      isSpam: true,
      score,
      reason: reasons.join("; "),
    };
  }

  return { isSpam: false, score };
}

/**
 * Checks whether an existing Lead record in the database or UI list matches
 * spam / botnet signatures so admins can purge existing junk leads in 1 click.
 */
export function isExistingLeadSpam(lead: {
  fullName?: string | null;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  state?: string | null;
  message?: string | null;
  rawFields?: string | Record<string, any> | null;
}): boolean {
  let parsedRaw: Record<string, any> = {};
  if (typeof lead.rawFields === "string" && lead.rawFields.trim()) {
    try {
      parsedRaw = JSON.parse(lead.rawFields);
    } catch {
      for (const { pattern } of SPAM_CONTENT_PATTERNS) {
        if (pattern.test(lead.rawFields)) return true;
      }
    }
  } else if (lead.rawFields && typeof lead.rawFields === "object") {
    parsedRaw = lead.rawFields;
  }

  const check = analyzeLeadForSpam(parsedRaw, {
    fullName: lead.fullName || "Unknown",
    phone: lead.phone || null,
    email: lead.email || null,
    city: lead.city || null,
    state: lead.state || null,
    message: lead.message || null,
  });

  return check.isSpam;
}
