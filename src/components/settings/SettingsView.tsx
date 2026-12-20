"use client";

import { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Bell, BellRing, BellOff, Smartphone, X, Link as LinkIcon, Download, Copy, Code2, Image as ImageIcon, Mail, Globe, CheckCircle2, Sparkles, Clock, Save, ShieldCheck, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { getWebsites } from "@/actions/websites";
import { useUser } from "@clerk/nextjs";
import { EMAIL_THEMES } from "@/lib/emailTemplates";
import { useActiveProfile } from "@/components/providers/ActiveProfileProvider";

const IntegrationTab = dynamic(() => import("@/components/IntegrationTab"), { ssr: false });
const SecurityCaptchaTab = dynamic(
  () => import("@/components/dashboard/SecurityCaptchaTab").then((m) => m.SecurityCaptchaTab),
  { ssr: false }
);

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "";

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  return Uint8Array.from([...rawData].map(c => c.charCodeAt(0)));
}

export function SettingsView({
  initialSettings = null,
  initialRole,
}: {
  initialSettings?: any;
  initialRole?: string;
}) {
  const { user } = useUser();
  const role = initialRole || (user?.publicMetadata?.role as string | undefined);
  const isClient = role === "CLIENT";

  const { websites, activeWebsiteId, setWebsites, setActiveWebsiteId } = useActiveProfile();
  const activeWebsite = websites.find(w => w.id === activeWebsiteId);
  const [clientWebsite, setClientWebsite] = useState<any>(() => activeWebsite || websites[0] || null);

  // Sync clientWebsite with activeWebsite whenever it changes
  useEffect(() => {
    if (activeWebsite) {
      setClientWebsite(activeWebsite);
    } else if (websites.length > 0) {
      setClientWebsite(websites[0]);
    }
  }, [activeWebsite, websites]);

  const [pushStatus, setPushStatus] = useState<"loading" | "subscribed" | "unsubscribed" | "unsupported">("loading");
  const [isProcessing, setIsProcessing] = useState(false);
  const [settings, setSettings] = useState<any>(initialSettings);
  const [isSaving, setIsSaving] = useState(false);
  const [isTestingSms, setIsTestingSms] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [activeTab, setActiveTab] = useState(isClient ? "general" : "push");

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab");
      if (tabParam) {
        setActiveTab(tabParam);
        return;
      }
    }
    if (isClient) {
      setActiveTab("general");
    }
  }, [isClient]);

  const saveClientWebsiteAlerts = async (phone: string, email: string) => {
    if (!clientWebsite) return;
    setIsSaving(true);
    try {
      const res = await fetch(`/api/websites/${clientWebsite.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adminPhone: phone, adminEmail: email }),
      });
      const data = await res.json();
      if (data.success) {
        setClientWebsite(data.website);
        toast.success("Alert settings saved successfully!");
      } else {
        toast.error("Failed to save alert settings.");
      }
    } catch (e) {
      console.error(e);
      toast.error("Network error.");
    } finally {
      setIsSaving(false);
    }
  };

  const saveClientWebsiteLogo = async (logoUrl: string | null) => {
    if (!clientWebsite) return;
    setIsSaving(true);
    try {
      const res = await fetch(`/api/websites/${clientWebsite.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoUrl }),
      });
      const data = await res.json();
      if (data.success) {
        setClientWebsite(data.website);
        toast.success("Logo updated successfully!");
      } else {
        toast.error("Failed to update logo.");
      }
    } catch (e) {
      console.error(e);
      toast.error("Network error.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveWebsiteAutoReply = async (fields: Record<string, any>) => {
    if (!clientWebsite?.id) return;
    setIsSaving(true);
    try {
      const res = await fetch(`/api/websites/${clientWebsite.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fields),
      });
      const data = await res.json();
      if (data.success) {
        setClientWebsite(data.website);
        toast.success("Settings saved!");
      } else {
        toast.error("Failed to save settings.");
      }
    } catch (e) {
      console.error(e);
      toast.error("Network error.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleClientImageUpload = (e: React.ChangeEvent<HTMLInputElement>, field: string, maxSize: number = 72) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    if (file.size > 10 * 1024 * 1024) {
      toast.error("Image is too large. Please select a smaller file.");
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let width = img.width;
        let height = img.height;
        if (width > height) {
          if (width > maxSize) {
            height = Math.round((height * maxSize) / width);
            width = maxSize;
          }
        } else {
          if (height > maxSize) {
            width = Math.round((width * maxSize) / height);
            height = maxSize;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const base64String = canvas.toDataURL("image/png");
          setClientWebsite((prev: any) => ({ ...prev, [field]: base64String }));
          saveClientWebsiteLogo(base64String);
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    if (initialSettings) {
      setSettings(initialSettings);
    }
  }, [initialSettings]);

  useEffect(() => {
    checkPushStatus();
    if (!initialSettings) {
      fetchSettings();
    }

    // Listen for PWA install prompt
    const handleBeforeInstallPrompt = (e: any) => {
      e.preventDefault();
      setInstallPrompt(e);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!installPrompt) {
      toast.error("Installation is not supported or already installed on this browser.");
      return;
    }
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === "accepted") {
      setInstallPrompt(null);
    }
  };

  const fetchSettings = async () => {
    try {
      const res = await fetch("/api/settings");
      const data = await res.json();
      if (data.success) {
        setSettings(data.settings);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const saveSettings = async (field: string, value: any) => {
    setIsSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: value }),
      });
      const data = await res.json();
      if (data.success) {
        setSettings(data.settings);
        toast.success("Settings saved!");
      } else {
        toast.error("Failed to save settings.");
      }
    } catch (e) {
      console.error(e);
      toast.error("Network error.");
    } finally {
      setIsSaving(false);
    }
  };

  const saveAllPushSettings = async () => {
    setIsSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pushTitleTemplate: settings?.pushTitleTemplate,
          pushBodyTemplate: settings?.pushBodyTemplate,
          pushCtaLabel: settings?.pushCtaLabel,
          pushCtaUrl: settings?.pushCtaUrl
        }),
      });
      const data = await res.json();
      if (data.success) {
        setSettings(data.settings);
        toast.success("Push Settings saved successfully!");
      } else {
        toast.error("Failed to save settings.");
      }
    } catch (e) {
      console.error(e);
      toast.error("Network error.");
    } finally {
      setIsSaving(false);
    }
  };

  const saveAllEmailSettings = async () => {
    setIsSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          emailProvider: settings?.emailProvider,
          emailApiKey: settings?.emailApiKey,
          fromEmailAddress: settings?.fromEmailAddress,
          fromEmailName: settings?.fromEmailName
        }),
      });
      const data = await res.json();
      if (data.success) {
        setSettings(data.settings);
        toast.success("Email Settings saved successfully!");
      } else {
        toast.error("Failed to save email settings.");
      }
    } catch (e) {
      console.error(e);
      toast.error("Network error.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestSms = async () => {
    if (!settings?.fast2smsApiKey || !settings?.adminPhone) {
      toast.error("Please save API Key and Admin Phone first.");
      return;
    }
    setIsTestingSms(true);
    try {
      const res = await fetch("/api/settings/test-sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          apiKey: settings.fast2smsApiKey, 
          phone: settings.adminPhone 
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success("Test SMS sent successfully!");
      } else {
        toast.error(data.error || "Failed to send test SMS.");
      }
    } catch (e) {
      console.error(e);
      toast.error("Network error while sending SMS.");
    } finally {
      setIsTestingSms(false);
    }
  };

  const checkPushStatus = async () => {
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      setPushStatus("unsupported");
      return;
    }

    try {
      const sw = await navigator.serviceWorker.ready;
      const sub = await sw.pushManager.getSubscription();
      if (sub) {
        setPushStatus("subscribed");
      } else {
        setPushStatus("unsubscribed");
      }
    } catch (e) {
      console.error(e);
      setPushStatus("unsupported");
    }
  };

  const handleSubscribe = async () => {
    setIsProcessing(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        toast.error("Notification permission denied by browser.");
        setIsProcessing(false);
        return;
      }

      const sw = await navigator.serviceWorker.ready;
      const subscription = await sw.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });

      await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription.toJSON()),
      });

      setPushStatus("subscribed");
      toast.success("Successfully enabled push notifications!");
    } catch (err) {
      console.error(err);
      toast.error("Failed to enable notifications.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleUnsubscribe = async () => {
    setIsProcessing(true);
    try {
      const sw = await navigator.serviceWorker.ready;
      const subscription = await sw.pushManager.getSubscription();
      if (subscription) {
        await subscription.unsubscribe();
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
      }
      setPushStatus("unsubscribed");
      toast.success("Notifications disabled for this device.");
    } catch (err) {
      console.error(err);
      toast.error("Failed to disable notifications.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleTestNotification = async () => {
    setIsProcessing(true);
    try {
      const res = await fetch("/api/push/test", { method: "POST" });
      if (res.ok) {
        toast.success("Test notification sent! Check your device.");
      } else {
        toast.error("Failed to send test notification.");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>, field: string, maxSize: number = 192) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    // Check if file is too large before even trying to read it (e.g. > 10MB)
    if (file.size > 10 * 1024 * 1024) {
      toast.error("Image is too large. Please select a smaller file.");
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let width = img.width;
        let height = img.height;
        if (width > height) {
          if (width > maxSize) {
            height = Math.round((height * maxSize) / width);
            width = maxSize;
          }
        } else {
          if (height > maxSize) {
            width = Math.round((width * maxSize) / height);
            height = maxSize;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const base64String = canvas.toDataURL("image/png");
          setSettings((prev: any) => ({ ...prev, [field]: base64String }));
          saveSettings(field, base64String);
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="flex flex-col h-full gap-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">Settings</h2>
        <p className="text-sm text-slate-500 mt-1">Configure your CRM preferences and integrations.</p>
      </div>

      {/* Active Profile Selector for Admins */}
      {!isClient && websites.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm animate-in fade-in duration-300">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-[15px] font-bold text-slate-900">Active Website Profile</h3>
              <p className="text-xs text-slate-500 mt-0.5">Select a website below to configure its alerts, logo, and integrations.</p>
            </div>
            <div className="px-2.5 py-1 bg-indigo-50 text-indigo-700 text-xs font-bold rounded-lg border border-indigo-100">
              {websites.length} Profile{websites.length === 1 ? '' : 's'}
            </div>
          </div>
          
          <div className="flex flex-nowrap overflow-x-auto gap-3 pb-2 snap-x hide-scrollbar">
            {websites.map(site => {
              const isActive = site.id === activeWebsiteId || site.id === clientWebsite?.id;
              return (
                <button
                  key={site.id}
                  onClick={() => {
                    setActiveWebsiteId(site.id);
                    setClientWebsite(site);
                  }}
                  className={`flex items-center gap-3 min-w-[220px] p-3 rounded-xl border-2 transition-all duration-200 snap-center text-left ${isActive ? "border-indigo-600 bg-indigo-50/50 shadow-sm" : "border-slate-100 bg-white hover:border-slate-300 hover:bg-slate-50 opacity-80 hover:opacity-100"}`}
                >
                  <div className="w-10 h-10 bg-white border border-slate-200 rounded-lg flex items-center justify-center overflow-hidden shrink-0">
                    {site.logoUrl ? (
                      <img src={site.logoUrl} alt={site.name} className="w-full h-full object-contain p-1" />
                    ) : (
                      <Globe className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                  <div className="overflow-hidden">
                    <p className={`text-sm font-bold truncate ${isActive ? "text-indigo-900" : "text-slate-800"}`}>
                      {site.name}
                    </p>
                    <p className={`text-[11px] font-medium truncate ${isActive ? "text-indigo-600" : "text-slate-400"}`}>
                      {site.domain}
                    </p>
                  </div>
                  {isActive && (
                    <div className="ml-auto flex items-center justify-center w-5 h-5 bg-indigo-600 rounded-full text-white shrink-0 shadow-sm">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Categorized Settings Navigation for Easy Discovery */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col lg:flex-row gap-4 lg:items-center lg:justify-between">
        {/* Group 1: Alerts & Auto-Replies */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 flex items-center gap-1.5">
            <BellRing className="w-3 h-3 text-indigo-500" /> Lead Alerts & Auto-Replies
          </span>
          <div className="flex flex-wrap gap-1.5">
            {isClient && (
              <button
                onClick={() => setActiveTab("general")}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === "general" ? "bg-indigo-600 text-white shadow-sm" : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/70"}`}
              >
                General Profile
              </button>
            )}
            <button
              onClick={() => setActiveTab("push")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === "push" ? "bg-indigo-600 text-white shadow-sm" : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/70"}`}
            >
              Push Notifications
            </button>
            <button
              onClick={() => setActiveTab("sms")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === "sms" ? "bg-indigo-600 text-white shadow-sm" : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/70"}`}
            >
              SMS Alerts
            </button>
            <button
              onClick={() => setActiveTab("admin-email")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === "admin-email" ? "bg-emerald-600 text-white shadow-sm" : "bg-emerald-50/60 text-emerald-700 hover:bg-emerald-100/70 border border-emerald-200"}`}
            >
              Admin Email Alerts
            </button>
            <button
              onClick={() => setActiveTab("customer-reply")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === "customer-reply" ? "bg-purple-600 text-white shadow-sm" : "bg-purple-50/60 text-purple-700 hover:bg-purple-100/70 border border-purple-200"}`}
            >
              Customer Auto-Reply
            </button>
            <button
              onClick={() => setActiveTab("security")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === "security" ? "bg-rose-600 text-white shadow-sm" : "bg-rose-50/60 text-rose-700 hover:bg-rose-100/70 border border-rose-200"}`}
            >
              Security &amp; CAPTCHA
            </button>
          </div>
        </div>

        <div className="hidden lg:block w-px h-10 bg-slate-200 shrink-0" />

        {/* Group 2: Website Connection Methods */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 flex items-center gap-1.5">
            <Code2 className="w-3 h-3 text-amber-500" /> Website Connection Methods
          </span>
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => setActiveTab("html")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === "html" ? "bg-[#E34F26] text-white shadow-sm" : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/70"}`}
            >
              JS Auto-Tracker
            </button>
            <button
              onClick={() => setActiveTab("wordpress")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === "wordpress" ? "bg-[#0073AA] text-white shadow-sm" : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/70"}`}
            >
              WP Plugin
            </button>
            <button
              onClick={() => setActiveTab("sheets")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === "sheets" ? "bg-[#0F9D58] text-white shadow-sm" : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/70"}`}
            >
              Google Sheets
            </button>
            <button
              onClick={() => setActiveTab("webhook")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === "webhook" ? "bg-indigo-600 text-white shadow-sm" : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/70"}`}
            >
              Webhook API
            </button>
          </div>
        </div>

        <div className="hidden lg:block w-px h-10 bg-slate-200 shrink-0" />

        {/* Group 3: System & App */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 flex items-center gap-1.5">
            <Smartphone className="w-3 h-3 text-slate-500" /> System & App
          </span>
          <div className="flex flex-wrap gap-1.5">
            {!isClient && (
              <button
                onClick={() => setActiveTab("email")}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === "email" ? "bg-slate-900 text-white shadow-sm" : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/70"}`}
              >
                SMTP / Email Config
              </button>
            )}
            <button
              onClick={() => setActiveTab("install")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === "install" ? "bg-slate-900 text-white shadow-sm" : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/70"}`}
            >
              App Install
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-5xl">
        {/* ─── PUSH NOTIFICATIONS TAB ─── */}
        {activeTab === "push" && (
          <div className="border border-slate-200 rounded-xl bg-white shadow-sm overflow-hidden mb-6">
            <div className="p-5 border-b border-slate-100 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-indigo-50 flex items-center justify-center">
                <BellRing className="h-5 w-5 text-indigo-600" />
              </div>
              <div>
                <h3 className="font-semibold text-slate-900">Push Notifications</h3>
                <p className="text-xs text-slate-500">Get instant alerts on your phone</p>
              </div>
            </div>

            <div className="p-5 flex flex-col gap-6">
              <div className="flex items-center justify-between bg-slate-50 p-4 rounded-lg border border-slate-100">
                <div className="flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-slate-400" />
                  <span className="text-sm font-medium text-slate-700">Device Status</span>
                </div>
                {pushStatus === "loading" && <span className="text-xs text-slate-400">Checking...</span>}
                {pushStatus === "unsupported" && <span className="text-xs text-red-500 font-medium">Not Supported</span>}
                {pushStatus === "subscribed" && <span className="text-xs text-emerald-600 bg-emerald-50 px-2 py-1 rounded font-semibold">Enabled</span>}
                {pushStatus === "unsubscribed" && <span className="text-xs text-slate-500 bg-slate-100 px-2 py-1 rounded font-medium">Disabled</span>}
              </div>

              {/* iOS Style Toggle Row */}
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">Allow Notifications</h4>
                  <p className="text-xs text-slate-500 mt-0.5">Receive alerts when new leads arrive</p>
                </div>
                
                {pushStatus === "unsupported" ? (
                  <span className="text-xs font-semibold text-red-500">Unavailable</span>
                ) : (
                  <button
                    onClick={pushStatus === "subscribed" ? handleUnsubscribe : handleSubscribe}
                    disabled={isProcessing || pushStatus === "loading"}
                    className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-2 disabled:opacity-50 ${
                      pushStatus === "subscribed" ? "bg-indigo-600" : "bg-slate-200"
                    }`}
                    role="switch"
                    aria-checked={pushStatus === "subscribed"}
                  >
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                        pushStatus === "subscribed" ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                )}
              </div>

              {pushStatus === "unsupported" && (
                <p className="text-xs text-amber-600 bg-amber-50 p-3 rounded-lg border border-amber-100">
                  <strong>Action Required:</strong> If you are on an iPhone, you must tap the Share icon and select <strong>"Add to Home Screen"</strong> to enable notifications.
                </p>
              )}

              {pushStatus === "subscribed" && (
                <div className="pt-4 border-t border-slate-100">
                  <Button 
                    onClick={handleTestNotification} 
                    disabled={isProcessing}
                    variant="outline"
                    className="w-full sm:w-auto border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                  >
                    Send Test Notification
                  </Button>
                </div>
              )}

              {!isClient && (
                <>
                  <div className="h-px bg-slate-100 my-2" />
                  
                  <h4 className="text-sm font-semibold text-slate-900">Customization</h4>
                  
                  <div className="flex flex-col gap-2">
                    <label className="text-sm font-medium text-slate-700">Notification Title Template</label>
                    <input 
                      type="text" 
                      value={settings?.pushTitleTemplate || ""} 
                      onChange={(e) => setSettings({...settings, pushTitleTemplate: e.target.value})}
                      onBlur={(e) => saveSettings("pushTitleTemplate", e.target.value)}
                      placeholder="🔥 New Lead Alert!"
                      className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors"
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <label className="text-sm font-medium text-slate-700">Notification Body Template</label>
                    <input 
                      type="text" 
                      value={settings?.pushBodyTemplate || ""} 
                      onChange={(e) => setSettings({...settings, pushBodyTemplate: e.target.value})}
                      onBlur={(e) => saveSettings("pushBodyTemplate", e.target.value)}
                      placeholder="You have a new lead: {{name}}"
                      className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors"
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <label className="text-sm font-medium text-slate-700">Notification Main Icon</label>
                    <div className="flex gap-3 items-center">
                      {settings?.pushIconUrl && (
                        <div className="relative group shrink-0">
                          <img src={settings.pushIconUrl} alt="icon" className="w-10 h-10 object-cover rounded border border-slate-200 bg-white" />
                          <button 
                            onClick={() => {
                              setSettings({...settings, pushIconUrl: ""});
                              saveSettings("pushIconUrl", "");
                            }}
                            className="absolute -top-2 -right-2 bg-red-100 text-red-600 hover:bg-red-200 rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                            title="Delete Icon"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      <input 
                        type="file" 
                        accept="image/png, image/jpeg, image/webp"
                        onChange={(e) => handleImageUpload(e, "pushIconUrl", 192)}
                        className="w-full text-sm rounded-lg border border-slate-200 px-3 py-1.5 outline-none focus:border-indigo-500 transition-colors cursor-pointer file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100"
                      />
                    </div>
                    <p className="text-xs text-slate-500">Upload an image (PNG/JPEG). This is the large colorful icon displayed in the notification body.</p>
                  </div>

                  <div className="flex flex-col gap-2">
                    <label className="text-sm font-medium text-slate-700">Badge Icon (Small Monochrome)</label>
                    <div className="flex gap-3 items-center">
                      {settings?.pushBadgeUrl && (
                        <div className="relative group shrink-0 w-10 h-10 rounded border border-slate-200 bg-slate-900 flex items-center justify-center">
                          <img src={settings.pushBadgeUrl} alt="badge" className="w-6 h-6 object-contain" />
                          <button 
                            onClick={() => {
                              setSettings({...settings, pushBadgeUrl: ""});
                              saveSettings("pushBadgeUrl", "");
                            }}
                            className="absolute -top-2 -right-2 bg-red-100 text-red-600 hover:bg-red-200 rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                            title="Delete Badge"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      <input 
                        type="file" 
                        accept="image/png, image/webp"
                        onChange={(e) => handleImageUpload(e, "pushBadgeUrl", 72)}
                        className="w-full text-sm rounded-lg border border-slate-200 px-3 py-1.5 outline-none focus:border-indigo-500 transition-colors cursor-pointer file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100"
                      />
                    </div>
                    <p className="text-xs text-slate-500">Upload a monochrome image with a transparent background for the Android status bar.</p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="flex flex-col gap-2">
                      <label className="text-sm font-medium text-slate-700">Button Label</label>
                      <input 
                        type="text" 
                        value={settings?.pushCtaLabel || ""} 
                        onChange={(e) => setSettings({...settings, pushCtaLabel: e.target.value})}
                        onBlur={(e) => saveSettings("pushCtaLabel", e.target.value)}
                        placeholder="View Lead"
                        className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors"
                      />
                    </div>
                    <div className="flex flex-col gap-2">
                      <label className="text-sm font-medium text-slate-700">Button Redirect URL</label>
                      <input 
                        type="text" 
                        value={settings?.pushCtaUrl || ""} 
                        onChange={(e) => setSettings({...settings, pushCtaUrl: e.target.value})}
                        onBlur={(e) => saveSettings("pushCtaUrl", e.target.value)}
                        placeholder="/client/[websiteId]"
                        className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors"
                      />
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-100 mt-2">
                    <button
                      onClick={saveAllPushSettings}
                      disabled={isSaving}
                      className="w-full sm:w-auto py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm transition-colors disabled:opacity-50"
                    >
                      {isSaving ? "Saving..." : "Save Push Settings"}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* ─── LEAD ALERTS (SMS) TAB ─── */}
        {activeTab === "sms" && (
          <div className="border border-slate-200 rounded-xl bg-white shadow-sm overflow-hidden h-fit mb-6">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-indigo-50 flex items-center justify-center">
                  <BellRing className="h-5 w-5 text-indigo-600" />
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900">Lead Alerts (SMS & Global Templates)</h3>
                  <p className="text-xs text-slate-500">Configure phone SMS alerts and global provider settings</p>
                </div>
              </div>
              <button
                onClick={() => setActiveTab("admin-email")}
                className="text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-lg transition-colors"
              >
                Customize Admin Email →
              </button>
            </div>

            <div className="p-5 flex flex-col gap-5 text-left">
              <div className="bg-emerald-50 border border-emerald-100 p-4 rounded-lg text-emerald-800 text-xs leading-relaxed">
                <strong>Instant alerts setup!</strong> Configure the notifications you want to receive automatically when a new lead is captured for {clientWebsite?.name || "this profile"}.
              </div>

              {/* SMS Alerts Toggle */}
              <div className="flex items-center justify-between bg-slate-50 p-4 rounded-lg border border-slate-100">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">Enable SMS Alerts</h4>
                  <p className="text-xs text-slate-500 mt-0.5">Receive an instant text message when a new lead arrives</p>
                </div>
                <button
                  onClick={() => {
                    const newVal = !clientWebsite?.smsAlertsEnabled;
                    setClientWebsite({...clientWebsite, smsAlertsEnabled: newVal});
                    fetch(`/api/websites/${clientWebsite?.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ smsAlertsEnabled: newVal }),
                    });
                  }}
                  disabled={isSaving || !clientWebsite}
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-2 disabled:opacity-50 ${
                    clientWebsite?.smsAlertsEnabled !== false ? "bg-indigo-600" : "bg-slate-200"
                  }`}
                  role="switch"
                  aria-checked={clientWebsite?.smsAlertsEnabled !== false}
                >
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                      clientWebsite?.smsAlertsEnabled !== false ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              {clientWebsite?.smsAlertsEnabled !== false && (
                <div className="flex flex-col gap-2">
                  <label className="text-sm font-medium text-slate-700">Phone Number (SMS)</label>
                  <input 
                    type="text" 
                    value={clientWebsite?.adminPhone || ""} 
                    onChange={(e) => setClientWebsite({...clientWebsite, adminPhone: e.target.value})}
                    onBlur={(e) => {
                      fetch(`/api/websites/${clientWebsite?.id}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ adminPhone: e.target.value }),
                      });
                    }}
                    placeholder="e.g. 9876543210"
                    className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors"
                  />
                  <p className="text-xs text-slate-500">The mobile number to receive lead SMS alerts.</p>
                </div>
              )}

              {/* Email Alerts Toggle */}
              <div className="flex items-center justify-between bg-slate-50 p-4 rounded-lg border border-slate-100 mt-2">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">Enable Email Alerts</h4>
                  <p className="text-xs text-slate-500 mt-0.5">Receive full lead data via Email instantly</p>
                </div>
                <button
                  onClick={() => {
                    const newVal = !clientWebsite?.emailAlertsEnabled;
                    setClientWebsite({...clientWebsite, emailAlertsEnabled: newVal});
                    fetch(`/api/websites/${clientWebsite?.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ emailAlertsEnabled: newVal }),
                    });
                  }}
                  disabled={isSaving || !clientWebsite}
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-2 disabled:opacity-50 ${
                    clientWebsite?.emailAlertsEnabled ? "bg-indigo-600" : "bg-slate-200"
                  }`}
                  role="switch"
                  aria-checked={clientWebsite?.emailAlertsEnabled || false}
                >
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                      clientWebsite?.emailAlertsEnabled ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              {clientWebsite?.emailAlertsEnabled && (
                <div className="flex flex-col gap-2">
                  <label className="text-sm font-medium text-slate-700">Email Address(es)</label>
                  <input 
                    type="text" 
                    value={clientWebsite?.adminEmail || ""} 
                    onChange={(e) => setClientWebsite({...clientWebsite, adminEmail: e.target.value})}
                    onBlur={(e) => {
                      fetch(`/api/websites/${clientWebsite?.id}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ adminEmail: e.target.value }),
                      });
                    }}
                    placeholder="admin@example.com, sales@example.com"
                    className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors"
                  />
                  <p className="text-xs text-slate-500">Comma-separated email address(es) to receive lead notifications.</p>
                </div>
              )}

              <div className="h-px bg-slate-100 my-2" />

              {/* Global SMS Settings (Admin Only) */}
              {!isClient && (
                <div className="flex flex-col gap-5 mt-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">Global SMS Provider Settings</h4>
                      <p className="text-xs text-slate-500 mt-0.5">Configure the Fast2SMS API key and message template for all profiles</p>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <label className="text-sm font-medium text-slate-700">Fast2SMS API Key</label>
                    <input 
                      type="password" 
                      value={settings?.fast2smsApiKey || ""} 
                      onChange={(e) => setSettings({...settings, fast2smsApiKey: e.target.value})}
                      onBlur={(e) => saveSettings("fast2smsApiKey", e.target.value)}
                      placeholder="Enter your Fast2SMS API Key"
                      className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors"
                    />
                    <p className="text-xs text-slate-500">Sign up on Fast2SMS.com to get your key.</p>
                  </div>

                  <div className="flex flex-col gap-2">
                    <label className="text-sm font-medium text-slate-700">Global SMS Alert Template</label>
                    <textarea 
                      value={settings?.smsTemplate || ""} 
                      onChange={(e) => setSettings({...settings, smsTemplate: e.target.value})}
                      onBlur={(e) => saveSettings("smsTemplate", e.target.value)}
                      rows={3}
                      placeholder="🔥 New Lead: {{name}} has submitted a form!"
                      className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors resize-none font-mono"
                    />
                    <p className="text-xs text-slate-500">Variables available: {"{{name}}, {{source}}"}</p>
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-3 mt-2 pt-4 border-t border-slate-100">
                <button
                  onClick={() => {
                    saveSettings("fast2smsApiKey", settings?.fast2smsApiKey);
                    saveSettings("adminPhone", settings?.adminPhone);
                    saveSettings("smsTemplate", settings?.smsTemplate);
                    toast.success("Alert Settings saved successfully!");
                  }}
                  disabled={isSaving}
                  className="flex-1 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm transition-colors disabled:opacity-50"
                >
                  {isSaving ? "Saving..." : "Save Alert Settings"}
                </button>
                {settings?.smsAutoReplyEnabled && (
                  <button
                    onClick={handleTestSms}
                    disabled={isTestingSms || isSaving}
                    className="flex-1 py-2.5 px-4 bg-white border border-indigo-200 hover:bg-indigo-50 text-indigo-700 text-sm font-semibold rounded-lg shadow-sm transition-colors disabled:opacity-50"
                  >
                    {isTestingSms ? "Sending..." : "Test SMS"}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ─── ADMIN EMAIL (INSTANT LEAD ALERTS) TAB ─── */}
        {activeTab === "admin-email" && (
          <div className="border border-slate-200 rounded-xl bg-white shadow-sm overflow-hidden mb-6">
            <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center shrink-0">
                  <ShieldCheck className="h-5 w-5 text-emerald-600" />
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900">Admin / Client Instant Lead Alert Email</h3>
                  <p className="text-xs text-slate-500">Customize the Rankved Healthcare Martech branded email sent to you or your client when a new lead arrives</p>
                </div>
              </div>
              {clientWebsite && (
                <span className="text-xs font-bold px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg shrink-0 self-start sm:self-auto">
                  {clientWebsite.name}
                </span>
              )}
            </div>

            <div className="p-5 flex flex-col gap-6">
              {/* Toggle Card */}
              <div className="flex items-center justify-between bg-emerald-50/50 border border-emerald-100 rounded-xl p-4">
                <div className="space-y-0.5">
                  <h4 className="font-semibold text-slate-900 text-sm">Enable Instant Admin / Client Email Alerts</h4>
                  <p className="text-xs text-slate-500">
                    When enabled, full lead details are sent immediately with Rankved Healthcare Martech branding.
                  </p>
                </div>
                <Switch 
                  checked={clientWebsite?.emailAlertsEnabled ?? false} 
                  onCheckedChange={(checked) => {
                    setClientWebsite({ ...clientWebsite, emailAlertsEnabled: checked });
                    handleSaveWebsiteAutoReply({ emailAlertsEnabled: checked });
                  }}
                />
              </div>

              {/* Form & Live Preview Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                {/* Configuration Inputs */}
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-700">Recipient Email Address(es)</label>
                    <input 
                      type="text"
                      value={clientWebsite?.adminEmail || ""}
                      onChange={(e) => setClientWebsite({ ...clientWebsite, adminEmail: e.target.value })}
                      onBlur={(e) => handleSaveWebsiteAutoReply({ adminEmail: e.target.value })}
                      placeholder="client@clinic.com, admin@rankved.com"
                      className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-emerald-500 font-medium"
                    />
                    <p className="text-[11px] text-slate-400">Supports multiple comma-separated email addresses.</p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-700">Email Subject Line</label>
                      <span className="text-[11px] text-slate-400">Supports {`{{name}}`}, {`{{website}}`}, {`{{source}}`}</span>
                    </div>
                    <input 
                      type="text"
                      value={clientWebsite?.adminEmailSubject || `New Patient / Lead Enquiry: {{name}} via {{website}}`}
                      onChange={(e) => setClientWebsite({ ...clientWebsite, adminEmailSubject: e.target.value })}
                      onBlur={(e) => handleSaveWebsiteAutoReply({ adminEmailSubject: e.target.value })}
                      className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-emerald-500 font-medium"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-700">Source Website Notice Banner</label>
                      <span className="text-[11px] text-slate-400">Supports {`{{website}}`}, {`{{domain}}`}, {`{{source}}`}</span>
                    </div>
                    <input 
                      type="text"
                      value={clientWebsite?.adminEmailSourceNote || `Note: You received this lead directly from your official website ({{website}} - {{domain}}).`}
                      onChange={(e) => setClientWebsite({ ...clientWebsite, adminEmailSourceNote: e.target.value })}
                      onBlur={(e) => handleSaveWebsiteAutoReply({ adminEmailSourceNote: e.target.value })}
                      className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-700">Introductory Message Body</label>
                      <span className="text-[11px] text-slate-400">Supports {`{{name}}`}, {`{{website}}`}</span>
                    </div>
                    <textarea 
                      rows={4}
                      value={clientWebsite?.adminEmailMessage || `Hello Team,\n\nA new enquiry has been captured and verified by Rankved Healthcare Martech from {{website}}. Please review the complete submission details below and connect with {{name}} at the earliest for maximum conversion.`}
                      onChange={(e) => setClientWebsite({ ...clientWebsite, adminEmailMessage: e.target.value })}
                      onBlur={(e) => handleSaveWebsiteAutoReply({ adminEmailMessage: e.target.value })}
                      className="w-full text-sm rounded-lg border border-slate-200 p-3 outline-none focus:border-emerald-500 leading-relaxed resize-none font-sans"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-700">CTA Button Text</label>
                      <input 
                        type="text"
                        value={clientWebsite?.adminEmailCtaLabel || "Open Lead in Rankved CRM →"}
                        onChange={(e) => setClientWebsite({ ...clientWebsite, adminEmailCtaLabel: e.target.value })}
                        onBlur={(e) => handleSaveWebsiteAutoReply({ adminEmailCtaLabel: e.target.value })}
                        className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-700">CTA Button Link</label>
                      <input 
                        type="text"
                        value={clientWebsite?.adminEmailCtaUrl || "https://crm.rankved.com/leads"}
                        onChange={(e) => setClientWebsite({ ...clientWebsite, adminEmailCtaUrl: e.target.value })}
                        onBlur={(e) => handleSaveWebsiteAutoReply({ adminEmailCtaUrl: e.target.value })}
                        className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>

                  <div className="pt-2">
                    <Button 
                      disabled={isSaving} 
                      className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                      onClick={() => {
                        handleSaveWebsiteAutoReply({
                          emailAlertsEnabled: clientWebsite?.emailAlertsEnabled,
                          adminEmail: clientWebsite?.adminEmail,
                          adminEmailSubject: clientWebsite?.adminEmailSubject,
                          adminEmailSourceNote: clientWebsite?.adminEmailSourceNote,
                          adminEmailMessage: clientWebsite?.adminEmailMessage,
                          adminEmailCtaLabel: clientWebsite?.adminEmailCtaLabel,
                          adminEmailCtaUrl: clientWebsite?.adminEmailCtaUrl,
                        });
                      }}
                    >
                      <Save className="w-4 h-4 mr-2" /> Save Admin Email Settings
                    </Button>
                  </div>
                </div>

                {/* Live Preview Box */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-emerald-600" /> Rankved Healthcare Martech Live Preview
                    </span>
                    <span className="text-[11px] text-slate-400">Updates live</span>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                    {/* Rankved Header */}
                    <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-white">
                      <div className="flex items-center gap-2.5">
                        <img 
                          src="https://rankved.com/wp-content/uploads/2025/04/Rankved-Logo-Official-Black.avif" 
                          alt="Rankved" 
                          className="h-7 w-auto object-contain"
                        />
                        <div className="border-l border-slate-200 pl-2.5">
                          <div className="text-[11px] font-extrabold text-slate-900 uppercase tracking-wider">Rankved Healthcare Martech</div>
                          <div className="text-[10px] text-emerald-600 font-semibold">Verified Lead Dispatch System</div>
                        </div>
                      </div>
                      <span className="text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full">
                        INSTANT ALERT
                      </span>
                    </div>

                    {/* Source Website Notice Banner */}
                    <div className="bg-indigo-50/80 border-b border-indigo-100 px-4 py-2.5 text-[11px] font-semibold text-indigo-900 flex items-center gap-2">
                      <Globe className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      <span>
                        {(clientWebsite?.adminEmailSourceNote || "Note: You received this lead directly from your official website ({{website}} - {{domain}}).")
                          .replace(/{{website}}/g, clientWebsite?.name || "Your Website")
                          .replace(/{{domain}}/g, clientWebsite?.domain || "yourwebsite.com")
                          .replace(/{{source}}/g, "Appointment Form")}
                      </span>
                    </div>

                    {/* Body */}
                    <div className="p-4 space-y-3.5 text-xs text-slate-700 leading-relaxed">
                      <div className="whitespace-pre-line text-slate-800 font-medium">
                        {(clientWebsite?.adminEmailMessage || "Hello Team,\n\nA new enquiry has been captured and verified by Rankved Healthcare Martech from {{website}}. Please review the complete submission details below and connect with {{name}} at the earliest for maximum conversion.")
                          .replace(/{{name}}/g, "Aarav Sharma")
                          .replace(/{{website}}/g, clientWebsite?.name || "Your Website")
                          .replace(/{{domain}}/g, clientWebsite?.domain || "yourwebsite.com")
                          .replace(/{{source}}/g, "Appointment Form")}
                      </div>

                      {/* Lead Table Preview */}
                      <div className="border border-slate-200 rounded-lg overflow-hidden text-[11px]">
                        <div className="bg-slate-50 px-3 py-1.5 font-bold text-slate-700 border-b border-slate-200 uppercase tracking-wider text-[10px]">
                          Lead Details ({clientWebsite?.name || "Website"})
                        </div>
                        <div className="divide-y divide-slate-100">
                          <div className="flex justify-between px-3 py-1.5"><span className="text-slate-500">Patient / Lead Name</span><span className="font-bold text-slate-900">Aarav Sharma</span></div>
                          <div className="flex justify-between px-3 py-1.5"><span className="text-slate-500">Phone Number</span><span className="font-bold text-emerald-700">+91 98765 43210</span></div>
                          <div className="flex justify-between px-3 py-1.5"><span className="text-slate-500">Email Address</span><span className="font-medium text-slate-800">aarav.sharma@example.com</span></div>
                          <div className="flex justify-between px-3 py-1.5"><span className="text-slate-500">Department / Query</span><span className="font-medium text-slate-800">Cardiology Consultation</span></div>
                          <div className="flex justify-between px-3 py-1.5"><span className="text-slate-500">Source Website</span><span className="font-semibold text-indigo-700">{clientWebsite?.name || "Your Website"} ({clientWebsite?.domain || "domain.com"})</span></div>
                        </div>
                      </div>

                      {/* CTA Button Preview */}
                      <div className="pt-1 text-center">
                        <span className="inline-flex items-center gap-1.5 bg-slate-900 text-white text-[11px] font-bold px-4 py-2 rounded-lg shadow-sm">
                          {clientWebsite?.adminEmailCtaLabel || "Open Lead in Rankved CRM →"}
                          <ExternalLink className="w-3 h-3" />
                        </span>
                      </div>

                      <div className="text-center pt-2 border-t border-slate-100 text-[10px] text-slate-400">
                        Powered by <strong>Rankved Healthcare Martech</strong> · Automated Lead Intelligence & Dispatch
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ─── CUSTOMER AUTO-REPLY TAB ─── */}
        {activeTab === "customer-reply" && (
          <div className="border border-slate-200 rounded-xl bg-white shadow-sm overflow-hidden mb-6">
            <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-purple-50 flex items-center justify-center shrink-0">
                  <Mail className="h-5 w-5 text-purple-600" />
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900">Customer Auto-Reply (Visitor Confirmation)</h3>
                  <p className="text-xs text-slate-500">Configure what the visitor receives immediately after submitting any form on your site</p>
                </div>
              </div>
              {clientWebsite && (
                <span className="text-xs font-bold px-2.5 py-1 bg-purple-50 text-purple-700 border border-purple-200 rounded-lg shrink-0 self-start sm:self-auto">
                  {clientWebsite.name}
                </span>
              )}
            </div>

            <div className="p-5 flex flex-col gap-6">
              {/* Toggle Card */}
              <div className="flex items-center justify-between bg-purple-50/50 border border-purple-100 rounded-xl p-4">
                <div className="space-y-0.5">
                  <h4 className="font-semibold text-slate-900 text-sm">Enable Confirmation Email to Visitors</h4>
                  <p className="text-xs text-slate-500">
                    When enabled, any visitor who submits a form with their email receives an instant confirmation.
                  </p>
                </div>
                <Switch 
                  checked={clientWebsite?.customerAutoReplyEnabled ?? false} 
                  onCheckedChange={(checked) => {
                    setClientWebsite({ ...clientWebsite, customerAutoReplyEnabled: checked });
                    handleSaveWebsiteAutoReply({ customerAutoReplyEnabled: checked });
                  }}
                />
              </div>

              {/* Form & Live Preview Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                {/* Configuration Inputs */}
                <div className="space-y-4">
                  {/* Subject Line */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-700">Email Subject Line</label>
                    <input 
                      type="text"
                      value={clientWebsite?.customerEmailSubject || `We have received your enquiry - ${clientWebsite?.name || 'Our Team'}`}
                      onChange={(e) => setClientWebsite({ ...clientWebsite, customerEmailSubject: e.target.value })}
                      onBlur={(e) => handleSaveWebsiteAutoReply({ customerEmailSubject: e.target.value })}
                      placeholder="e.g. We have received your enquiry - Medisyn"
                      className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-purple-500 font-medium"
                    />
                  </div>

                  {/* Message Body */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-700">Personalized Message Body</label>
                      <span className="text-[11px] text-slate-400">Supports {`{{name}}`}, {`{{company}}`}</span>
                    </div>
                    <textarea 
                      rows={5}
                      value={clientWebsite?.customerEmailMessage || `Dear {{name}},\n\nThank you for reaching out to {{company}}. We have successfully received your enquiry.\n\nOur specialized team is reviewing your information and will contact you shortly.`}
                      onChange={(e) => setClientWebsite({ ...clientWebsite, customerEmailMessage: e.target.value })}
                      onBlur={(e) => handleSaveWebsiteAutoReply({ customerEmailMessage: e.target.value })}
                      className="w-full text-sm rounded-lg border border-slate-200 p-3 outline-none focus:border-purple-500 leading-relaxed resize-none font-sans"
                    />
                  </div>

                  {/* Working Hours / Response Window */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-purple-600" /> Working Hours / Response Window
                    </label>
                    <input 
                      type="text"
                      value={clientWebsite?.customerWorkingHours || "Mon - Sat: 9:00 AM - 7:00 PM"}
                      onChange={(e) => setClientWebsite({ ...clientWebsite, customerWorkingHours: e.target.value })}
                      onBlur={(e) => handleSaveWebsiteAutoReply({ customerWorkingHours: e.target.value })}
                      placeholder="e.g. Mon - Sat: 9:00 AM - 7:00 PM"
                      className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-purple-500"
                    />
                    <p className="text-[11px] text-slate-400">
                      Informs visitors of your operating hours during which your team will contact them.
                    </p>
                  </div>

                  <div className="pt-2">
                    <Button 
                      disabled={isSaving} 
                      className="w-full bg-purple-600 hover:bg-purple-700 text-white font-semibold"
                      onClick={() => {
                        handleSaveWebsiteAutoReply({
                          customerEmailSubject: clientWebsite?.customerEmailSubject,
                          customerEmailMessage: clientWebsite?.customerEmailMessage,
                          customerWorkingHours: clientWebsite?.customerWorkingHours,
                        });
                      }}
                    >
                      <Save className="w-4 h-4 mr-2" /> Save Auto-Reply Settings
                    </Button>
                  </div>
                </div>

                {/* Live Preview Box */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-purple-600" /> Visitor Email Live Preview
                    </span>
                    <span className="text-[11px] text-slate-400">Updates live</span>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                    {/* Header */}
                    <div className="bg-gradient-to-r from-purple-600 to-indigo-600 p-4 text-center text-white">
                      <h4 className="font-bold text-base tracking-tight">{clientWebsite?.name || "Our Team"}</h4>
                      <p className="text-[11px] text-purple-100 mt-0.5">Details Received · We Will Contact You Soon</p>
                    </div>

                    {/* Content */}
                    <div className="p-4 space-y-3.5 text-slate-700 text-xs leading-relaxed">
                      <div className="whitespace-pre-line text-slate-800 font-medium">
                        {(clientWebsite?.customerEmailMessage || "Dear John Doe,\n\nThank you for reaching out to {{company}}. We have successfully received your enquiry.\n\nOur specialized team is reviewing your information and will contact you shortly.")
                          .replace(/{{name}}/g, "John Doe")
                          .replace(/{{company}}/g, clientWebsite?.name || "Our Team")}
                      </div>

                      {/* Summary Box */}
                      <div className="bg-slate-50 border border-slate-100 rounded-lg p-3 space-y-1 text-[11px]">
                        <p className="font-bold uppercase text-slate-500 text-[10px] tracking-wider">Summary of Your Submission:</p>
                        <div className="space-y-0.5 text-slate-600">
                          <div>• <strong>Name:</strong> John Doe</div>
                          <div>• <strong>Phone:</strong> +91 98765 43210</div>
                          <div>• <strong>Location:</strong> Mohali, Punjab</div>
                          <div>• <strong>Status:</strong> <span className="text-emerald-600 font-semibold">Received & In Queue</span></div>
                          <div>• <strong>Date Received:</strong> {new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</div>
                        </div>
                      </div>

                      {/* Response Window Badge */}
                      <div className="p-2.5 bg-emerald-50/80 border border-emerald-200/70 rounded-lg text-emerald-800 text-[11px] flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span><strong>Response Window:</strong> Our team will contact you during working hours ({clientWebsite?.customerWorkingHours || "Mon - Sat: 9:00 AM - 7:00 PM"}).</span>
                      </div>

                      <div className="text-center pt-2 border-t border-slate-100 text-[10px] text-slate-400">
                        Automated confirmation sent by {clientWebsite?.name || "Our Team"}. You do not need to reply to this email.
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ─── EMAIL CONFIG TAB ─── */}
        {activeTab === "email" && !isClient && (
          <div className="border border-slate-200 rounded-xl bg-white shadow-sm overflow-hidden mb-6">
            <div className="p-5 border-b border-slate-100 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-indigo-50 flex items-center justify-center">
                <Mail className="h-5 w-5 text-indigo-600" />
              </div>
              <div>
                <h3 className="font-semibold text-slate-900">Email Configuration</h3>
                <p className="text-xs text-slate-500">Configure Resend or SMTP to send emails to leads</p>
              </div>
            </div>

            <div className="p-5 flex flex-col gap-5 text-left">
              <div className="bg-blue-50 border border-blue-100 p-4 rounded-lg text-blue-800 text-[13px] leading-relaxed flex flex-col gap-2">
                <p><strong>How to configure Resend Email:</strong></p>
                <ul className="list-disc pl-5 flex flex-col gap-1">
                  <li><strong>Testing:</strong> If you don't have a custom domain yet, set your From Address to <code>onboarding@resend.dev</code>. You can <strong>only</strong> send emails to your own email address.</li>
                  <li><strong>Production:</strong> To send emails to your leads, you must use a custom domain. Go to your <a href="https://resend.com/domains" target="_blank" rel="noreferrer" className="text-blue-600 font-bold hover:underline">Resend Dashboard → Domains</a>, add your domain, and add the provided DNS records to your domain provider (e.g., GoDaddy, Namecheap) to verify it.</li>
                </ul>
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-sm font-medium text-slate-700">Email Provider</label>
                <select
                  value={settings?.emailProvider || "RESEND"}
                  onChange={(e) => setSettings({...settings, emailProvider: e.target.value})}
                  onBlur={(e) => saveSettings("emailProvider", e.target.value)}
                  className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors"
                >
                  <option value="RESEND">Resend API</option>
                  <option value="SMTP">SMTP (Coming Soon)</option>
                </select>
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-sm font-medium text-slate-700">Provider API Key (e.g. Resend)</label>
                <input 
                  type="text" 
                  autoComplete="off"
                  data-1p-ignore
                  value={settings?.emailApiKey || ""} 
                  onChange={(e) => setSettings({...settings, emailApiKey: e.target.value})}
                  onBlur={(e) => saveSettings("emailApiKey", e.target.value)}
                  placeholder="re_..."
                  className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors font-mono"
                />
                <p className="text-xs text-slate-500">Securely stored and used to authenticate API requests.</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-2">
                  <label className="text-sm font-medium text-slate-700">From Name</label>
                  <input 
                    type="text" 
                    value={settings?.fromEmailName || ""} 
                    onChange={(e) => setSettings({...settings, fromEmailName: e.target.value})}
                    onBlur={(e) => saveSettings("fromEmailName", e.target.value)}
                    placeholder="LeadFlow CRM"
                    className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors"
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <label className="text-sm font-medium text-slate-700">From Email Address</label>
                  <input 
                    type="text" 
                    value={settings?.fromEmailAddress || ""} 
                    onChange={(e) => setSettings({...settings, fromEmailAddress: e.target.value})}
                    onBlur={(e) => saveSettings("fromEmailAddress", e.target.value)}
                    placeholder="hello@yourdomain.com"
                    className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 mt-2">
                <button
                  onClick={saveAllEmailSettings}
                  disabled={isSaving}
                  className="w-full sm:w-auto py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm transition-colors disabled:opacity-50"
                >
                  {isSaving ? "Saving..." : "Save Email Settings"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ─── APP INSTALLATION TAB ─── */}
        {activeTab === "install" && (
          <div className="border border-slate-200 rounded-xl bg-white shadow-sm overflow-hidden mb-6">
            <div className="p-5 border-b border-slate-100 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-indigo-50 flex items-center justify-center">
                <Smartphone className="h-5 w-5 text-indigo-600" />
              </div>
              <div>
                <h3 className="font-semibold text-slate-900">Install Mobile App</h3>
                <p className="text-xs text-slate-500">Add LeadFlow to your home screen</p>
              </div>
            </div>

            <div className="p-6">
              {installPrompt ? (
                <div className="flex flex-col items-center justify-center text-center py-6">
                  <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 shadow-lg mb-6 flex items-center justify-center text-white font-bold text-2xl">
                    LF
                  </div>
                  <h4 className="text-lg font-bold text-slate-900 mb-2">Ready to Install</h4>
                  <p className="text-slate-500 text-sm max-w-sm mb-6">
                    Install LeadFlow as a native app on your device for the best experience.
                  </p>
                  <button 
                    onClick={async () => {
                      installPrompt.prompt();
                      const { outcome } = await installPrompt.userChoice;
                      if (outcome === 'accepted') {
                        setInstallPrompt(null);
                        toast.success("App installation started!");
                      }
                    }}
                    className="w-full sm:w-auto px-8 py-2.5 bg-indigo-600 text-white font-semibold rounded-lg"
                  >
                    Install App Now
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center text-center py-6">
                  <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mb-4">
                    <Smartphone className="w-6 h-6 text-slate-400" />
                  </div>
                  <h4 className="text-slate-900 font-medium mb-1">App Already Installed or Not Supported</h4>
                  <p className="text-slate-500 text-sm max-w-sm">
                    If you are on an iPhone, tap the Share button and select "Add to Home Screen".
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ─── GENERAL SETTINGS TAB (CLIENT ONLY) ─── */}
        {activeTab === "general" && isClient && (
          <div className="border border-slate-200 rounded-xl bg-white shadow-sm overflow-hidden mb-6">
            <div className="p-5 border-b border-slate-100 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-indigo-50 flex items-center justify-center">
                <ImageIcon className="h-5 w-5 text-indigo-600" />
              </div>
              <div>
                <h3 className="font-semibold text-slate-900">General Settings</h3>
                <p className="text-xs text-slate-500">Update your website preferences and branding</p>
              </div>
            </div>

            <div className="p-5 flex flex-col gap-6 text-left">
              <div className="flex flex-col gap-2">
                <label className="text-sm font-medium text-slate-700">Client Logo (Badge Icon)</label>
                <div className="flex gap-4 items-center mt-2">
                  <div className="w-16 h-16 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-center relative overflow-hidden group">
                    {clientWebsite?.logoUrl ? (
                      <>
                        <img src={clientWebsite.logoUrl} alt="Logo" className="w-full h-full object-contain p-1" />
                        <button 
                          onClick={async () => {
                            setClientWebsite({...clientWebsite, logoUrl: null});
                            await saveClientWebsiteLogo(null);
                          }}
                          className="absolute inset-0 bg-black/50 text-white opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity"
                        >
                          <X className="w-5 h-5" />
                        </button>
                      </>
                    ) : (
                      <ImageIcon className="w-6 h-6 text-slate-300" />
                    )}
                  </div>
                  <input 
                    type="file" 
                    accept="image/png, image/webp"
                    onChange={(e) => handleClientImageUpload(e, "logoUrl", 72)}
                    className="flex-1 text-sm rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-indigo-500 transition-colors cursor-pointer file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100"
                  />
                </div>
                <p className="text-xs text-slate-500">Upload a logo/icon for your site. It will be used as the Status Bar icon for your push notifications.</p>
              </div>
            </div>
          </div>
        )}

        {/* ─── SECURITY & CAPTCHA TAB ─── */}
        {activeTab === "security" && clientWebsite && (
          <div className="mb-6">
            <SecurityCaptchaTab
              site={clientWebsite}
              saving={isSaving}
              onSaveBatch={handleSaveWebsiteAutoReply}
            />
          </div>
        )}

        {/* ─── INTEGRATION TABS ─── */}
        {["wordpress", "sheets", "html", "php", "webhook"].includes(activeTab) && (
          <IntegrationTab site={{ id: clientWebsite?.id }} isGlobal={!isClient} activeMethodProp={activeTab} hideTabBar={true} />
        )}
      </div>

      {/* Spacer specifically for Mobile to prevent bottom nav from hiding content */}
      <div className="h-32 w-full flex-shrink-0 md:hidden"></div>
    </div>
  );
}
