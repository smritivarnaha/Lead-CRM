import { NextResponse } from "next/server";
import { getCachedEmailCampaigns } from "@/lib/emailCampaigns";

export async function GET() {
  try {
    const campaigns = await getCachedEmailCampaigns();
    return NextResponse.json({ success: true, campaigns }, { status: 200 });
  } catch (error) {
    console.error("[FETCH CAMPAIGNS ERROR]", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
