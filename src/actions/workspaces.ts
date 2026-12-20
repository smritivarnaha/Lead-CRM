"use server";

import prisma from "@/lib/prisma";
import { getAuthenticatedUser } from "@/lib/auth";
import { revalidatePath, revalidateTag, updateTag, unstable_cache } from "next/cache";
import { cache } from "react";

const getCachedWorkspaces = unstable_cache(
  async () => {
    const workspaces = await prisma.workspace.findMany({
      include: {
        _count: {
          select: {
            websites: true,
            users: true,
            leads: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });
    return JSON.parse(JSON.stringify(workspaces));
  },
  ["workspaces_list_cache"],
  { revalidate: 60, tags: ["workspaces_cache"] }
);

function invalidateWorkspacesCache() {
  try {
    updateTag("workspaces_cache");
  } catch {
    try {
      (revalidateTag as any)("workspaces_cache", { expire: 0 });
    } catch {}
  }
  revalidatePath("/workspaces");
}

export const getWorkspaces = cache(async () => {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const workspaces = await getCachedWorkspaces();
    return { success: true, workspaces };
  } catch (error: any) {
    if (error?.digest === "DYNAMIC_SERVER_USAGE") throw error;
    console.error("[GET_WORKSPACES_ERROR]", error);
    return { success: false, error: "Failed to fetch workspaces" };
  }
});

export async function createWorkspace(name: string) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    if (!name || name.trim() === "") {
      return { success: false, error: "Workspace name is required" };
    }

    const newWorkspace = await prisma.workspace.create({
      data: {
        name: name.trim(),
      },
    });

    invalidateWorkspacesCache();
    return { success: true, workspace: JSON.parse(JSON.stringify(newWorkspace)) };
  } catch (error) {
    console.error("[CREATE_WORKSPACE_ERROR]", error);
    return { success: false, error: "Failed to create workspace" };
  }
}

export async function deleteWorkspace(id: string) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: "Unauthorized" };

    await prisma.$transaction([
      prisma.lead.deleteMany({ where: { workspaceId: id } }),
      prisma.website.deleteMany({ where: { workspaceId: id } }),
      prisma.user.deleteMany({ where: { workspaceId: id } }),
      prisma.emailCampaign.deleteMany({ where: { workspaceId: id } }),
      prisma.emailTemplate.deleteMany({ where: { workspaceId: id } }),
      prisma.emailAutomation.deleteMany({ where: { workspaceId: id } }),
      prisma.emailQueue.deleteMany({ where: { workspaceId: id } }),
      prisma.smsTemplate.deleteMany({ where: { workspaceId: id } }),
      prisma.workspace.delete({ where: { id } }),
    ]);

    invalidateWorkspacesCache();
    return { success: true };
  } catch (error) {
    console.error("[DELETE_WORKSPACE_ERROR]", error);
    return { success: false, error: "Failed to delete workspace" };
  }
}
