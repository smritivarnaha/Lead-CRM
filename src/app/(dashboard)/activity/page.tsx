import { ActivityView } from "@/components/activity/ActivityView";
import { getActivityLog } from "@/actions/activity";
import { getAuthenticatedUser } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function ActivityPage() {
  const [user, res] = await Promise.all([
    getAuthenticatedUser(),
    getActivityLog(),
  ]);

  if (!user) {
    redirect("/sign-in");
  }

  const activities = res.success && res.activities ? res.activities : [];

  return <ActivityView initialActivities={activities} />;
}
