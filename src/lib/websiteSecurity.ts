export type CaptchaProvider = "NONE" | "RECAPTCHA_V3" | "RECAPTCHA_V2" | "TURNSTILE";

export interface WebsiteExtendedConfig {
  // Admin Email custom fields
  subject?: string;
  notice?: string;
  message?: string;
  cta?: string;
  ctaUrl?: string;
  adminEmailSubject?: string;
  adminEmailSourceNote?: string;
  adminEmailMessage?: string;
  adminEmailCtaLabel?: string;
  adminEmailCtaUrl?: string;

  // Security, CAPTCHA & Blocklist fields
  captchaProvider?: CaptchaProvider;
  captchaSiteKey?: string;
  captchaSecretKey?: string;
  captchaMinScore?: number;
  captchaStrictMode?: boolean;
  blockedIpsOrCidrs?: string;
  blockedDeviceHashes?: string;
}

const PLACEHOLDER_CAPTCHA_TOKENS = new Set([
  "direct_token",
  "recaptcha_fallback",
  "verified_client",
  "fallback",
  "none",
  "null",
  "undefined",
  "bypass",
]);

export function parseWebsiteConfigJson(apiKey?: string | null): WebsiteExtendedConfig {
  if (!apiKey || typeof apiKey !== "string" || !apiKey.trim().startsWith("{")) {
    return {};
  }
  try {
    const parsed = JSON.parse(apiKey);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function unpackWebsiteConfig<T extends { apiKey?: string | null }>(site: T): T & WebsiteExtendedConfig {
  if (!site) return site as any;
  const enriched: any = { ...site };
  const parsed = parseWebsiteConfigJson(site.apiKey);

  if (parsed.subject || parsed.adminEmailSubject) {
    enriched.adminEmailSubject = parsed.adminEmailSubject || parsed.subject;
  }
  if (parsed.notice || parsed.adminEmailSourceNote) {
    enriched.adminEmailSourceNote = parsed.adminEmailSourceNote || parsed.notice;
  }
  if (parsed.message || parsed.adminEmailMessage) {
    enriched.adminEmailMessage = parsed.adminEmailMessage || parsed.message;
  }
  if (parsed.cta || parsed.adminEmailCtaLabel) {
    enriched.adminEmailCtaLabel = parsed.adminEmailCtaLabel || parsed.cta;
  }
  if (parsed.ctaUrl || parsed.adminEmailCtaUrl) {
    enriched.adminEmailCtaUrl = parsed.adminEmailCtaUrl || parsed.ctaUrl;
  }

  enriched.captchaProvider = parsed.captchaProvider || "NONE";
  enriched.captchaSiteKey = parsed.captchaSiteKey || "";
  enriched.captchaSecretKey = parsed.captchaSecretKey || "";
  enriched.captchaMinScore =
    typeof parsed.captchaMinScore === "number" ? parsed.captchaMinScore : 0.4;
  enriched.captchaStrictMode =
    typeof parsed.captchaStrictMode === "boolean" ? parsed.captchaStrictMode : true;
  enriched.blockedIpsOrCidrs = parsed.blockedIpsOrCidrs || "";
  enriched.blockedDeviceHashes = parsed.blockedDeviceHashes || "";

  return enriched;
}

export function mergeWebsiteConfigJson(
  existingApiKey: string | null | undefined,
  body: Record<string, any>
): string | undefined {
  const current = parseWebsiteConfigJson(existingApiKey);
  let mutated = false;

  // If caller passed a raw JSON string in body.apiKey (legacy Admin Email modal save), merge its keys instead of wiping sibling keys
  if (typeof body.apiKey === "string" && body.apiKey.trim().startsWith("{")) {
    const incomingJson = parseWebsiteConfigJson(body.apiKey);
    Object.assign(current, incomingJson);
    if (incomingJson.subject !== undefined) current.adminEmailSubject = incomingJson.subject;
    if (incomingJson.notice !== undefined) current.adminEmailSourceNote = incomingJson.notice;
    if (incomingJson.message !== undefined) current.adminEmailMessage = incomingJson.message;
    if (incomingJson.cta !== undefined) current.adminEmailCtaLabel = incomingJson.cta;
    if (incomingJson.ctaUrl !== undefined) current.adminEmailCtaUrl = incomingJson.ctaUrl;
    mutated = true;
  }

  if (body.adminEmailSubject !== undefined) {
    current.subject = body.adminEmailSubject;
    current.adminEmailSubject = body.adminEmailSubject;
    mutated = true;
  }
  if (body.adminEmailSourceNote !== undefined) {
    current.notice = body.adminEmailSourceNote;
    current.adminEmailSourceNote = body.adminEmailSourceNote;
    mutated = true;
  }
  if (body.adminEmailMessage !== undefined) {
    current.message = body.adminEmailMessage;
    current.adminEmailMessage = body.adminEmailMessage;
    mutated = true;
  }
  if (body.adminEmailCtaLabel !== undefined) {
    current.cta = body.adminEmailCtaLabel;
    current.adminEmailCtaLabel = body.adminEmailCtaLabel;
    mutated = true;
  }
  if (body.adminEmailCtaUrl !== undefined) {
    current.ctaUrl = body.adminEmailCtaUrl;
    current.adminEmailCtaUrl = body.adminEmailCtaUrl;
    mutated = true;
  }

  if (body.captchaProvider !== undefined) {
    current.captchaProvider = body.captchaProvider;
    mutated = true;
  }
  if (body.captchaSiteKey !== undefined) {
    current.captchaSiteKey = String(body.captchaSiteKey || "").trim();
    mutated = true;
  }
  if (body.captchaSecretKey !== undefined) {
    current.captchaSecretKey = String(body.captchaSecretKey || "").trim();
    mutated = true;
  }
  if (body.captchaMinScore !== undefined) {
    const num = Number(body.captchaMinScore);
    current.captchaMinScore = Number.isFinite(num) ? Math.min(0.9, Math.max(0.1, num)) : 0.4;
    mutated = true;
  }
  if (body.captchaStrictMode !== undefined) {
    current.captchaStrictMode = Boolean(body.captchaStrictMode);
    mutated = true;
  }
  if (body.blockedIpsOrCidrs !== undefined) {
    current.blockedIpsOrCidrs = String(body.blockedIpsOrCidrs || "").trim();
    mutated = true;
  }
  if (body.blockedDeviceHashes !== undefined) {
    current.blockedDeviceHashes = String(body.blockedDeviceHashes || "").trim();
    mutated = true;
  }

  return mutated ? JSON.stringify(current) : undefined;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.trim().split(".");
  if (parts.length !== 4) return null;
  let acc = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    acc = ((acc << 8) | n) >>> 0;
  }
  return acc;
}

export function isIpBlockedByRules(
  clientIp: string | null | undefined,
  rulesText?: string | null
): { blocked: boolean; matchedRule?: string } {
  if (!clientIp || !rulesText) return { blocked: false };
  const ip = clientIp.trim().toLowerCase();
  if (!ip || ip === "unknown" || ip === "127.0.0.1" || ip === "::1") {
    return { blocked: false };
  }

  const ipInt = ipv4ToInt(ip);
  const rules = rulesText
    .split(/[,;\r\n]+/)
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean);

  for (const rule of rules) {
    // 1. Exact IP match
    if (rule === ip) {
      return { blocked: true, matchedRule: rule };
    }

    // 2. Wildcard prefix match (e.g. "152.58.25.*" or "152.58.*")
    if (rule.includes("*")) {
      const prefix = rule.split("*")[0];
      if (prefix && ip.startsWith(prefix)) {
        return { blocked: true, matchedRule: rule };
      }
      continue;
    }

    // 3. IPv4 CIDR match (e.g. "152.58.25.0/24")
    if (rule.includes("/") && ipInt !== null) {
      const [baseStr, bitsStr] = rule.split("/");
      const baseInt = ipv4ToInt(baseStr || "");
      const bits = Number(bitsStr);
      if (baseInt !== null && Number.isInteger(bits) && bits >= 8 && bits <= 32) {
        const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
        if ((ipInt & mask) >>> 0 === (baseInt & mask) >>> 0) {
          return { blocked: true, matchedRule: rule };
        }
      }
    }
  }

  return { blocked: false };
}

export function parseTokenList(raw?: string | null): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[,;\r\n\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length >= 6)
    )
  );
}

export function isDeviceFingerprintBlocked(
  deviceFp: string | null | undefined,
  blockedHashesText?: string | null
): boolean {
  if (!deviceFp || !blockedHashesText) return false;
  const cleanFp = deviceFp.trim().toLowerCase();
  if (cleanFp.length < 6) return false;
  const blockedSet = new Set(parseTokenList(blockedHashesText));
  return blockedSet.has(cleanFp);
}

export function appendBlockedDeviceFingerprint(
  existingApiKey: string | null | undefined,
  deviceFp: string | null | undefined
): string | null {
  if (!deviceFp) return null;
  const cleanFp = deviceFp.trim().toLowerCase();
  if (cleanFp.length < 6 || cleanFp.length > 128) return null;

  const current = parseWebsiteConfigJson(existingApiKey);
  const list = parseTokenList(current.blockedDeviceHashes);
  if (list.includes(cleanFp)) {
    return null; // already recorded
  }
  const updatedList = [...list, cleanFp].slice(-200);
  current.blockedDeviceHashes = updatedList.join(", ");
  return JSON.stringify(current);
}

export async function verifyServerSideCaptcha({
  config,
  body,
  clientIp,
  isServerRelayIntegration,
}: {
  config: WebsiteExtendedConfig;
  body: Record<string, any>;
  clientIp?: string | null;
  isServerRelayIntegration?: boolean;
}): Promise<{ allowed: boolean; reason?: string; score?: number }> {
  const provider = config.captchaProvider || "NONE";
  const secretKey = (config.captchaSecretKey || "").trim();

  if (provider === "NONE" || !secretKey) {
    return { allowed: true };
  }

  // Trusted server-to-server integrations (Google Apps Script, Zapier, Make, WP PHP backend relay)
  if (isServerRelayIntegration) {
    return { allowed: true };
  }

  const rawToken = String(
    body.recaptcha_token ||
      body["g-recaptcha-response"] ||
      body.grecaptcharesponse ||
      body["cf-turnstile-response"] ||
      body.cfturnstileresponse ||
      body.turnstile_token ||
      body.captcha_token ||
      ""
  ).trim();

  const isPlaceholder = !rawToken || PLACEHOLDER_CAPTCHA_TOKENS.has(rawToken.toLowerCase());

  if (isPlaceholder) {
    if (config.captchaStrictMode !== false) {
      return {
        allowed: false,
        reason: `Missing or fallback CAPTCHA token ("${rawToken || "empty"}") rejected by strict mode`,
      };
    }
    // Non-strict migration mode: allow legacy cached form JS while still verifying real cryptographic tokens
    return { allowed: true };
  }

  const verifyUrl =
    provider === "TURNSTILE"
      ? "https://challenges.cloudflare.com/turnstile/v0/siteverify"
      : "https://www.google.com/recaptcha/api/siteverify";

  try {
    const params = new URLSearchParams();
    params.set("secret", secretKey);
    params.set("response", rawToken);
    if (clientIp && clientIp !== "unknown") {
      params.set("remoteip", clientIp);
    }

    const res = await fetch(verifyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
    });

    const data = await res.json().catch(() => null);
    if (!data || data.success !== true) {
      const codes = Array.isArray(data?.["error-codes"])
        ? data["error-codes"].join(",")
        : "invalid-token";
      return {
        allowed: false,
        reason: `${provider} verification failed (${codes})`,
      };
    }

    if (provider === "RECAPTCHA_V3" && typeof data.score === "number") {
      const threshold =
        typeof config.captchaMinScore === "number" ? config.captchaMinScore : 0.4;
      if (data.score < threshold) {
        return {
          allowed: false,
          score: data.score,
          reason: `reCAPTCHA v3 score too low (${data.score} < ${threshold})`,
        };
      }
      return { allowed: true, score: data.score };
    }

    return { allowed: true };
  } catch (err) {
    // Fail-open ONLY on transient Google/Cloudflare network outage so real patients aren't dropped during DNS hiccups
    console.warn("[CAPTCHA VERIFY NETWORK WARNING]", err);
    return { allowed: true };
  }
}
