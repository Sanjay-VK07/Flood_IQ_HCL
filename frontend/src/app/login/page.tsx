"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MapPin,
  Moon,
  ShieldCheck,
  Sun,
  User,
} from "lucide-react";
import { roleHomePath, useAuth } from "@/context/AuthContext";
import { useTheme } from "@/context/ThemeContext";

const ROLES = [
  {
    key: "citizen" as const,
    label: "Citizen",
    hint: "Submit flood reports and track response status",
    email: "citizen@floodiq.demo",
    password: "Citizen@123",
  },
  {
    key: "authority" as const,
    label: "Municipal Authority",
    hint: "Command Center, AI triage review & dispatch approval",
    email: "authority@floodiq.demo",
    password: "Authority@123",
  },
  {
    key: "response_team" as const,
    label: "Response Team",
    hint: "Assigned field queue, acknowledgement & resolution",
    email: "bravo@floodiq.demo",
    password: "Team@123",
  },
];

const DEMO_ACCOUNTS = [
  {
    title: "Citizen Demo (Asha Reddy)",
    roleLabel: "Citizen",
    email: "citizen@floodiq.demo",
    password: "Citizen@123",
    roleKey: "citizen" as const,
  },
  {
    title: "Authority Demo (Officer Verma)",
    roleLabel: "Municipal Authority",
    email: "authority@floodiq.demo",
    password: "Authority@123",
    roleKey: "authority" as const,
  },
  {
    title: "Field Unit Demo (Bravo wrt_02)",
    roleLabel: "Response Team",
    email: "bravo@floodiq.demo",
    password: "Team@123",
    roleKey: "response_team" as const,
  },
  {
    title: "Field Unit Alt (Alpha wrt_01)",
    roleLabel: "Response Team",
    email: "alpha@floodiq.demo",
    password: "Team@123",
    roleKey: "response_team" as const,
  },
];

function HyQCharminarLogo() {
  return (
    <svg
      viewBox="0 0 88 58"
      className="w-16 h-11 shrink-0"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* Charminar Monument Silhouette */}
      <g fill="#213529">
        {/* Left & Right Outer Minarets */}
        <rect x="20" y="13" width="6.5" height="31" rx="1" />
        <path d="M19.5 13.5 C21 8.5 25.5 8.5 27 13.5 Z" />
        <line x1="23.25" y1="6.5" x2="23.25" y2="10" stroke="#213529" strokeWidth="1.5" strokeLinecap="round" />
        <rect x="19" y="21" width="8.5" height="2" rx="0.5" />
        <rect x="19" y="30" width="8.5" height="2" rx="0.5" />

        <rect x="61.5" y="13" width="6.5" height="31" rx="1" />
        <path d="M61 13.5 C62.5 8.5 67 8.5 68.5 13.5 Z" />
        <line x1="64.75" y1="6.5" x2="64.75" y2="10" stroke="#213529" strokeWidth="1.5" strokeLinecap="round" />
        <rect x="60.5" y="21" width="8.5" height="2" rx="0.5" />
        <rect x="60.5" y="30" width="8.5" height="2" rx="0.5" />

        {/* Inner Minarets */}
        <rect x="30" y="16" width="5" height="28" rx="0.8" />
        <path d="M29.5 16.5 C30.8 12.2 34.2 12.2 35.5 16.5 Z" />
        <rect x="53" y="16" width="5" height="28" rx="0.8" />
        <path d="M52.5 16.5 C53.8 12.2 57.2 12.2 58.5 16.5 Z" />

        {/* Central Facade & Arches */}
        <rect x="26" y="27" width="36" height="17" />
        <rect x="33" y="22" width="22" height="6" rx="1" />
        <path d="M36 22 C39 16 49 16 52 22 Z" fill="#3D7F44" />
        {/* Cutout Archways */}
        <path d="M39 44 V34.5 C39 30.8 49 30.8 49 34.5 V44 Z" fill="#FAF9F2" />
        <path d="M29 44 V37 C29 34.8 34 34.8 34 37 V44 Z" fill="#FAF9F2" />
        <path d="M54 44 V37 C54 34.8 59 34.8 59 37 V44 Z" fill="#FAF9F2" />
      </g>

      {/* Flowing Green & Golden-Yellow Hyderabad Landscape Hills */}
      <path
        d="M4 46 C18 39 32 45 48 48 C62 50 74 44 84 41 C72 49 58 53 42 51 C26 49 14 48 4 46 Z"
        fill="#4E9B47"
      />
      <path
        d="M8 51 C24 45 40 50 56 52 C68 53 78 49 85 46 C73 53 57 57 40 55 C25 53 15 53 8 51 Z"
        fill="#F4C22B"
      />
      <path
        d="M12 54 C28 52 44 55 62 54 C71 53 78 51 83 49 C74 55 58 58 40 57 C27 56 18 55 12 54 Z"
        fill="#2E7437"
      />
    </svg>
  );
}

function FloodRiskMiniMap() {
  return (
    <svg
      viewBox="0 0 132 84"
      className="w-[108px] sm:w-[126px] h-auto shrink-0 drop-shadow-xs"
      aria-label="Hyderabad flood risk zones miniature map"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g stroke="#FFFFFF" strokeWidth="1.2" strokeLinejoin="round">
        {/* Outer Low-Risk Green Catchments */}
        <path d="M58 6 L78 10 L84 24 L65 28 L52 18 Z" fill="#70B954" />
        <path d="M36 16 L54 14 L58 28 L42 36 L26 28 Z" fill="#88C868" />
        <path d="M78 12 L102 18 L108 32 L90 38 L80 26 Z" fill="#7CC05D" />
        <path d="M18 36 L34 32 L40 48 L26 56 L12 48 Z" fill="#92CE70" />
        <path d="M96 34 L120 38 L124 54 L104 60 L92 48 Z" fill="#76BC59" />
        <path d="M40 62 L58 60 L64 76 L46 79 L34 72 Z" fill="#67B34E" />
        <path d="M64 60 L84 58 L88 74 L68 78 Z" fill="#9DD475" />

        {/* Moderate-Risk Yellow / Amber Mid-Basin Zones */}
        <path d="M52 24 L72 22 L76 38 L58 42 L44 34 Z" fill="#F8D23B" />
        <path d="M74 26 L94 28 L98 44 L80 48 L72 38 Z" fill="#F5C328" />
        <path d="M32 38 L50 36 L54 52 L38 58 L28 48 Z" fill="#F9DC54" />
        <path d="M78 46 L102 44 L106 58 L86 64 L74 54 Z" fill="#F3B829" />
        <path d="M46 52 L66 50 L68 64 L48 64 Z" fill="#F5C733" />

        {/* High-Risk Red Musi Corridor & Core Basins */}
        <path d="M52 36 L68 34 L72 48 L54 50 L46 44 Z" fill="#E0433E" />
        <path d="M66 38 L82 40 L80 54 L66 52 Z" fill="#EE6C35" />
        <path d="M40 46 L56 46 L54 58 L40 56 Z" fill="#EA5739" />
      </g>
    </svg>
  );
}

function BottomSkylineBackdrop() {
  return (
    <div className="pointer-events-none w-full overflow-hidden leading-none">
      {/* Flowing Green & Yellow Landscape Curves + Bottom-Right Hyderabad Skyline */}
      <svg
        viewBox="0 0 1440 120"
        preserveAspectRatio="none"
        className="w-full h-[72px] sm:h-[92px] block"
        aria-hidden="true"
      >
        {/* Subtle Sage Horizon Curve */}
        <path
          d="M0 90 C260 48 560 106 920 86 C1160 72 1310 34 1440 20 L1440 120 L0 120 Z"
          fill="#2D6A36"
          opacity="0.22"
        />
        {/* Hyderabad Charminar & Historic Skyline Silhouette on Bottom-Right */}
        <g fill="#194227" transform="translate(1075, 0)">
          {/* Golconda / Qutb Shahi Dome Cluster */}
          <path d="M18 76 Q32 52 46 76 Z" />
          <rect x="20" y="76" width="24" height="28" />
          <path d="M52 72 Q68 46 84 72 Z" />
          <rect x="54" y="72" width="28" height="32" />
          {/* Charminar Centerpiece */}
          <rect x="94" y="20" width="6" height="84" />
          <path d="M93 20 Q97 11 101 20 Z" />
          <line x1="97" y1="7" x2="97" y2="13" stroke="#194227" strokeWidth="1.6" />
          <rect x="106" y="26" width="5" height="78" />
          <path d="M105 26 Q108.5 19 112 26 Z" />
          <rect x="132" y="26" width="5" height="78" />
          <path d="M131 26 Q134.5 19 138 26 Z" />
          <rect x="143" y="20" width="6" height="84" />
          <path d="M142 20 Q146 11 150 20 Z" />
          <line x1="146" y1="7" x2="146" y2="13" stroke="#194227" strokeWidth="1.6" />
          <rect x="99" y="44" width="45" height="60" />
          <path d="M111 44 Q121.5 28 132 44 Z" />
          <path d="M116 96 V76 C116 68 127 68 127 76 V96 Z" fill="#F4C22B" opacity="0.55" />
          {/* Mosque Domes & Urban Towers */}
          <path d="M164 58 Q182 32 200 58 Z" />
          <rect x="166" y="58" width="32" height="46" />
          <rect x="208" y="34" width="4" height="70" />
          <path d="M207 34 Q210 27 213 34 Z" />
          <path d="M222 60 Q236 40 250 60 Z" />
          <rect x="224" y="60" width="24" height="44" />
          <rect x="256" y="46" width="22" height="58" />
          <rect x="284" y="54" width="36" height="50" />
        </g>

        {/* Golden Yellow Ribbon Curve */}
        <path
          d="M0 102 C220 68 490 110 840 98 C1100 90 1285 52 1440 38 L1440 120 L0 120 Z"
          fill="#F3C026"
          opacity="0.92"
        />
        {/* Deep Forest Green Curve Merging Into Footer */}
        <path
          d="M0 108 C260 80 540 114 880 104 C1130 96 1295 66 1440 54 L1440 120 L0 120 Z"
          fill="#163621"
        />
      </svg>
    </div>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();
  const { theme, setTheme, toggleTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [lastUpdated, setLastUpdated] = useState("10:36 PM, 28 Jun 2025");

  const [selectedRole, setSelectedRole] = useState<"citizen" | "authority" | "response_team">(
    "citizen"
  );
  const [email, setEmail] = useState("citizen@floodiq.demo");
  const [password, setPassword] = useState("Citizen@123");
  const [showPassword, setShowPassword] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
    try {
      const saved = window.localStorage.getItem("floodiq_theme");
      if (!saved) {
        setTheme("light");
      }
    } catch {
      // ignore storage errors
    }
    const now = new Date();
    const formattedTime = now.toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
    const formattedDate = now.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
    setLastUpdated(`${formattedTime}, ${formattedDate}`);
  }, [setTheme]);

  const isDark = mounted && theme === "dark";
  const activeRole = ROLES.find((r) => r.key === selectedRole) ?? ROLES[0];

  function handleSelectRole(roleKey: "citizen" | "authority" | "response_team") {
    const match = ROLES.find((r) => r.key === roleKey);
    if (!match) return;
    setSelectedRole(match.key);
    setEmail(match.email);
    setPassword(match.password);
    setError(null);
  }

  async function handleSignIn(targetEmail: string, targetPassword: string) {
    setError(null);
    if (!targetEmail.trim() || !targetPassword) {
      setError("Please enter both email address and password.");
      return;
    }
    setSubmitting(true);
    try {
      const signedInUser = await login(targetEmail.trim(), targetPassword);
      router.replace(roleHomePath(signedInUser.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid email or password.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className={`relative min-h-screen flex flex-col justify-between overflow-x-hidden transition-colors duration-200 ${
        isDark ? "bg-[#0F1E16] text-[#EEF4EF]" : "bg-[#F7F6EE] text-[#1C2D22]"
      }`}
    >
      {/* Subtle Nature-Inspired Sweeping Ribbon Backdrop */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1440 900"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 w-full h-full z-0"
      >
        <path
          d="M920 0 C1060 95 1230 145 1440 165 L1440 0 Z"
          fill={isDark ? "#1C402B" : "#DCEAD2"}
          opacity={isDark ? "0.45" : "0.75"}
        />
        <path
          d="M980 0 C1120 65 1280 95 1440 98 L1440 0 Z"
          fill={isDark ? "#285739" : "#EFE9C8"}
          opacity={isDark ? "0.35" : "0.85"}
        />
        <path
          d="M0 780 C340 690 690 830 1080 735 C1240 695 1360 640 1440 600 L1440 900 L0 900 Z"
          fill={isDark ? "#173423" : "#E5EEDB"}
          opacity={isDark ? "0.55" : "0.7"}
        />
      </svg>

      {/* Top Header */}
      <header
        className={`relative z-20 w-full border-b transition-colors ${
          isDark
            ? "bg-[#13261B]/95 border-[#254432]"
            : "bg-[#FAF9F2]/95 border-[#E3E6D8]"
        }`}
      >
        <div className="max-w-[1440px] mx-auto px-4 sm:px-7 lg:px-10 py-2.5 flex flex-wrap items-center justify-between gap-3">
          {/* Top-Left HyQ Hyderabad Brand */}
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <HyQCharminarLogo />
              <div className="leading-none">
                <div className="text-[22px] sm:text-[25px] font-extrabold tracking-tight text-[#2E7537] dark:text-[#6EC274]">
                  HyQ
                </div>
                <div
                  className={`text-[12.5px] sm:text-[13.5px] font-bold tracking-tight mt-0.5 ${
                    isDark ? "text-[#E6EFE8]" : "text-[#1E2E22]"
                  }`}
                >
                  Hyderabad
                </div>
              </div>
            </div>

            <div
              className={`hidden sm:block h-8 w-px shrink-0 ${
                isDark ? "bg-[#2C4E3A]" : "bg-[#CFD5C5]"
              }`}
            />

            <div
              className={`hidden sm:block text-[12px] sm:text-[12.5px] font-medium leading-snug ${
                isDark ? "text-[#BACBC0]" : "text-[#3B4C40]"
              }`}
            >
              <div>Urban Flood Intelligence &amp;</div>
              <div>Emergency Response</div>
            </div>
          </div>

          {/* Top-Right Badge + Theme Toggle */}
          <div className="flex items-center gap-2.5 sm:gap-3 ml-auto">
            <div className="hidden md:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#2C6D35] text-white text-[11.5px] font-semibold shadow-xs">
              <ShieldCheck className="w-3.5 h-3.5 text-[#F6C832] shrink-0" />
              <span>Smart Intelligence. Safer Hyderabad.</span>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
              aria-label={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
              className="relative inline-flex items-center justify-between w-[62px] h-[30px] p-1 rounded-full bg-[#1C3B2B] border border-[#305A43] shadow-xs cursor-pointer transition-colors"
            >
              <span
                className={`w-[22px] h-[22px] rounded-full flex items-center justify-center transition-all ${
                  !isDark ? "bg-[#F6C324] text-[#172C1E] shadow-xs" : "text-[#8AA694]"
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
              </span>
              <span
                className={`w-[22px] h-[22px] rounded-full flex items-center justify-center transition-all ${
                  isDark ? "bg-[#F6C324] text-[#172C1E] shadow-xs" : "text-[#C5D6CB]"
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Composition (Left 65-70% Map, Right 30-35% Login Card) */}
      <main className="relative z-20 flex-1 flex items-center w-full max-w-[1440px] mx-auto px-4 sm:px-7 lg:px-10 py-4 sm:py-5">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
          {/* Left-Side Realistic Hyderabad Map (~67% / 8 cols on desktop) */}
          <section
            aria-label="Hyderabad City Flood Risk Map"
            className="lg:col-span-8 relative flex items-center justify-center"
          >
            <div className="relative w-full h-[330px] sm:h-[430px] lg:h-[520px] xl:h-[555px] rounded-[20px] overflow-hidden">
              {/* Realistic Detailed Hyderabad Map Image */}
              <img
                src="/hyderabad-login-map.jpg"
                alt="Detailed Hyderabad city map showing the Musi River, lakes, parks, and road network"
                className={`w-full h-full object-cover object-center transition-all duration-200 ${
                  isDark ? "brightness-85 contrast-105 saturate-90" : ""
                }`}
              />

              {/* Soft Edge Feathered Blend into Background */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  boxShadow: isDark
                    ? "inset 0 0 42px 24px #0F1E16"
                    : "inset 0 0 46px 26px #F7F6EE",
                }}
              />

              {/* White Location Marker Labelled "Hyderabad" */}
              <div
                className="absolute top-[41%] left-[52%] -translate-x-1/2 -translate-y-1/2 z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white text-[#1C2D22] border border-[#DCE2D2] shadow-[0_6px_18px_rgba(20,40,26,0.16)]"
              >
                <MapPin className="w-4 h-4 text-[#388E3C] fill-[#4CAF50]/20 shrink-0" />
                <span className="text-[12.5px] sm:text-[13.5px] font-bold tracking-tight">
                  Hyderabad
                </span>
              </div>

              {/* Floating White Flood Risk Zones Legend + Mini Illustration */}
              <div className="absolute bottom-3 left-2 sm:bottom-5 sm:left-4 z-10 bg-white/95 border border-[#E1E5D8] rounded-[14px] shadow-[0_10px_28px_rgba(22,44,29,0.12)] px-3.5 py-3 sm:px-4.5 sm:py-3.5 flex items-center gap-3.5 sm:gap-5 max-w-[calc(100%-1rem)]">
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#D9483B] shrink-0" />
                    <span className="text-[12.5px] sm:text-[13px] font-bold text-[#1C2D22] whitespace-nowrap">
                      Flood Risk Zones
                    </span>
                  </div>
                  <ul className="space-y-1 text-[11.5px] sm:text-[12px] font-medium text-[#37483C]">
                    <li className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#DC3545] shrink-0" />
                      <span>High Risk</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#F4B41A] shrink-0" />
                      <span>Moderate Risk</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#43A047] shrink-0" />
                      <span>Low Risk</span>
                    </li>
                  </ul>
                </div>

                <FloodRiskMiniMap />
              </div>
            </div>
          </section>

          {/* Right-Side Dark Forest-Green Login Card (~33% / 4 cols on desktop) */}
          <section className="lg:col-span-4 w-full max-w-[430px] mx-auto lg:max-w-none">
            <div
              className="relative rounded-[18px] border border-[#2F5940] p-5 sm:p-6.5 text-white overflow-hidden shadow-[0_20px_46px_rgba(16,38,24,0.22)]"
              style={{
                background: "linear-gradient(165deg, #214632 0%, #173425 58%, #132C1F 100%)",
              }}
            >
              {/* Subtle Leaf-Green & Gold Corner Accents matching Image 2 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-6 -left-6 w-28 h-24 rounded-br-[48px] bg-gradient-to-br from-[#9EC83B]/45 via-[#589C43]/25 to-transparent"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-6 -right-6 w-28 h-24 rounded-tl-[48px] bg-gradient-to-tl from-[#F3C026]/35 via-[#589C43]/20 to-transparent"
              />

              <div className="relative z-10 space-y-4">
                {/* Heading & Subtitle */}
                <div className="text-center space-y-1">
                  <h1 className="text-[22px] sm:text-[24px] font-bold tracking-tight text-white">
                    Welcome to HyQ
                  </h1>
                  <p className="text-[12.5px] sm:text-[13px] text-[#C5D8CB]">
                    Sign in to access your operational workspace.
                  </p>
                </div>

                {/* Workspace Role Selector */}
                <div className="space-y-1.5">
                  <span className="block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#A2BEB0]">
                    Workspace Role
                  </span>
                  <div
                    role="tablist"
                    aria-label="Select operational role"
                    className="grid grid-cols-3 gap-1 p-1 rounded-[10px] bg-[#11281B] border border-[#2D553E]"
                  >
                    {ROLES.map((role) => {
                      const active = selectedRole === role.key;
                      return (
                        <button
                          key={role.key}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => handleSelectRole(role.key)}
                          className={`min-h-8 py-1.5 px-1.5 rounded-[7px] text-[11px] font-semibold leading-tight inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                            active
                              ? "bg-[#3C7A3E] text-white border border-[#67B564] shadow-xs"
                              : "text-[#B6CBBF] hover:text-white border border-transparent"
                          }`}
                        >
                          {role.key === "citizen" && <User className="w-3 h-3 shrink-0" />}
                          <span className="truncate">{role.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11.5px] text-[#C4D7CA] text-center pt-0.5">
                    {activeRole.hint}
                  </p>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="px-3 py-2 rounded-[8px] bg-[#4C1E1E] border border-[#D46A63] text-[12px] text-[#FAD6D3]"
                  >
                    {error}
                  </div>
                )}

                {/* Sign In Form */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSignIn(email, password);
                  }}
                  className="space-y-3.5"
                >
                  <div>
                    <label
                      htmlFor="login-email"
                      className="block text-[12px] font-medium text-[#D6E6DB] mb-1.5"
                    >
                      Email
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#91B19D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="citizen@hyderabad.gov"
                        className="w-full h-10 pl-9 pr-3 rounded-[9px] bg-[#132C1F] border border-[#366048] focus:border-[#F7C625] focus:outline-none text-[13.5px] text-white placeholder:text-[#7FA08B]"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="login-password"
                      className="block text-[12px] font-medium text-[#D6E6DB] mb-1.5"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#91B19D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-password"
                        name="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full h-10 pl-9 pr-10 rounded-[9px] bg-[#132C1F] border border-[#366048] focus:border-[#F7C625] focus:outline-none text-[13.5px] text-white placeholder:text-[#7FA08B]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#91B19D] hover:text-white cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 rounded-[10px] bg-[#F7C625] hover:bg-[#FFD33D] text-[#172C1E] text-[14px] font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-[0_6px_18px_rgba(247,198,37,0.28)] cursor-pointer disabled:opacity-60"
                  >
                    <span>{submitting ? "Signing In..." : "Sign In"}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>

                {/* Emergency Guest Reporting Link */}
                <Link
                  href="/citizen"
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[10px] bg-[#132B1E] hover:bg-[#193827] border border-[#2F5940] hover:border-[#E26D5A]/75 transition-colors group"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-[8px] bg-[#4A2020]/70 border border-[#C85A52]/60 flex items-center justify-center shrink-0">
                      <AlertTriangle className="w-4 h-4 text-[#F27D74]" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold text-white">
                        Report an Emergency
                      </div>
                      <div className="text-[11px] leading-snug text-[#B4C9BC]">
                        Guest access — submit and track urgent flood hazards.
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#A9C2B2] group-hover:text-white shrink-0 transition-colors" />
                </Link>

                {/* Expandable Demo Accounts Dropdown */}
                <div className="rounded-[10px] bg-[#132B1E]/90 border border-[#2F5940] overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={demoOpen}
                    onClick={() => setDemoOpen((prev) => !prev)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-[12px] font-medium text-[#D6E6DB] hover:text-white cursor-pointer"
                  >
                    <span>Explore Demo Accounts</span>
                    {demoOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>

                  {demoOpen && (
                    <div className="px-2.5 pb-2.5 pt-1.5 space-y-1.5 border-t border-[#2A513B]">
                      {DEMO_ACCOUNTS.map((acct) => (
                        <button
                          key={acct.email}
                          type="button"
                          disabled={submitting}
                          onClick={() => {
                            setSelectedRole(acct.roleKey);
                            setEmail(acct.email);
                            setPassword(acct.password);
                            void handleSignIn(acct.email, acct.password);
                          }}
                          className="w-full px-3 py-2 rounded-[8px] bg-[#193827] hover:border-[#F7C625] border border-[#2F5940] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <div className="min-w-0">
                            <div className="text-[12px] font-semibold text-white truncate">
                              {acct.title}
                            </div>
                            <div className="text-[11px] font-mono text-[#A3BEAD] truncate">
                              {acct.email}
                            </div>
                          </div>
                          <span className="text-[10.5px] font-semibold text-[#F7C625] shrink-0">
                            {acct.roleLabel}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Bottom Flowing Curves, Hyderabad Skyline Silhouette & Thin Dark-Green Footer */}
      <div className="relative z-20 w-full mt-auto">
        <BottomSkylineBackdrop />
        <footer className="w-full bg-[#163621] text-[#D7E4DA]">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-7 lg:px-10 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-[11.5px]">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                <span className="w-2 h-2 rounded-full bg-[#4ADE80] shadow-[0_0_8px_#4ADE80]" />
                <span>System Online</span>
              </span>
              <span className="text-[#6F957C]">|</span>
              <span className="text-[#C1D4C7]">Last Updated: {lastUpdated}</span>
            </div>
            <div className="text-[#B6CBBF] font-medium">
              HyQ · Hyderabad Urban Flood Intelligence
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
