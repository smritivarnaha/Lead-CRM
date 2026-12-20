import prisma from "@/lib/prisma";
import { unstable_cache } from "next/cache";

export const WORKSPACE_ID = "mock_workspace_id";

export const getCachedWorkspaceSettings = unstable_cache(
  async () => {
    const ws = await prisma.workspace.findUnique({
      where: { id: WORKSPACE_ID },
    });
    return ws ? JSON.parse(JSON.stringify(ws)) : null;
  },
  ["workspace_settings_singleton"],
  { revalidate: 60, tags: ["workspace_settings"] }
);
