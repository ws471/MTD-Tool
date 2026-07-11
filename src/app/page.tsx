import { redirect } from "next/navigation";
import { authConfigured } from "@/lib/auth/config";
import { currentUserId } from "@/lib/auth/request";

export default async function RootPage() {
  if (authConfigured() && !(await currentUserId())) redirect("/signin");
  redirect("/plan");
}
