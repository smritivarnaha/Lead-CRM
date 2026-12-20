import { SettingsView } from "@/components/settings/SettingsView";
import { getCachedWorkspaceSettings } from "@/lib/workspaceSettings";
import { getAuthenticatedUser } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function SettingsPage() {
  const [user, settings] = await Promise.all([
    getAuthenticatedUser(),
    getCachedWorkspaceSettings(),
  ]);

  if (!user) {
    redirect("/sign-in");
  }

  return (
    <SettingsView
      initialSettings={settings}
      initialRole={user.role || undefined}
    />
  );
}
