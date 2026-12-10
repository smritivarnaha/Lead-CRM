"use client";

import { useState, useEffect } from "react";
import { ShieldCheck, Lock, Ban, Fingerprint, Save, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

interface SecurityCaptchaTabProps {
  site: any;
  saving?: boolean;
  onSaveBatch: (updates: Record<string, any>) => void | Promise<void>;
}

export function SecurityCaptchaTab({ site, saving = false, onSaveBatch }: SecurityCaptchaTabProps) {
  const [captchaProvider, setCaptchaProvider] = useState<string>(site?.captchaProvider || "NONE");
  const [captchaSiteKey, setCaptchaSiteKey] = useState<string>(site?.captchaSiteKey || "");
  const [captchaSecretKey, setCaptchaSecretKey] = useState<string>(site?.captchaSecretKey || "");
  const [captchaMinScore, setCaptchaMinScore] = useState<number>(
    typeof site?.captchaMinScore === "number" ? site.captchaMinScore : 0.4
  );
  const [captchaStrictMode, setCaptchaStrictMode] = useState<boolean>(
    typeof site?.captchaStrictMode === "boolean" ? site.captchaStrictMode : true
  );
  const [blockedIpsOrCidrs, setBlockedIpsOrCidrs] = useState<string>(
    site?.blockedIpsOrCidrs || ""
  );
  const [blockedDeviceHashes, setBlockedDeviceHashes] = useState<string>(
    site?.blockedDeviceHashes || ""
  );

  useEffect(() => {
    setCaptchaProvider(site?.captchaProvider || "NONE");
    setCaptchaSiteKey(site?.captchaSiteKey || "");
    setCaptchaSecretKey(site?.captchaSecretKey || "");
    setCaptchaMinScore(typeof site?.captchaMinScore === "number" ? site.captchaMinScore : 0.4);
    setCaptchaStrictMode(
      typeof site?.captchaStrictMode === "boolean" ? site.captchaStrictMode : true
    );
    setBlockedIpsOrCidrs(site?.blockedIpsOrCidrs || "");
    setBlockedDeviceHashes(site?.blockedDeviceHashes || "");
  }, [site]);

  const isCaptchaActive = captchaProvider !== "NONE" && Boolean(captchaSecretKey.trim());

  const handleSaveAll = () => {
    onSaveBatch({
      captchaProvider,
      captchaSiteKey: captchaSiteKey.trim(),
      captchaSecretKey: captchaSecretKey.trim(),
      captchaMinScore: Number(captchaMinScore) || 0.4,
      captchaStrictMode,
      blockedIpsOrCidrs: blockedIpsOrCidrs.trim(),
      blockedDeviceHashes: blockedDeviceHashes.trim(),
    });
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Built-in Always-On Shields Summary */}
      <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <h3 className="text-sm font-bold text-emerald-950">
              Multi-Layer Lead Firewall Active on {site?.name || "This Website"}
            </h3>
          </div>
          <p className="text-xs text-emerald-800 leading-relaxed">
            Built-in 30-day repeat-lead deduplicator, multi-person IP form-stuffing shield, HTML/link injection firewall, and auto-learning device fingerprint blacklisting are always active.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-bold bg-white text-emerald-700 border border-emerald-200 px-3 py-1 rounded-full shrink-0 self-start sm:self-auto">
          <CheckCircle2 className="w-3.5 h-3.5" /> Protected
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1: Server-Side CAPTCHA Verification */}
        <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-indigo-600" /> Server-Side CAPTCHA Verification
            </h4>
            <span
              className={`text-[10.5px] font-semibold px-2.5 py-0.5 rounded-full border ${
                isCaptchaActive
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-slate-100 text-slate-500 border-slate-200"
              }`}
            >
              {isCaptchaActive ? "Server Verify ON" : "Optional"}
            </span>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">CAPTCHA Provider</label>
            <select
              value={captchaProvider}
              onChange={(e) => setCaptchaProvider(e.target.value)}
              className="w-full text-xs rounded-lg border border-slate-200 px-3 py-2 bg-white outline-none focus:border-indigo-500 font-medium"
            >
              <option value="NONE">Disabled (Use CRM Firewall &amp; Deduplication Only)</option>
              <option value="RECAPTCHA_V3">Google reCAPTCHA v3 (Score-Based Invisible)</option>
              <option value="RECAPTCHA_V2">Google reCAPTCHA v2 (&quot;I&apos;m not a robot&quot; Checkbox)</option>
              <option value="TURNSTILE">Cloudflare Turnstile (Recommended Modern CAPTCHA)</option>
            </select>
          </div>

          {captchaProvider !== "NONE" && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Site Key <span className="text-slate-400 font-normal">(Public Frontend Key)</span>
                </label>
                <input
                  type="text"
                  value={captchaSiteKey}
                  onChange={(e) => setCaptchaSiteKey(e.target.value)}
                  placeholder="e.g. 6LcZmaUtAAAAAONACj7dC5rs0Ut-e_3o0TDwfFfk"
                  className="w-full text-xs font-mono rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Secret Key <span className="text-rose-500">*</span>{" "}
                  <span className="text-slate-400 font-normal">(Verified Server-Side by CRM)</span>
                </label>
                <input
                  type="password"
                  value={captchaSecretKey}
                  onChange={(e) => setCaptchaSecretKey(e.target.value)}
                  placeholder="Paste Google reCAPTCHA or Cloudflare Turnstile Secret Key"
                  className="w-full text-xs font-mono rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500"
                />
                <p className="text-[10.5px] text-slate-400">
                  When saved, the CRM webhook verifies every submission token directly with{" "}
                  {captchaProvider === "TURNSTILE" ? "Cloudflare" : "Google"} before saving the lead.
                </p>
              </div>

              {captchaProvider === "RECAPTCHA_V3" && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700">
                      Minimum Human Score Threshold
                    </label>
                    <span className="text-xs font-bold text-indigo-700">{captchaMinScore}</span>
                  </div>
                  <input
                    type="range"
                    min="0.1"
                    max="0.9"
                    step="0.1"
                    value={captchaMinScore}
                    onChange={(e) => setCaptchaMinScore(parseFloat(e.target.value))}
                    className="w-full accent-indigo-600 cursor-pointer"
                  />
                  <p className="text-[10.5px] text-slate-400">
                    0.4 – 0.5 is recommended (0.0 = likely bot, 1.0 = verified human).
                  </p>
                </div>
              )}

              <div className="flex items-center justify-between bg-slate-50 border border-slate-200/70 rounded-lg p-3">
                <div className="pr-3">
                  <p className="text-xs font-semibold text-slate-800">
                    Reject Fallback / Missing Tokens (Strict Mode)
                  </p>
                  <p className="text-[10.5px] text-slate-500 mt-0.5">
                    Blocks bypass tokens like <code>direct_token</code> or direct POST probes that skip browser CAPTCHA execution.
                  </p>
                </div>
                <Switch checked={captchaStrictMode} onCheckedChange={setCaptchaStrictMode} />
              </div>
            </>
          )}
        </div>

        {/* Card 2: Subnet / IP & Device Fingerprint Blocklist */}
        <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-2">
              <Ban className="w-3.5 h-3.5 text-rose-600" /> Subnet, IP &amp; Device Fingerprint Blocklist
            </h4>
            <span className="text-[10.5px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full">
              Silent Drop
            </span>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700 flex items-center justify-between">
              <span>Blocked IPs, CIDR Subnets, or Wildcards</span>
              <span className="text-[10px] text-slate-400 font-normal">Comma or newline separated</span>
            </label>
            <textarea
              rows={3}
              value={blockedIpsOrCidrs}
              onChange={(e) => setBlockedIpsOrCidrs(e.target.value)}
              placeholder="e.g. 152.58.25.0/24, 152.58.56.205, 45.144.115.*"
              className="w-full text-xs font-mono rounded-lg border border-slate-200 p-2.5 outline-none focus:border-indigo-500 resize-none leading-relaxed"
            />
            <p className="text-[10.5px] text-slate-400">
              Supports exact IPs (<code>152.58.56.205</code>), CIDR ranges (<code>152.58.25.0/24</code>), and prefixes (<code>152.58.25.*</code>). Blocked visitors see a normal confirmation screen so they don&apos;t rotate numbers.
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <Fingerprint className="w-3.5 h-3.5 text-indigo-600" />
              <span>Blocked Device Fingerprints (Auto-Learned &amp; Manual)</span>
            </label>
            <textarea
              rows={3}
              value={blockedDeviceHashes}
              onChange={(e) => setBlockedDeviceHashes(e.target.value)}
              placeholder="Auto-populated when a repeat form-stuffer submits with _device_fp..."
              className="w-full text-xs font-mono rounded-lg border border-slate-200 p-2.5 outline-none focus:border-indigo-500 resize-none leading-relaxed"
            />
            <p className="text-[10.5px] text-slate-400">
              Hardware/browser hashes (<code>_device_fp</code>) are automatically added here whenever an IP/repeat-stuffing rule triggers — keeping that device blocked even if they switch mobile data or Wi-Fi IPs.
            </p>
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <Button
          disabled={saving}
          onClick={handleSaveAll}
          className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs px-5 py-2.5 cursor-pointer"
        >
          <Save className="w-3.5 h-3.5 mr-1.5" />
          {saving ? "Saving..." : "Save Security & CAPTCHA Settings"}
        </Button>
      </div>
    </div>
  );
}
