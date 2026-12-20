import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { revalidateTag, updateTag, unstable_cache } from "next/cache";

export const dynamic = 'force-dynamic';

const WORKSPACE_ID = "mock_workspace_id"; // Single tenant for now

const getCachedWorkspaceSettings = unstable_cache(
  async () => {
    const ws = await prisma.workspace.findUnique({
      where: { id: WORKSPACE_ID },
    });
    return ws ? JSON.parse(JSON.stringify(ws)) : null;
  },
  ["workspace_settings_singleton"],
  { revalidate: 60, tags: ["workspace_settings"] }
);

export async function GET() {
  try {
    const workspace = await getCachedWorkspaceSettings();

    if (!workspace) {
      return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, settings: workspace }, { status: 200 });
  } catch (error) {
    console.error("[SETTINGS GET ERROR]", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    
    // Only allow updating specific fields
    const allowedFields = [
      "pushTitleTemplate", 
      "pushBodyTemplate", 
      "pushIconUrl",
      "pushBadgeUrl",
      "pushCtaLabel",
      "pushCtaUrl",
      "smsAutoReplyEnabled", 
      "fast2smsApiKey", 
      "smsTemplate",
      "adminPhone",
      "emailAlertsEnabled",
      "adminEmail",
      "emailAlertTemplate",
      "emailProvider",
      "emailApiKey",
      "fromEmailAddress",
      "fromEmailName",
      "emailDesignTheme"
    ];

    const dataToUpdate: any = {};
    for (const field of allowedFields) {
      if (body[field] !== undefined) {
        dataToUpdate[field] = body[field];
      }
    }

    const updatedWorkspace = await prisma.workspace.update({
      where: { id: WORKSPACE_ID },
      data: dataToUpdate,
    });

    try {
      updateTag("workspace_settings");
    } catch {
      try {
        (revalidateTag as any)("workspace_settings", { expire: 0 });
      } catch {}
    }

    return NextResponse.json({ success: true, settings: updatedWorkspace }, { status: 200 });
  } catch (error) {
    console.error("[SETTINGS POST ERROR]", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
