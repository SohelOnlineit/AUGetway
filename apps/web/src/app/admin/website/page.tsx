"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function WebsiteSettingsPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/admin/settings");
  }, [router]);
  return null;
}
