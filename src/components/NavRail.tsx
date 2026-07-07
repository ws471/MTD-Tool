"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "./Logo";

interface NavRailProps {
  duplicatesCount: number;
  triageCount: number;
}

const NAV_ITEMS = [
  { href: "/plan", label: "Plan", group: null },
  { href: "/import", label: "Import", group: "Gather" },
  { href: "/duplicates", label: "Duplicates", group: null, countKey: "duplicatesCount" as const },
  { href: "/triage", label: "Triage", group: "Decide", countKey: "triageCount" as const },
  { href: "/revenue", label: "Revenue", group: null },
  { href: "/data", label: "Data", group: "Deliver" },
  { href: "/export", label: "Export", group: null },
];

const ICONS: Record<string, React.ReactNode> = {
  "/plan": (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  ),
  "/import": (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14" />
    </svg>
  ),
  "/duplicates": (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <rect x="3" y="3" width="13" height="13" rx="3" />
      <rect x="8" y="8" width="13" height="13" rx="3" />
    </svg>
  ),
  "/triage": (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M4 6h16M4 12h16M4 18h10" />
    </svg>
  ),
  "/revenue": (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M3 7h18v12H3z" />
      <path d="M3 11h18" />
    </svg>
  ),
  "/data": (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M9 4v16" />
    </svg>
  ),
  "/export": (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M12 15V3m0 0L8 7m4-4l4 4" />
      <path d="M5 13v6h14v-6" />
    </svg>
  ),
  "/settings": (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" />
    </svg>
  ),
};

export function NavRail({ duplicatesCount, triageCount }: NavRailProps) {
  const pathname = usePathname();
  const counts = { duplicatesCount, triageCount };

  return (
    <nav className="rail">
      <div className="brand">
        <Logo />
        <div className="bt">
          MTD Tool
          <span>Self Assessment &middot; 1.0</span>
        </div>
      </div>

      {NAV_ITEMS.map((item) => (
        <div key={item.href}>
          {item.group && <div className="grp">{item.group}</div>}
          <Link href={item.href} className={`navlink${pathname === item.href ? " active" : ""}`}>
            {ICONS[item.href]}
            {item.label}
            {item.countKey && counts[item.countKey] > 0 && (
              <span className="ct">{counts[item.countKey]}</span>
            )}
          </Link>
        </div>
      ))}

      <Link href="/settings" className={`navlink${pathname === "/settings" ? " active" : ""}`} style={{ marginTop: 14 }}>
        {ICONS["/settings"]}
        Settings
      </Link>

      <div className="foot">
        will@productandbrands
        <br />
        will.personal@gmail
      </div>
    </nav>
  );
}
