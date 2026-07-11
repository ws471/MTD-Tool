import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/auth/request";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const res = NextResponse.redirect(new URL("/signin", req.nextUrl.origin), 303);
  clearSessionCookie(res);
  return res;
}
