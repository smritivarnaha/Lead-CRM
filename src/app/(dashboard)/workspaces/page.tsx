import { WorkspacesView } from "@/components/workspaces/WorkspacesView";
import { getWorkspaces } from "@/actions/workspaces";
import { getAuthenticatedUser } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function WorkspacesPage() {
  const user = await getAuthenticatedUser();
  if (!user) {
    redirect("/sign-in");
  }

  const isClient = user.role === "CLIENT";
  if (isClient) {
    return <WorkspacesView initialWorkspaces={[]} isClient={true} />;
  }

  const res = await getWorkspaces();
  const workspaces = res.success && res.workspaces ? res.workspaces : [];

  return <WorkspacesView initialWorkspaces={workspaces} isClient={false} />;
}
