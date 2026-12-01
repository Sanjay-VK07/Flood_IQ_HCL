"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bell,
  BellRing,
  Camera,
  CheckCircle2,
  ClipboardList,
  Clock,
  Globe,
  LayoutGrid,
  LocateFixed,
  LogIn,
  LogOut,
  MapPin,
  Menu,
  Mic,
  Minus,
  Phone,
  Plus,
  Repeat,
  Search,
  ShieldCheck,
  Siren,
  Square,
  Trash2,
  UserCheck,
  WifiOff,
  X,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useAutoPoll } from "@/hooks/useAutoPoll";
import { api } from "@/lib/api";
import StatusStepper from "@/components/StatusStepper";
import { IncidentLocationMap } from "@/components/IncidentLocationMap";
import { HyderabadMap } from "@/components/HyderabadMap";
import { HyQLogo } from "@/components/HyQBrand";
import {
  CITIZEN_I18N,
  type CitizenLang,
  formatReportLanguageLabel,
  LANGUAGE_LABELS,
} from "@/lib/citizenI18n";
import {
  enqueueReport,
  flushOfflineQueue,
  newClientReportId,
  queueCount,
} from "@/lib/offlineQueue";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Badge, toneFromBand } from "@/components/Badge";
import type {
  Advisory,
  EvaluatedZone,
  Incident,
  IncidentUpdate,
  PublicTrackResponse,
  ZoneRaw,
} from "@/lib/types";

type CitizenTab = "overview" | "report" | "my-incidents" | "track" | "safety";

const EMERGENCY_CATEGORIES = [
  { id: "Water Rescue", label: "Water Rescue / Stranded", desc: "People trapped by rising water" },
  { id: "Medical Emergency", label: "Medical Emergency", desc: "Injury, collapse, or urgent medical help" },
  { id: "Road Blockage", label: "Road Inundation / Blocked", desc: "Submerged road or traffic impassable" },
  { id: "Infrastructure Damage", label: "Infrastructure Damage", desc: "Collapsed structure, bridge, or utility damage" },
  { id: "Flooded Building", label: "Flooded Building", desc: "Water entering a home or shelter" },
  { id: "Other", label: "Other Emergency", desc: "Any other threat to life or safety" },
];

const CIVIC_CATEGORIES = [
  { id: "Fallen Tree", label: "Fallen Tree", desc: "Tree blocking a road, lane, or property" },
  { id: "Waterlogging", label: "Waterlogging", desc: "Standing water on a road or locality" },
  { id: "Blocked Drainage", label: "Blocked Drainage", desc: "Blocked storm drain or nala overflow" },
  { id: "Road Obstruction", label: "Road Obstruction", desc: "Debris or material blocking the carriageway" },
  { id: "Road Damage", label: "Road Damage", desc: "Potholes, cave-in, or damaged surface" },
  { id: "Electrical Hazard", label: "Electrical Hazard", desc: "Fallen pole or low-hanging wire (keep away)" },
];

const REPORT_TYPE_COPY: Record<CitizenLang, { label: string; emergency: string; civic: string; emergencyHint: string; civicHint: string }> = {
  en: {
    label: "Report Type",
    emergency: "Emergency",
    civic: "Civic Issue",
    emergencyHint: "Threat to life: rescue, medical, flooding",
    civicHint: "Municipal repair: tree, drainage, road, electrical",
  },
  hi: {
    label: "रिपोर्ट का प्रकार",
    emergency: "आपातकाल",
    civic: "नगर निगम शिकायत",
    emergencyHint: "जीवन को खतरा: बचाव, चिकित्सा, बाढ़",
    civicHint: "मरम्मत: पेड़, नाली, सड़क, बिजली",
  },
  te: {
    label: "నివేదిక రకం",
    emergency: "అత్యవసరం",
    civic: "మున్సిపల్ సమస్య",
    emergencyHint: "ప్రాణానికి ముప్పు: రక్షణ, వైద్యం, వరద",
    civicHint: "మరమ్మతు: చెట్టు, డ్రెయినేజీ, రహదారి, విద్యుత్",
  },
};

const STATUS_BADGE: Record<string, string> = {
  New: "bg-[#EEF2EE] text-[#495B50] border-[#CBD6CB] dark:bg-[#23352B] dark:text-[#A4B8AC] dark:border-[#375243]",
  Triaged: "bg-[#FEF9E2] text-[#7A5B00] border-[#EED46D] dark:bg-[#F5C928]/18 dark:text-[#F5D65C] dark:border-[#F5C928]/45",
  "In Review": "bg-[#FEF9E2] text-[#7A5B00] border-[#EED46D] dark:bg-[#F5C928]/18 dark:text-[#F5D65C] dark:border-[#F5C928]/45",
  "Team Assigned": "bg-[#FFF7ED] text-[#9A4A0B] border-[#F6C78A] dark:bg-[#D97706]/20 dark:text-[#F5B76E] dark:border-[#D97706]/45",
  Acknowledged: "bg-[#E8F1E7] text-[#123D2B] border-[#B6D2B2] dark:bg-[#15965B]/18 dark:text-[#7CE0AC] dark:border-[#15965B]/45",
  "En Route": "bg-[#FEF9E2] text-[#7A5B00] border-[#D9B43A] dark:bg-[#F5C928]/25 dark:text-[#F5D65C] dark:border-[#F5C928]/50",
  "In Progress": "bg-[#FEF2F2] text-[#991B1B] border-[#E7A9A4] dark:bg-[#C93B32]/20 dark:text-[#F29B95] dark:border-[#C93B32]/45",
  Resolved: "bg-[#E8F5EE] text-[#0E683E] border-[#A5D9BE] dark:bg-[#15965B]/20 dark:text-[#5FD397] dark:border-[#15965B]/45",
};

// Plain-language "is help coming?" status for citizens, derived from the real
// incident status/timeline (no fabricated ETA or GPS).
function helpStatus(status: string): { label: string; tone: "pending" | "active" | "done" } {
  switch (status) {
    case "Team Assigned":
      return { label: "A response team has been assigned and is preparing dispatch.", tone: "active" };
    case "Acknowledged":
      return { label: "Your response team has acknowledged and is mobilizing.", tone: "active" };
    case "En Route":
      return { label: "Your response team is en route to your location.", tone: "active" };
    case "In Progress":
      return { label: "A response team is on-scene handling the incident now.", tone: "active" };
    case "Resolved":
      return { label: "Resolved — this incident has been marked complete.", tone: "done" };
    default:
      return { label: "Report received — under review by municipal authorities.", tone: "pending" };
  }
}

const HELP_TONE: Record<string, string> = {
  pending: "bg-[#FEF9E2] text-[#7A5B00] border-[#EED46D] dark:bg-[#F5C928]/15 dark:text-[#F5D65C] dark:border-[#F5C928]/40",
  active: "bg-[#FFF7ED] text-[#9A4A0B] border-[#F6C78A] dark:bg-[#D97706]/15 dark:text-[#F5B76E] dark:border-[#D97706]/40",
  done: "bg-[#E8F5EE] text-[#0E683E] border-[#A5D9BE] dark:bg-[#15965B]/15 dark:text-[#5FD397] dark:border-[#15965B]/40",
};

export default function CitizenPortalPage() {
  const router = useRouter();
  const { user, logout } = useAuth();

  const [tab, setTab] = useState<CitizenTab>("overview");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [lang, setLang] = useState<CitizenLang>("en");
  const t = CITIZEN_I18N[lang];
  const [zones, setZones] = useState<ZoneRaw[]>([]);
  const [riskZones, setRiskZones] = useState<EvaluatedZone[]>([]);
  const [myIncidents, setMyIncidents] = useState<Incident[]>([]);
  const [selectedTimeline, setSelectedTimeline] = useState<Record<string, IncidentUpdate[]>>({});
  const [loadingList, setLoadingList] = useState(false);

  const [zoneId, setZoneId] = useState("musi_riverfront");
  const [reportType, setReportType] = useState<"emergency" | "civic">("emergency");
  const [category, setCategory] = useState("Water Rescue");
  const categoryOptions = reportType === "civic" ? CIVIC_CATEGORIES : EMERGENCY_CATEGORIES;
  const reportTypeCopy = REPORT_TYPE_COPY[lang];
  const [reportedUrgency, setReportedUrgency] = useState<string>("High");
  const [locationText, setLocationText] = useState("");
  const [pinLat, setPinLat] = useState<number | null>(null);
  const [pinLng, setPinLng] = useState<number | null>(null);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [peopleAffected, setPeopleAffected] = useState(1);
  const [description, setDescription] = useState("");
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [voiceBlob, setVoiceBlob] = useState<Blob | null>(null);
  const [voiceMime, setVoiceMime] = useState<string>("audio/webm");
  const [voicePreviewUrl, setVoicePreviewUrl] = useState<string | null>(null);
  const [voiceDurationSec, setVoiceDurationSec] = useState<number>(0);
  const [isRecording, setIsRecording] = useState(false);
  const [requestingMic, setRequestingMic] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const mediaStreamRef = React.useRef<MediaStream | null>(null);
  const recordTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const voiceChunksRef = React.useRef<BlobPart[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [queuedNotice, setQueuedNotice] = useState<string | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);
  const [advisories, setAdvisories] = useState<Advisory[]>([]);
  const [browserAlertPermission, setBrowserAlertPermission] = useState<NotificationPermission | "unsupported">("default");
  const [browserAlertsEnabled, setBrowserAlertsEnabled] = useState(false);
  const browserAlertPermissionRef = React.useRef<NotificationPermission | "unsupported">("default");
  const browserAlertsEnabledRef = React.useRef(false);
  const knownAdvisoryIdsRef = React.useRef<Set<string> | null>(null);

  useEffect(() => {
    if ("Notification" in window) {
      setBrowserAlertPermission(Notification.permission);
      browserAlertPermissionRef.current = Notification.permission;
      const enabled = window.localStorage.getItem("floodiq_citizen_browser_alerts") === "true";
      setBrowserAlertsEnabled(enabled);
      browserAlertsEnabledRef.current = enabled;
    } else {
      setBrowserAlertPermission("unsupported");
      browserAlertPermissionRef.current = "unsupported";
    }

    const load = () => api.listAdvisories().then((nextAdvisories) => {
      const knownIds = knownAdvisoryIdsRef.current;
      if (knownIds === null) {
        // Treat current advisories as the starting snapshot; notify only about
        // advisories created after the citizen opens the portal.
        knownAdvisoryIdsRef.current = new Set(nextAdvisories.map((item) => item.advisory_id));
      } else {
        const newAdvisories = nextAdvisories.filter((item) => !knownIds.has(item.advisory_id));
        knownAdvisoryIdsRef.current = new Set(nextAdvisories.map((item) => item.advisory_id));
        if (
          browserAlertsEnabledRef.current &&
          browserAlertPermissionRef.current === "granted" &&
          document.visibilityState !== "visible"
        ) {
          for (const advisory of newAdvisories) {
            try {
              new Notification(`FloodIQ · ${advisory.severity}`, {
                body: `${advisory.title}: ${advisory.message}`,
                tag: advisory.advisory_id,
              });
            } catch {
              // Keep the in-page advisory available if this browser blocks alerts.
            }
          }
        }
      }
      setAdvisories(nextAdvisories);
    }).catch(() => {});
    load();
    const id = setInterval(load, 15000);
    return () => clearInterval(id);
  }, []);

  const enableBrowserAlerts = async () => {
    if (!("Notification" in window)) {
      setBrowserAlertPermission("unsupported");
      return;
    }
    let permission: NotificationPermission;
    try {
      permission = await Notification.requestPermission();
    } catch {
      setBrowserAlertPermission("unsupported");
      browserAlertPermissionRef.current = "unsupported";
      return;
    }
    setBrowserAlertPermission(permission);
    browserAlertPermissionRef.current = permission;
    if (permission === "granted") {
      const enabled = !browserAlertsEnabled;
      setBrowserAlertsEnabled(enabled);
      browserAlertsEnabledRef.current = enabled;
      window.localStorage.setItem("floodiq_citizen_browser_alerts", String(enabled));
    }
  };
  const [submittedReceipt, setSubmittedReceipt] = useState<{
    incident: Incident;
    timeline: IncidentUpdate[];
  } | null>(null);

  const [trackId, setTrackId] = useState("");
  const [trackCode, setTrackCode] = useState("");
  const [trackResult, setTrackResult] = useState<PublicTrackResponse | null>(null);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [trackingLoading, setTrackingLoading] = useState(false);

  const [liveForecastAvailable, setLiveForecastAvailable] = useState<boolean>(true);
  const [forecastCached, setForecastCached] = useState<boolean>(false);
  const [forecastFetchedAt, setForecastFetchedAt] = useState<string | null>(null);
  const [liveForecastReason, setLiveForecastReason] = useState<string | null>(null);
  const [loadingRisk, setLoadingRisk] = useState<boolean>(true);
  const [followupQuestions, setFollowupQuestions] = useState<string[]>([]);
  const [followupAnswers, setFollowupAnswers] = useState<Record<number, "Yes" | "No">>({});

  useEffect(() => {
    if (reportType === "civic") {
      setFollowupQuestions([]);
      setFollowupAnswers({});
      return;
    }
    let active = true;
    api
      .getFollowupQuestions(category, lang)
      .then((res) => {
        if (active && Array.isArray(res.questions)) {
          setFollowupQuestions(res.questions);
          setFollowupAnswers({});
        }
      })
      .catch(() => {
        if (active) {
          const fallbackByLang: Record<CitizenLang, string[]> = {
            en: [
              "Is floodwater currently rising inside the building or street?",
              "Is anyone trapped, injured, elderly, a child, or needing urgent medical help?",
              "Are there downed power lines or submerged electrical boxes nearby?",
            ],
            hi: [
              "क्या इमारत या सड़क पर पानी अभी भी बढ़ रहा है?",
              "क्या कोई व्यक्ति फंसा हुआ, घायल, बुजुर्ग, बच्चा या तत्काल चिकित्सा सहायता का जरूरतमंद है?",
              "क्या आसपास बिजली के गिरे तार या पानी में डूबे ट्रांसफार्मर हैं?",
            ],
            te: [
              "భవనం లేదా వీధిలో వరద నీరు ఇంకా పెరుగుతోందా?",
              "ఎవరైనా చిక్కుకున్నారా, గాయపడ్డారా, వృద్ధులు, పిల్లలు లేదా తక్షణ వైద్య సహాయం అవసరమా?",
              "దగ్గరలో తెగిన విద్యుత్ తీగలు లేదా నీటిలో మునిగిన విద్యుత్ బాక్సులు ఉన్నాయా?",
            ],
          };
          setFollowupQuestions(fallbackByLang[lang] || fallbackByLang.en);
        }
      });
    return () => {
      active = false;
    };
  }, [category, lang, reportType]);

  const loadBaseData = useCallback(async () => {
    setLoadingRisk(true);
    try {
      const [zList, riskRes] = await Promise.all([
        api.getZones(),
        api.simulateRisk(0, false),
      ]);
      setZones(zList);
      setRiskZones(riskRes.zones);
      setLiveForecastAvailable(riskRes.forecast_available !== false);
      setForecastCached(Boolean(riskRes.forecast_cached));
      setForecastFetchedAt(riskRes.fetched_at || riskRes.last_successful_update_at || null);
      setLiveForecastReason(riskRes.cache_reason || riskRes.forecast_error || null);
      if (zList.length > 0) {
        setZoneId((prev) => (zList.some((z) => z.zone_id === prev) ? prev : zList[0].zone_id));
      }
    } catch {
      setLiveForecastAvailable(false);
      setForecastCached(false);
      setLiveForecastReason("Unable to reach assessment service.");
    } finally {
      setLoadingRisk(false);
    }
  }, []);

  const loadMyIncidents = useCallback(async () => {
    if (!user || (user.role !== "citizen" && user.role !== "authority")) {
      setMyIncidents([]);
      return;
    }
    setLoadingList(true);
    try {
      const list = await api.listCitizenIncidents();
      setMyIncidents(list);
    } catch {
      setMyIncidents([]);
    } finally {
      setLoadingList(false);
    }
  }, [user]);

  // Send any on-device queued reports and refresh local state. Reconnect handling
  // is global (OfflineQueueFlusher); here we also refresh when that fires.
  const flushQueue = useCallback(async () => {
    const sent = await flushOfflineQueue();
    setQueuedCount(queueCount());
    if (sent > 0) {
      setQueuedNotice(null);
      await loadMyIncidents();
    }
  }, [loadMyIncidents]);

  useEffect(() => {
    setQueuedCount(queueCount());
    void flushQueue();
    const onFlushed = () => {
      setQueuedCount(queueCount());
      setQueuedNotice(null);
      void loadMyIncidents();
    };
    window.addEventListener("floodiq:queue-flushed", onFlushed);
    return () => window.removeEventListener("floodiq:queue-flushed", onFlushed);
  }, [flushQueue, loadMyIncidents]);

  useEffect(() => {
    void loadBaseData();
  }, [loadBaseData]);

  useEffect(() => {
    void loadMyIncidents();
  }, [loadMyIncidents]);

  useAutoPoll(
    useCallback(async () => {
      if (tab === "my-incidents" && user) {
        await loadMyIncidents();
        const expandedIds = Object.keys(selectedTimeline);
        if (expandedIds.length > 0) {
          const entries = await Promise.all(
            expandedIds.map(async (id) => [id, await api.getTimeline(id)] as const)
          );
          setSelectedTimeline((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
        }
      } else if (tab === "track" && trackResult && trackId && trackCode) {
        try {
          const updated = await api.trackPublicIncident(trackId.trim(), trackCode.trim());
          setTrackResult(updated);
        } catch {
          // ignore transient poll error
        }
      }
    }, [loadMyIncidents, selectedTimeline, tab, trackCode, trackId, trackResult, user]),
    (tab === "my-incidents" && Boolean(user)) || (tab === "track" && Boolean(trackResult)),
    4000
  );

  function handlePhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) {
      setPhotoDataUrl(null);
      return;
    }
    if (file.size > 450 * 1024) {
      setSubmitError("Photo must be under 450 KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setSubmitError(null);
        setPhotoDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  function handleUseCurrentLocation() {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGeoStatus(
        "Browser location is unavailable on this device. Tap the map to place a pin or submit without coordinates.",
      );
      return;
    }
    setLocatingGps(true);
    setGeoStatus(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPinLat(Number(pos.coords.latitude.toFixed(6)));
        setPinLng(Number(pos.coords.longitude.toFixed(6)));
        setGeoStatus("Current location pinned. Tap or drag the pin on the map to adjust.");
        setLocatingGps(false);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGeoStatus(
            "Location permission denied. Tap the map to place a pin, or submit with an approximate landmark.",
          );
        } else {
          setGeoStatus(
            "Unable to fetch current location. Tap the map to place a pin or submit without coordinates.",
          );
        }
        setLocatingGps(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  }

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("floodiq_citizen_lang");
      if (saved === "en" || saved === "hi" || saved === "te") {
        setLang(saved);
      }
    } catch {
      // ignore
    }
    return () => {
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
      }
    };
  }, []);

  function handleChangeLang(next: CitizenLang) {
    setLang(next);
    try {
      window.localStorage.setItem("floodiq_citizen_lang", next);
    } catch {
      // ignore
    }
  }

  function handleDiscardVoice() {
    if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
    setVoiceBlob(null);
    setVoicePreviewUrl(null);
    setVoiceDurationSec(0);
    setVoiceError(null);
  }

  function handleStopRecording() {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  }

  async function handleStartRecording() {
    setVoiceError(null);
    if (
      typeof window === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setVoiceError(t.report.voiceErrUnsupported);
      return;
    }
    try {
      setRequestingMic(true);
      const stream = await Promise.race<MediaStream>([
        navigator.mediaDevices.getUserMedia({ audio: true }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new DOMException("Microphone request timed out.", "NotAllowedError")), 8000),
        ),
      ]);
      setRequestingMic(false);
      mediaStreamRef.current = stream;
      const candidateTypes = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
        "audio/mp4",
      ];
      const chosenMime =
        candidateTypes.find((mt) =>
          typeof MediaRecorder.isTypeSupported === "function" ? MediaRecorder.isTypeSupported(mt) : false,
        ) || "";

      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      voiceChunksRef.current = [];
      const startedAt = Date.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          voiceChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        if (mediaStreamRef.current) {
          mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
          mediaStreamRef.current = null;
        }
        const mime = (recorder.mimeType || chosenMime || "audio/webm").split(";")[0];
        const blob = new Blob(voiceChunksRef.current, { type: mime });
        const elapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        if (blob.size > 5 * 1024 * 1024) {
          setVoiceError(t.report.voiceErrTooLarge);
          return;
        }
        if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
        setVoiceBlob(blob);
        setVoiceMime(mime);
        setVoicePreviewUrl(URL.createObjectURL(blob));
        setVoiceDurationSec(elapsed);
      };

      recorder.start(250);
      setIsRecording(true);
      setRecordingSeconds(0);
      recordTimerRef.current = setInterval(() => {
        const secs = Math.floor((Date.now() - startedAt) / 1000);
        setRecordingSeconds(secs);
        if (secs >= 60) {
          handleStopRecording();
        }
      }, 250);
    } catch (err) {
      setRequestingMic(false);
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setVoiceError(t.report.voiceErrDenied);
      } else {
        setVoiceError(t.report.voiceErrGeneric);
      }
      setIsRecording(false);
    }
  }

  async function handleSubmitReport(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setQueuedNotice(null);
    if (!locationText.trim()) {
      setSubmitError(t.report.landmarkRequiredErr);
      return;
    }
    if (!description.trim() && !voiceBlob) {
      setSubmitError(t.report.descriptionRequiredErr);
      return;
    }
    setSubmitting(true);
    const answeredNotes = followupQuestions
      .map((q, idx) => (followupAnswers[idx] ? `${q} ${followupAnswers[idx]}.` : ""))
      .filter(Boolean)
      .join(" ");
    const combinedDescription = [description.trim(), answeredNotes].filter(Boolean).join(" ").trim();
    const clientReportId = newClientReportId();
    const payload = {
      zone_id: zoneId,
      reported_category: category,
      request_type: reportType,
      reported_urgency: reportedUrgency,
      location_text: locationText,
      latitude: pinLat,
      longitude: pinLng,
      people_affected: peopleAffected,
      description: combinedDescription,
      photo_data_url: photoDataUrl,
      client_report_id: clientReportId,
      report_language: lang,
    };

    const queueOffline = () => {
      if (voiceBlob) {
        setSubmitError(t.report.offlineQueuedNotice);
        return;
      }
      enqueueReport({ ...payload, queued_at: new Date().toISOString() });
      setQueuedCount(queueCount());
      setQueuedNotice(t.report.offlineQueuedNotice);
      setDescription("");
      setFollowupAnswers({});
      setLocationText("");
      setPinLat(null);
      setPinLng(null);
      setGeoStatus(null);
      setPhotoDataUrl(null);
      setPeopleAffected(1);
      setReportedUrgency("High");
    };

    // Offline up-front: don't even attempt the network call.
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      queueOffline();
      setSubmitting(false);
      return;
    }

    try {
      let res;
      if (voiceBlob) {
        const fd = new FormData();
        fd.append("zone_id", zoneId);
        fd.append("location_text", locationText);
        fd.append("reported_category", category);
        fd.append("request_type", reportType);
        fd.append("reported_urgency", reportedUrgency);
        fd.append("people_affected", String(peopleAffected));
        fd.append("description", combinedDescription);
        fd.append("report_language", lang);
        fd.append("client_report_id", clientReportId);
        if (pinLat != null) fd.append("latitude", String(pinLat));
        if (pinLng != null) fd.append("longitude", String(pinLng));
        if (voiceDurationSec > 0) fd.append("voice_duration_sec", String(voiceDurationSec));
        const ext = voiceMime.includes("ogg") ? "ogg" : voiceMime.includes("mp4") ? "m4a" : "webm";
        fd.append("audio", voiceBlob, `voice-report.${ext}`);
        res = await api.createVoiceIncident(fd);
      } else {
        res = await api.createIncident(payload);
      }
      setSubmittedReceipt({ incident: res.incident, timeline: res.timeline });
      setTrackId(res.incident.incident_id);
      setTrackCode(res.incident.tracking_code || "");
      setDescription("");
      setFollowupAnswers({});
      setLocationText("");
      setPinLat(null);
      setPinLng(null);
      setGeoStatus(null);
      setPhotoDataUrl(null);
      handleDiscardVoice();
      setPeopleAffected(1);
      setReportedUrgency("High");
      await loadMyIncidents();
    } catch (err) {
      // Network failure mid-request (e.g. connection dropped) → queue it.
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        queueOffline();
      } else {
        setSubmitError(err instanceof Error ? err.message : "Failed to submit incident.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTrackLookup(e: React.FormEvent) {
    e.preventDefault();
    setTrackError(null);
    setTrackResult(null);
    setTrackingLoading(true);
    try {
      const res = await api.trackPublicIncident(trackId.trim(), trackCode.trim());
      setTrackResult(res);
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : "Incident not found.");
    } finally {
      setTrackingLoading(false);
    }
  }

  async function toggleTimeline(incId: string) {
    if (selectedTimeline[incId]) {
      setSelectedTimeline((prev) => {
        const next = { ...prev };
        delete next[incId];
        return next;
      });
      return;
    }
    try {
      const tl = await api.getTimeline(incId);
      setSelectedTimeline((prev) => ({ ...prev, [incId]: tl }));
    } catch {
      // ignore
    }
  }

  const highRiskCount = riskZones.filter(
    (z) => z.risk_level === "High" || z.risk_level === "Critical"
  ).length;
  const topZone = riskZones[0];

  const NAV_TABS = [
    { id: "overview" as const, label: t.tabs.overview, icon: LayoutGrid },
    { id: "report" as const, label: t.tabs.report, icon: Siren },
    { id: "my-incidents" as const, label: t.tabs.myReports, icon: ClipboardList },
    // Guest reporters have no "My Reports" page, so they track by code. Logged-in
    // citizens see the same data in My Reports, so the Tracking tab is hidden for them.
    ...(!user ? [{ id: "track" as const, label: t.tabs.track, icon: Search }] : []),
    { id: "safety" as const, label: t.tabs.safety, icon: ShieldCheck },
  ];

  const activeNavTab = NAV_TABS.find((n) => n.id === tab) ?? NAV_TABS[0];

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] pb-20 md:pb-8">
      {/* HyQ Horizontal Top Navigation Bar (restored horizontal Citizen layout) */}
      <header className="sticky top-0 z-30 bg-[var(--bg-topbar)]/95 backdrop-blur border-b border-[var(--border-hairline)]">
        <div className="w-full px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-4">
          {/* Left: HyQ Citizen Branding */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              className="md:hidden p-1.5 rounded-[7px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer shrink-0"
              aria-label={mobileNavOpen ? "Close citizen menu" : "Open citizen menu"}
              aria-expanded={mobileNavOpen}
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            <HyQLogo variant="light" className="w-10 h-7 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[16px] font-extrabold tracking-tight text-[#123D2B] dark:text-[#5FD397] whitespace-nowrap">
                  HyQ
                </span>
                <span className="text-[13px] font-bold text-[var(--text-primary)] whitespace-nowrap hidden sm:inline">
                  Hyderabad Citizen
                </span>
                <span className="px-2 py-0.5 rounded-[5px] bg-[#E8F1E7] dark:bg-[#193B2C] border border-[#B6D2B2] dark:border-[#2F6A4F] text-[#123D2B] dark:text-[#F5C928] text-[10px] font-bold uppercase whitespace-nowrap">
                  {t.portalTitle}
                </span>
              </div>
              <p className="hidden sm:block text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                {activeNavTab.label} · {user ? user.full_name : t.auth.guestNote}
              </p>
            </div>
          </div>

          {/* Right: Advisories, Language, Theme, Profile & Sign Out */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void enableBrowserAlerts()}
              disabled={browserAlertPermission === "unsupported" || browserAlertPermission === "denied"}
              title={
                browserAlertPermission === "unsupported"
                  ? "Browser notifications are not supported on this device"
                  : browserAlertPermission === "denied"
                  ? "Allow notifications for this site in your browser settings"
                  : browserAlertsEnabled
                  ? "Turn off advisory notifications on this device"
                  : "Enable notifications for new official advisories"
              }
              aria-label={browserAlertsEnabled ? "Turn off advisory notifications" : "Enable advisory notifications"}
              className="flex items-center gap-1 px-2 py-1.5 rounded-[7px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-[10.5px] font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {browserAlertsEnabled ? <BellRing className="w-3.5 h-3.5 text-[#D97706]" /> : <Bell className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{browserAlertsEnabled ? "Alerts on" : "Enable alerts"}</span>
            </button>
            {advisories.length > 0 && (
              <button
                type="button"
                onClick={() => setTab("overview")}
                title={`${advisories.length} active municipal advisories`}
                className="relative p-1.5 rounded-[7px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer"
                aria-label={`${advisories.length} active municipal advisories`}
              >
                <Bell className="w-3.5 h-3.5 text-[#D97706]" />
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#C93B32] text-white text-[9px] font-bold flex items-center justify-center">
                  {advisories.length}
                </span>
              </button>
            )}

            <div className="flex items-center gap-1 px-2 py-1 rounded-[7px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
              <Globe className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
              <label htmlFor="citizen-lang-select" className="sr-only">
                {t.languageLabel}
              </label>
              <select
                id="citizen-lang-select"
                aria-label={t.languageLabel}
                value={lang}
                onChange={(e) => handleChangeLang(e.target.value as CitizenLang)}
                className="bg-transparent text-[11.5px] font-bold text-[var(--text-primary)] focus:outline-none cursor-pointer"
              >
                {(Object.keys(LANGUAGE_LABELS) as CitizenLang[]).map((code) => (
                  <option key={code} value={code} className="bg-[var(--bg-panel)] text-[var(--text-primary)]">
                    {LANGUAGE_LABELS[code].native}
                  </option>
                ))}
              </select>
            </div>

            <ThemeToggle compact />

            {/* User profile badge */}
            <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-[7px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11.5px]">
              <UserCheck className="w-3.5 h-3.5 text-[#15965B] shrink-0" />
              <span className="font-semibold text-[var(--text-primary)] max-w-[130px] truncate">
                {user ? user.full_name : "Guest Citizen"}
              </span>
              <span className="px-1.5 py-0.5 rounded-[4px] bg-[#123D2B] text-[#F5C928] text-[9px] font-bold uppercase">
                {user ? "Citizen" : "Guest"}
              </span>
            </div>

            {user ? (
              <button
                type="button"
                onClick={async () => {
                  await logout();
                  router.replace("/login");
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[7px] bg-[var(--bg-elevated)] hover:border-[var(--accent)] border border-[var(--border-hairline)] text-[11.5px] font-semibold text-[var(--text-primary)] cursor-pointer"
                aria-label={t.auth.logout}
              >
                <LogOut className="w-3.5 h-3.5 text-[#123D2B] dark:text-[#F5C928]" />
                <span className="hidden sm:inline">{t.auth.logout}</span>
              </button>
            ) : (
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11.5px] font-bold"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{t.auth.signIn}</span>
              </Link>
            )}
          </div>
        </div>

        {/* Desktop & Tablet Horizontal Navigation Strip */}
        <nav
          aria-label="Citizen Portal Navigation"
          className="hidden md:block bg-[#123D2B] border-t border-[#245740]"
        >
          <div className="w-full px-4 sm:px-6 lg:px-8 py-2 flex items-center gap-2 overflow-x-auto">
            {NAV_TABS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-[8px] text-[12.5px] whitespace-nowrap transition-colors border cursor-pointer shrink-0 ${
                    active
                      ? "bg-[#1A563D] border-[#F5C928]/80 text-[#F5C928] font-bold shadow-2xs"
                      : "border-transparent text-[#D3E4D8] hover:bg-[#194E38] hover:text-white font-medium"
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? "text-[#F5C928]" : "text-[#9DC3AD]"}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}

            <span className="h-5 w-px bg-[#2C654B] mx-1 shrink-0" aria-hidden="true" />

            <Link
              href="/citizen/offline"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-[8px] border border-[#2C654B] bg-[#184833] hover:border-[#F5C928] text-[12.5px] font-semibold text-[#E8F1E7] whitespace-nowrap shrink-0"
            >
              <WifiOff className="w-3.5 h-3.5 text-[#F5C928] shrink-0" />
              <span>Low-Network SMS Mode</span>
            </Link>
          </div>
        </nav>

        {/* Compact Mobile Dropdown Menu */}
        {mobileNavOpen && (
          <nav
            aria-label="Mobile Citizen Navigation"
            className="md:hidden bg-[#123D2B] border-t border-[#245740] px-4 py-3 space-y-1.5"
          >
            {NAV_TABS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTab(item.id);
                    setMobileNavOpen(false);
                  }}
                  aria-current={active ? "page" : undefined}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-[8px] text-[12.5px] border cursor-pointer text-left ${
                    active
                      ? "bg-[#1A563D] border-[#F5C928]/80 text-[#F5C928] font-bold"
                      : "border-transparent text-[#D3E4D8] hover:bg-[#194E38] hover:text-white font-medium"
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? "text-[#F5C928]" : "text-[#9DC3AD]"}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
            <Link
              href="/citizen/offline"
              onClick={() => setMobileNavOpen(false)}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-[8px] border border-[#2C654B] bg-[#184833] text-[12.5px] font-semibold text-[#E8F1E7]"
            >
              <WifiOff className="w-4 h-4 text-[#F5C928] shrink-0" />
              <span>Low-Network SMS Mode</span>
            </Link>
            <div className="pt-2 mt-2 border-t border-[#255A42] flex items-center justify-between gap-2 text-[11.5px] text-[#E8F1E7]">
              <div className="flex items-center gap-1.5 min-w-0">
                <UserCheck className="w-3.5 h-3.5 text-[#F5C928] shrink-0" />
                <span className="truncate font-semibold">{user ? user.full_name : "Guest Citizen"}</span>
              </div>
              {user ? (
                <button
                  type="button"
                  onClick={async () => {
                    setMobileNavOpen(false);
                    await logout();
                    router.replace("/login");
                  }}
                  className="px-2.5 py-1 rounded-[6px] bg-[#184833] border border-[#2E6B4F] text-[11px] font-semibold cursor-pointer"
                >
                  {t.auth.logout}
                </button>
              ) : (
                <Link
                  href="/login"
                  className="px-2.5 py-1 rounded-[6px] bg-[#F5C928] text-[#111A17] text-[11px] font-bold"
                >
                  {t.auth.signIn}
                </Link>
              )}
            </div>
          </nav>
        )}
      </header>

      <main className="w-full px-4 sm:px-6 lg:px-8 pt-5 space-y-5">
          {/* Risk Advisory Strip */}
          <div
            className={`px-3.5 py-2.5 rounded-[10px] border flex items-center justify-between gap-2 text-[11.5px] font-bold ${
              !liveForecastAvailable
                ? "bg-[var(--bg-elevated)] border-[var(--border-active)] text-[var(--text-secondary)]"
                : forecastCached
                ? "bg-[#FEF9E2] dark:bg-[#F5C928]/15 border-[#EED46D] dark:border-[#F5C928]/45 text-[#7A5B00] dark:text-[#F5D65C]"
                : highRiskCount > 0
                ? "bg-[#FEF2F2] dark:bg-[#C93B32]/15 border-[#E7A9A4] dark:border-[#C93B32]/40 text-[#991B1B] dark:text-[#F29B95]"
                : "bg-[#E8F5EE] dark:bg-[#15965B]/15 border-[#A5D9BE] dark:border-[#15965B]/40 text-[#0E683E] dark:text-[#5FD397]"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  !liveForecastAvailable
                    ? "bg-[#5A6E62]"
                    : forecastCached
                    ? "bg-[#F5C928]"
                    : highRiskCount > 0
                    ? "bg-[#C93B32]"
                    : "bg-[#15965B]"
                }`}
              />
              <span className="whitespace-normal sm:truncate">
                {loadingRisk && riskZones.length === 0
                  ? "Checking live flood risk assessment..."
                  : !liveForecastAvailable
                  ? "Live weather temporarily unavailable — emergency reporting & tracking remain active"
                  : forecastCached
                  ? `Live weather temporarily unavailable — showing last available assessment${forecastFetchedAt ? ` (updated ${forecastFetchedAt.slice(0, 16).replace("T", " ")} UTC)` : ""}`
                  : highRiskCount > 0
                  ? `FLOOD RISK ADVISORY: ${highRiskCount} OF ${riskZones.length || zones.length || 5} HYDERABAD ZONES AT HIGH/CRITICAL RISK`
                  : `FLOOD RISK ADVISORY: ${riskZones.length || zones.length || 5} HYDERABAD ZONES AT LOW/MODERATE RISK`}
              </span>
            </div>
            <span className="shrink-0 font-mono">
              {liveForecastAvailable && topZone ? `${topZone.rainfall_mm} mm` : "—"}
            </span>
          </div>

          <Link
            href="/citizen/offline"
            className="flex items-center gap-2 px-3.5 py-2.5 rounded-[10px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] hover:border-[var(--accent)] text-[12px] font-semibold text-[var(--text-primary)] shadow-2xs"
          >
            <WifiOff className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <span className="min-w-0">
              No network or tower? Send a report by SMS from the low-network page.
            </span>
            <span className="ml-auto shrink-0 text-[var(--accent)] font-bold">Open →</span>
          </Link>

          {advisories.length > 0 && (
            <div className="space-y-2">
              {advisories.map((adv) => {
                const tone =
                  adv.severity === "Emergency"
                    ? "bg-[#FEF2F2] dark:bg-[#C93B32]/18 border-[#E7A9A4] dark:border-[#C93B32]/50 text-[#991B1B] dark:text-[#F29B95]"
                    : adv.severity === "Warning"
                    ? "bg-[#FEF9E2] dark:bg-[#F5C928]/15 border-[#EED46D] dark:border-[#F5C928]/45 text-[#7A5B00] dark:text-[#F5D65C]"
                    : "bg-[#E8F5EE] dark:bg-[#15965B]/15 border-[#A5D9BE] dark:border-[#15965B]/40 text-[#0E683E] dark:text-[#5FD397]";
                return (
                  <div key={adv.advisory_id} className={`p-3.5 rounded-[10px] border ${tone}`}>
                    <div className="flex items-center gap-2 text-[12.5px] font-bold">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span className="uppercase tracking-wide text-[10.5px]">{adv.severity} · Official Advisory</span>
                      <span className="ml-auto text-[10px] font-normal opacity-80">
                        {adv.zone_id === "all" ? "All zones" : adv.zone_id}
                      </span>
                    </div>
                    <div className="text-[13.5px] font-bold mt-1">{adv.title}</div>
                    <div className="text-[12px] mt-0.5 font-medium opacity-90">{adv.message}</div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Advisories */}

          {/* TAB 1: CITIZEN OVERVIEW DASHBOARD */}
          {tab === "overview" && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Zone Flood Advisory Card */}
                {(() => {
                  const isInitialLoading = loadingRisk && riskZones.length === 0;
                  const cardStyle = isInitialLoading
                    ? "bg-[#192A22] text-white border border-[#2F4E3F]"
                    : !liveForecastAvailable
                    ? "bg-[#192A22] text-white border border-[#2F4E3F]"
                    : forecastCached
                    ? "bg-[#1C2A22] text-white border border-[#F5C928]/60"
                    : topZone?.risk_level === "Critical"
                    ? "bg-[#A82B24] text-white border border-[#C93B32]"
                    : topZone?.risk_level === "High"
                    ? "bg-[#B85F0A] text-white border border-[#D97706]"
                    : topZone?.risk_level === "Moderate"
                    ? "bg-[#8F6808] text-white border border-[#F5C928]/70"
                    : "bg-[#123D2B] text-white border border-[#256347]";

                  const statusLabel = isInitialLoading
                    ? "Checking forecast..."
                    : !liveForecastAvailable
                    ? "No live assessment available"
                    : forecastCached
                    ? "Cached Assessment"
                    : "Live Weather Forecast";

                  return (
                    <div className={`rounded-[14px] p-5 space-y-3 shadow-sm ${cardStyle}`}>
                      <div className="flex items-center justify-between gap-2 text-[10.5px] font-bold uppercase tracking-[0.06em]">
                        <span className="px-2.5 py-0.5 rounded-full bg-white/15">Zone Risk Advisory</span>
                        <span className="text-[#F5C928]">{statusLabel}</span>
                      </div>
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-[#F5C928]" />
                        <div>
                          <h1 className="text-[18px] font-bold leading-snug">
                            {isInitialLoading
                              ? "Loading Hyderabad flood assessment"
                              : topZone
                              ? `${topZone.zone_name}: ${topZone.risk_level} Flood Risk`
                              : "Live weather temporarily unavailable"}
                          </h1>
                          <p className="text-[12.5px] text-white/90 mt-1">
                            {isInitialLoading ? (
                              "Fetching the latest rainfall forecast for all 5 assessment zones..."
                            ) : topZone ? (
                              forecastCached ? (
                                <>
                                  Live weather temporarily unavailable — showing last available assessment (
                                  {topZone.risk_score}/100 under {topZone.rainfall_mm} mm 24h forecast
                                  {forecastFetchedAt ? `, last updated ${forecastFetchedAt.slice(0, 16).replace("T", " ")} UTC` : ""}).
                                </>
                              ) : (
                                <>
                                  Estimated risk index is {topZone.risk_score}/100 under {topZone.rainfall_mm} mm 24h forecast rainfall
                                  {forecastFetchedAt ? ` (last updated ${forecastFetchedAt.slice(0, 16).replace("T", " ")} UTC)` : ""}.
                                </>
                              )
                            ) : (
                              "Live forecast updates could not be retrieved right now. Emergency reporting, safety guidance, and incident tracking remain active."
                            )}
                          </p>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/20 text-[12px]">
                        <div>
                          <div className="text-[10px] uppercase text-white/80 font-bold">Highest Zone</div>
                          <div className="font-bold text-[15px]">
                            {topZone ? `${topZone.risk_score}/100` : "No assessment"}
                          </div>
                        </div>
                        <div className="flex items-end justify-between gap-2">
                          <div>
                            <div className="text-[10px] uppercase text-white/80 font-bold">24h Forecast</div>
                            <div className="font-bold text-[15px]">
                              {liveForecastAvailable && topZone ? `${topZone.rainfall_mm} mm` : "Unavailable"}
                            </div>
                          </div>
                          {(!liveForecastAvailable || forecastCached) && (
                            <button
                              type="button"
                              onClick={() => void loadBaseData()}
                              disabled={loadingRisk}
                              className="px-2.5 py-1 rounded-[6px] bg-white/15 hover:bg-white/25 border border-white/25 text-[11px] font-bold cursor-pointer disabled:opacity-60"
                            >
                              {loadingRisk ? "Retrying..." : "Retry"}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Prominent Priority SOS CTA Card */}
                <div className="rounded-[14px] p-5 bg-[#123D2B] border border-[#2A684C] text-white flex flex-col justify-between space-y-4 shadow-sm">
                  <div className="space-y-2">
                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#C93B32] text-white text-[10px] font-bold uppercase tracking-wider">
                      Priority SOS Line
                    </span>
                    <h2 className="text-[20px] font-bold leading-tight">
                      Report Flooding &amp; Request Aid
                    </h2>
                    <p className="text-[12.5px] text-[#D3E4D8]">
                      Direct pipeline to Hyderabad Municipal Authority Operations &amp; Emergency Response Teams.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab("report")}
                    className="w-full py-3 px-4 rounded-[10px] bg-[#F5C928] hover:bg-[#FFD743] text-[#111A17] text-[13.5px] font-extrabold flex items-center justify-between transition-colors cursor-pointer shadow-xs"
                  >
                    <span>Submit Emergency Report</span>
                    <span>→</span>
                  </button>
                </div>
              </div>

              {/* Interactive Hyderabad Flood-Risk Map */}
              {riskZones.length > 0 && (
                <div
                  style={{ boxShadow: "var(--card-shadow)" }}
                  className="rounded-[14px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-[15px] font-bold text-[var(--text-primary)]">
                        Hyderabad Nearby Flood-Risk Map
                      </h2>
                      <p className="text-[11.5px] text-[var(--text-muted)]">
                        Interactive Musi River &amp; catchment zones. Tap any marker for details.
                      </p>
                    </div>
                    <Badge tone="accent">{riskZones.length} Active Zones</Badge>
                  </div>
                  <HyderabadMap zones={riskZones} height={310} showEntitiesLegend={false} />
                </div>
              )}

              {/* Rapid Emergency Desks */}
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Rapid Emergency Desks
                  </span>
                  <span className="text-[11px] font-semibold text-[var(--accent)]">
                    Telangana emergency numbers · Tap to call
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  {[
                    { num: "108", label: "Ambulance" },
                    { num: "101", label: "Fire & Rescue" },
                    { num: "100", label: "Police" },
                  ].map((d) => (
                    <a
                      key={d.num}
                      href={`tel:${d.num}`}
                      aria-label={`Call ${d.label} at ${d.num}`}
                      style={{ boxShadow: "var(--card-shadow)" }}
                      className="block p-3.5 rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-center space-y-1 hover:border-[var(--accent)] transition-colors"
                    >
                      <Phone className="w-4 h-4 mx-auto text-[var(--accent)]" />
                      <div className="text-[16px] font-bold text-[var(--text-primary)]">{d.num}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{d.label}</div>
                    </a>
                  ))}
                </div>
              </div>

            {/* Neighborhood Live Status (Real Backend Zone Data) */}
            <div
              style={{ boxShadow: "var(--card-shadow)" }}
              className="rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[15px] font-bold text-[var(--text-primary)]">
                    Neighborhood Risk Status
                  </h2>
                  {forecastCached && (
                    <p className="text-[11px] text-[#92400E] dark:text-[#C08A2E] mt-0.5">
                      Live weather temporarily unavailable — showing last available assessment.
                    </p>
                  )}
                </div>
                <span className="text-[11px] font-semibold text-[var(--accent)]">
                  {riskZones.length > 0
                    ? `${riskZones.length} Assessment Zones`
                    : `${zones.length} Assessment Zones`}
                </span>
              </div>

              {loadingRisk && zones.length === 0 && riskZones.length === 0 ? (
                <div className="p-4 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12.5px] text-[var(--text-secondary)]">
                  Loading neighborhood zone assessments...
                </div>
              ) : riskZones.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {riskZones.map((z) => {
                    const safetyTip =
                      z.risk_level === "Critical"
                        ? "Move to higher ground or request rescue if water is rising."
                        : z.risk_level === "High"
                        ? "Avoid flooded roads, underpasses, and low bridges."
                        : z.risk_level === "Moderate"
                        ? "Watch drainage levels and keep emergency contacts handy."
                        : "Normal caution — monitor local weather updates.";
                    return (
                      <div
                        key={z.zone_id}
                        className="p-3 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-[13.5px] font-bold text-[var(--text-primary)] truncate">
                            {z.zone_name}
                          </div>
                          <Badge tone={toneFromBand(z.risk_level)}>{z.risk_level}</Badge>
                        </div>
                        <div className="text-[11.5px] text-[var(--text-secondary)]">
                          Risk: <strong className="text-[var(--text-primary)]">{z.risk_score}/100</strong> · 24h Rain:{" "}
                          <strong className="text-[var(--text-primary)]">{z.rainfall_mm} mm</strong>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">{safetyTip}</div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="p-3 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
                    <span>
                      {liveForecastReason || "Live weather forecast is temporarily unavailable."} Showing configured
                      monitoring zones without fabricated risk scores.
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void loadBaseData()}
                        disabled={loadingRisk}
                        className="px-2.5 py-1 rounded-[6px] bg-[var(--bg-panel)] border border-[var(--border-active)] hover:border-[var(--accent)] text-[11.5px] font-bold text-[var(--text-primary)] cursor-pointer disabled:opacity-60"
                      >
                        {loadingRisk ? "Retrying..." : "Retry"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab("report")}
                        className="px-2.5 py-1 rounded-[6px] bg-[var(--accent)] text-[var(--accent-fg)] text-[11.5px] font-bold cursor-pointer"
                      >
                        Report Emergency
                      </button>
                    </div>
                  </div>
                  {zones.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {zones.map((z) => (
                        <div
                          key={z.zone_id}
                          className="p-3 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="text-[13.5px] font-bold text-[var(--text-primary)] truncate">
                              {z.zone_name}
                            </div>
                            <span className="px-2 py-0.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[10.5px] font-semibold text-[var(--text-muted)]">
                              No assessment
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            Awaiting live weather forecast. Report local flooding directly if observed.
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Quick My Reports / Track Banner */}
            <div
              style={{ boxShadow: "var(--card-shadow)" }}
              className="rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div>
                <div className="text-[14px] font-bold text-[var(--text-primary)]">
                  {user ? `My Active Reports (${myIncidents.length})` : "Track Your Incident"}
                </div>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  {user
                    ? "View live authority review, assigned response team, and chronological timeline."
                    : "Have an Incident ID and Tracking Code (TRK-...)? Check live dispatch status."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab(user ? "my-incidents" : "track")}
                className="px-4 py-2 rounded-[8px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12.5px] font-bold cursor-pointer"
              >
                {user ? "Open My Reports" : "Track by Code"}
              </button>
            </div>
          </div>
        )}

        {/* TAB 2: REPORT EMERGENCY (Matches Stitch report_emergency.png) */}
        {tab === "report" && (
          <div
            style={{ boxShadow: "var(--card-shadow)" }}
            className="rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] p-5 space-y-5"
          >
            <div className="space-y-1 border-b border-[var(--border-hairline)] pb-3">
              <div className="flex items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded-[4px] bg-[#C0504A] text-white text-[10px] font-bold uppercase tracking-wider">
                  Priority Triage Channel
                </span>
                <span className="text-[11px] font-semibold text-[var(--accent)]">
                  {user ? "Account Linked" : "Guest Report"}
                </span>
              </div>
              <h2 className="text-[20px] font-bold text-[var(--text-primary)] pt-1">
                {t.report.heading}
              </h2>
              <p className="text-[12.5px] text-[var(--text-secondary)]">
                {t.report.subheading}
              </p>
            </div>

            {submittedReceipt && (
              <div className="p-4 rounded-[10px] bg-[#E8F5EE] dark:bg-[#15965B]/15 border border-[#A5D9BE] dark:border-[#15965B]/45 space-y-2.5">
                <div className="flex items-center gap-2 text-[#0E683E] dark:text-[#5FD397] font-bold text-[14px]">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t.report.receiptTitle}</span>
                </div>
                <div className={`p-2.5 rounded-[8px] border text-[12.5px] font-semibold ${HELP_TONE[helpStatus(submittedReceipt.incident.status).tone]}`}>
                  {helpStatus(submittedReceipt.incident.status).label}
                </div>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  {t.report.receiptSubtitle}
                </p>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[var(--text-primary)] font-semibold">
                    {t.report.receiptLanguage}: {formatReportLanguageLabel(submittedReceipt.incident.report_language)}
                  </span>
                  {submittedReceipt.incident.voice_audio_path && (
                    <span className="px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--accent)]/40 text-[var(--accent)] font-semibold">
                      {t.report.receiptVoiceAttached}
                    </span>
                  )}
                </div>
                {user ? (
                  <button
                    type="button"
                    onClick={() => setTab("my-incidents")}
                    className="text-[12.5px] font-bold text-[var(--accent)] underline cursor-pointer"
                  >
                    {t.tabs.myReports} →
                  </button>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2.5 text-[12px]">
                      <div className="p-2.5 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-hairline)]">
                        <div className="text-[var(--text-muted)] text-[10px] uppercase font-bold">{t.report.receiptIncidentId}</div>
                        <div className="font-mono font-bold text-[var(--text-primary)]">
                          {submittedReceipt.incident.incident_id}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-hairline)]">
                        <div className="text-[var(--text-muted)] text-[10px] uppercase font-bold">{t.report.receiptTrackingCode}</div>
                        <div className="font-mono font-bold text-[var(--accent)]">
                          {submittedReceipt.incident.tracking_code}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab("track")}
                      className="text-[12.5px] font-bold text-[var(--accent)] underline cursor-pointer"
                    >
                      {t.report.receiptTrackNow} →
                    </button>
                  </>
                )}
              </div>
            )}

            {submitError && (
              <div className="p-3 rounded-[8px] bg-[#FEF2F2] dark:bg-[#D9635C]/15 border border-[#DCA8A3] dark:border-[#D9635C]/45 text-[12.5px] text-[#991B1B] dark:text-[#E5A099]">
                {submitError}
              </div>
            )}

            {queuedNotice && (
              <div className="flex items-start gap-2 p-3 rounded-[8px] bg-[#FFFBEB] dark:bg-[#C08A2E]/15 border border-[#D8BB6A] dark:border-[#C08A2E]/45 text-[12.5px] text-[#92400E] dark:text-[#C08A2E]">
                <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{queuedNotice}</span>
              </div>
            )}

            {queuedCount > 0 && (
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[12px] text-[var(--text-secondary)]">
                <span className="flex items-center gap-1.5">
                  <WifiOff className="w-3.5 h-3.5 text-[#8A5F1B] dark:text-[#C08A2E]" />
                  <b className="text-[var(--text-primary)]">{queuedCount}</b> report{queuedCount > 1 ? "s" : ""} queued on this device
                </span>
                <button
                  type="button"
                  onClick={() => void flushQueue()}
                  className="px-2.5 py-1 rounded-[6px] bg-[var(--bg-panel)] border border-[var(--border-active)] hover:border-[var(--accent)] text-[var(--text-primary)] font-semibold text-[11px] cursor-pointer"
                >
                  Retry now
                </button>
              </div>
            )}

            <form onSubmit={handleSubmitReport} className="space-y-4">
              {/* Zone & Landmark */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="citizen-zone"
                    className="block text-[11px] font-bold uppercase text-[var(--text-secondary)] mb-1"
                  >
                    {t.report.zoneLabel}
                  </label>
                  <select
                    id="citizen-zone"
                    value={zoneId}
                    onChange={(e) => setZoneId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-active)] text-[13.5px] text-[var(--text-primary)]"
                  >
                    {zones.map((z) => (
                      <option key={z.zone_id} value={z.zone_id}>
                        {z.zone_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="citizen-landmark"
                    className="block text-[11px] font-bold uppercase text-[var(--text-secondary)] mb-1"
                  >
                    {t.report.landmarkLabel}
                  </label>
                  <input
                    id="citizen-landmark"
                    type="text"
                    required
                    value={locationText}
                    onChange={(e) => setLocationText(e.target.value)}
                    placeholder={t.report.landmarkPlaceholder}
                    className="w-full px-3 py-2.5 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-active)] text-[13.5px] text-[var(--text-primary)]"
                  />
                </div>
              </div>

              {/* Optional Map Pin & Current Location */}
              {(() => {
                const selectedZone = zones.find((z) => z.zone_id === zoneId);
                const hasPin = pinLat !== null && pinLng !== null;
                return (
                  <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-bold uppercase text-[var(--text-secondary)]">
                          {t.report.pinHeading}
                        </div>
                        <p className="text-[12px] text-[var(--text-muted)]">
                          {hasPin
                            ? `${t.report.pinSelectedPrefix}: ${pinLat!.toFixed(5)}, ${pinLng!.toFixed(5)}`
                            : t.report.pinEmptyHint}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleUseCurrentLocation}
                          disabled={locatingGps}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-active)] bg-[var(--bg-panel)] hover:bg-[var(--bg-card-hover)] text-[11.5px] font-bold text-[var(--text-primary)] cursor-pointer disabled:opacity-60"
                        >
                          <LocateFixed className="w-3.5 h-3.5 text-[var(--accent)]" />
                          {locatingGps ? t.report.locating : t.report.useCurrentLocation}
                        </button>
                        {hasPin && (
                          <button
                            type="button"
                            onClick={() => {
                              setPinLat(null);
                              setPinLng(null);
                              setGeoStatus(null);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-panel)] hover:bg-[var(--bg-card-hover)] text-[11.5px] font-semibold text-[var(--text-secondary)] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            {t.report.clearPin}
                          </button>
                        )}
                      </div>
                    </div>

                    {geoStatus && (
                      <div className="text-[11.5px] text-[var(--text-secondary)] bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[6px] px-2.5 py-1.5">
                        {geoStatus}
                      </div>
                    )}

                    <IncidentLocationMap
                      editable
                      latitude={pinLat}
                      longitude={pinLng}
                      fallbackLat={selectedZone?.latitude ?? 17.385}
                      fallbackLon={selectedZone?.longitude ?? 78.4867}
                      label={locationText || selectedZone?.zone_name || "Incident pin"}
                      height={210}
                      onSelect={(lat, lon) => {
                        setPinLat(lat);
                        setPinLng(lon);
                        setGeoStatus(null);
                      }}
                    />
                  </div>
                );
              })()}

              {/* Report type: emergency vs civic restoration */}
              <div className="space-y-2">
                <span className="text-[12px] font-bold text-[var(--text-primary)]">
                  {reportTypeCopy.label}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(["emergency", "civic"] as const).map((type) => {
                    const active = reportType === type;
                    return (
                      <button
                        key={type}
                        type="button"
                        onClick={() => {
                          setReportType(type);
                          setCategory(type === "civic" ? CIVIC_CATEGORIES[0].id : EMERGENCY_CATEGORIES[0].id);
                        }}
                        className={`p-3 rounded-[10px] border text-left transition-colors cursor-pointer ${
                          active
                            ? "bg-[var(--bg-elevated)] border-[var(--accent)]"
                            : "bg-[var(--bg-panel)] border-[var(--border-hairline)] hover:border-[var(--border-active)]"
                        }`}
                      >
                        <div className="text-[13px] font-bold text-[var(--text-primary)]">
                          {type === "emergency" ? reportTypeCopy.emergency : reportTypeCopy.civic}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                          {type === "emergency" ? reportTypeCopy.emergencyHint : reportTypeCopy.civicHint}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Category Selector Cards */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-bold text-[var(--text-primary)]">
                    {t.report.step1Category}
                  </span>
                  <span className="text-[10.5px] font-bold uppercase text-[var(--accent)]">
                    {t.report.selectOne}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {categoryOptions.map((c) => {
                    const active = category === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setCategory(c.id)}
                        className={`p-3 rounded-[10px] border text-left transition-all cursor-pointer ${
                          active
                            ? "bg-[var(--bg-elevated)] border-[var(--accent)] ring-1 ring-[var(--accent)]/30"
                            : "bg-[var(--bg-panel)] border-[var(--border-hairline)] hover:border-[var(--border-active)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-bold text-[var(--text-primary)]">
                            {t.report.categories[c.id] || c.label}
                          </span>
                          <span
                            className={`w-4 h-4 rounded-full border flex items-center justify-center text-[10px] ${
                              active
                                ? "bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-fg)]"
                                : "border-[var(--border-active)]"
                            }`}
                          >
                            {active ? "✓" : ""}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-[var(--text-muted)] mt-0.5">{c.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* People at Location Stepper */}
              <div className="p-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-bold text-[var(--text-primary)]">
                    {t.report.step3People}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Helps municipal dispatch allocate rescue capacity
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    aria-label="Decrease people count"
                    onClick={() => setPeopleAffected((p) => Math.max(0, p - 1))}
                    className="w-9 h-9 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-active)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="w-8 text-center text-[16px] font-bold text-[var(--text-primary)]">
                    {peopleAffected}
                  </span>
                  <button
                    type="button"
                    aria-label="Increase people count"
                    onClick={() => setPeopleAffected((p) => Math.min(500, p + 1))}
                    className="w-9 h-9 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-active)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Reported Urgency */}
              <div className="p-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="text-[13px] font-bold text-[var(--text-primary)]">
                    {t.report.step2Urgency}
                  </div>
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--accent)]">{t.report.selectOne}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {([
                    { key: "Critical", color: "#C93B32", hint: "Life-threatening" },
                    { key: "High", color: "#D97706", hint: "Serious, urgent" },
                    { key: "Medium", color: "#F5C928", hint: "Needs attention" },
                    { key: "Low", color: "#15965B", hint: "Minor / advisory" },
                  ] as const).map((u) => {
                    const active = reportedUrgency === u.key;
                    return (
                      <button
                        key={u.key}
                        type="button"
                        onClick={() => setReportedUrgency(u.key)}
                        className={`px-2 py-2 rounded-[8px] border text-left transition-colors ${
                          active
                            ? "border-transparent"
                            : "bg-[var(--bg-panel)] border-[var(--border-hairline)] hover:border-[var(--border-active)]"
                        }`}
                        style={active ? { backgroundColor: `${u.color}22`, borderColor: u.color } : undefined}
                      >
                        <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--text-primary)]">
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: u.color }} />
                          {t.report.urgencies[u.key] || u.key}
                        </span>
                        <span className="block text-[10.5px] text-[var(--text-muted)] mt-0.5">{u.hint}</span>
                      </button>
                    );
                  })}
                </div>
                {reportedUrgency === "Critical" && (
                  <div className="flex items-start gap-2 p-2.5 rounded-[8px] bg-[#D9635C]/10 border border-[#D9635C]/40">
                    <AlertTriangle className="w-4 h-4 text-[#9E2F2A] dark:text-[#E58A84] shrink-0 mt-0.5" />
                    <p className="text-[11.5px] text-[var(--text-secondary)] leading-snug">
                      <b className="text-[#9E2F2A] dark:text-[#E58A84]">Considering everyone&apos;s safety, choose Critical only for genuine
                      life-threatening emergencies</b> (people trapped, rapidly rising water, or a medical crisis).
                      Reserving it for real emergencies helps responders reach those truly in danger first.
                    </p>
                  </div>
                )}
                <p className="text-[10.5px] text-[var(--text-muted)]">
                  Your reported urgency is shared with municipal authorities to guide review. Final priority is set by
                  their assessment (AI-assisted triage + human operator).
                </p>
              </div>

              {/* Voice Message Recorder (Optional) */}
              <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-bold uppercase text-[var(--text-secondary)]">
                      {t.report.step4Voice}
                    </div>
                    <p className="text-[11.5px] text-[var(--text-muted)] mt-0.5">
                      {t.report.voicePrivacyNote}
                    </p>
                  </div>
                  <span className="text-[10.5px] font-semibold text-[var(--text-muted)]">
                    {t.report.voiceMaxNote}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!isRecording && !voiceBlob && (
                    <button
                      type="button"
                      disabled={requestingMic}
                      onClick={() => void handleStartRecording()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[8px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12px] font-bold cursor-pointer disabled:opacity-60"
                    >
                      <Mic className="w-4 h-4" />
                      {requestingMic ? "..." : t.report.voiceStart}
                    </button>
                  )}

                  {isRecording && (
                    <button
                      type="button"
                      onClick={handleStopRecording}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[8px] bg-[#C0504A] hover:bg-[#B91C1C] text-white text-[12px] font-bold cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      {t.report.voiceStop} ({recordingSeconds}s / 60s)
                    </button>
                  )}

                  {voiceBlob && (
                    <button
                      type="button"
                      onClick={handleDiscardVoice}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-active)] bg-[var(--bg-panel)] hover:bg-[var(--bg-card-hover)] text-[11.5px] font-bold text-[var(--critical)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {t.report.voiceDiscard}
                    </button>
                  )}
                </div>

                {voiceError && (
                  <div className="p-2.5 rounded-[6px] bg-[#FEF2F2] dark:bg-[#D9635C]/15 border border-[#DCA8A3] dark:border-[#D9635C]/45 text-[12px] text-[#991B1B] dark:text-[#E5A099]">
                    {voiceError}
                  </div>
                )}

                {voicePreviewUrl && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11.5px] font-semibold text-[#0E683E] dark:text-[#5FD397]">
                      {t.report.voiceReady} ({voiceDurationSec}s)
                    </div>
                    <audio controls src={voicePreviewUrl} className="w-full h-9" />
                  </div>
                )}
              </div>

              {/* Adaptive Safety & Triage Follow-Up Questions + Visible 108/101/100 */}
              <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase text-[var(--text-secondary)]">
                    {lang === "hi"
                      ? "त्वरित सुरक्षा प्रश्न (वैकल्पिक)"
                      : lang === "te"
                      ? "త్వరిత భద్రతా ప్రశ్నలు (ఐచ్ఛికం)"
                      : "Quick Safety & Triage Questions (Optional)"}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                    <a
                      href="tel:108"
                      className="px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-active)] text-[var(--accent)] hover:border-[var(--accent)]"
                    >
                      108 Ambulance
                    </a>
                    <a
                      href="tel:101"
                      className="px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-active)] text-[var(--accent)] hover:border-[var(--accent)]"
                    >
                      101 Fire
                    </a>
                    <a
                      href="tel:100"
                      className="px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-active)] text-[var(--accent)] hover:border-[var(--accent)]"
                    >
                      100 Police
                    </a>
                  </div>
                </div>
                <div className="space-y-2">
                  {followupQuestions.map((q, idx) => {
                    const ans = followupAnswers[idx];
                    return (
                      <div
                        key={idx}
                        className="p-2.5 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <span className="text-[12px] text-[var(--text-primary)] leading-snug">{q}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {(["Yes", "No"] as const).map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() =>
                                setFollowupAnswers((prev) => ({
                                  ...prev,
                                  [idx]: prev[idx] === opt ? (undefined as unknown as "Yes" | "No") : opt,
                                }))
                              }
                              className={`px-2.5 py-1 rounded-[6px] text-[11px] font-bold border cursor-pointer ${
                                ans === opt
                                  ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                                  : "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-hairline)]"
                              }`}
                            >
                              {opt === "Yes"
                                ? lang === "hi"
                                  ? "हाँ"
                                  : lang === "te"
                                  ? "అవును"
                                  : "Yes"
                                : lang === "hi"
                                ? "नहीं"
                                : lang === "te"
                                ? "కాదు"
                                : "No"}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Situation Details */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="citizen-desc"
                    className="block text-[11px] font-bold uppercase text-[var(--text-secondary)]"
                  >
                    {t.report.step5Description}
                  </label>
                  <span className="text-[10.5px] text-[var(--text-muted)]">
                    {t.report.descriptionOptionalHint}
                  </span>
                </div>
                <textarea
                  id="citizen-desc"
                  required={!voiceBlob}
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t.report.descriptionPlaceholder}
                  className="w-full px-3 py-2.5 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-active)] text-[13.5px] text-[var(--text-primary)]"
                />
              </div>

              {/* Optional Photo Evidence */}
              <div>
                <span className="block text-[11px] font-bold uppercase text-[var(--text-secondary)] mb-1">
                  {t.report.step6Photo}
                </span>
                <label className="flex items-center gap-2 px-3 py-2.5 rounded-[8px] bg-[var(--bg-elevated)] border border-dashed border-[var(--border-active)] cursor-pointer text-[12.5px] text-[var(--text-secondary)] hover:border-[var(--accent)]">
                  <Camera className="w-4 h-4 text-[var(--accent)]" />
                  <span>{photoDataUrl ? "Photo attached (click to replace)" : t.report.photoChoose}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoChange}
                    className="hidden"
                  />
                </label>
                {photoDataUrl && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={photoDataUrl}
                    alt="Uploaded flood report preview"
                    className="mt-2 max-h-40 rounded-[8px] border border-[var(--border-hairline)] object-cover"
                  />
                )}
              </div>

              <button
                type="submit"
                disabled={submitting || isRecording}
                className="w-full py-3 rounded-[10px] bg-[#C93B32] hover:bg-[#AA2E26] text-white text-[13.5px] font-bold uppercase tracking-wider transition-colors disabled:opacity-50 cursor-pointer"
              >
                {submitting ? t.report.submittingBtn : t.report.submitBtn}
              </button>
            </form>
          </div>
        )}

        {/* TAB 3: MY SUBMITTED INCIDENTS */}
        {tab === "my-incidents" && (
          <div
            style={{ boxShadow: "var(--card-shadow)" }}
            className="rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-bold text-[var(--text-primary)]">
                My Submitted Incidents
              </h2>
              {user && (
                <button
                  type="button"
                  onClick={() => void loadMyIncidents()}
                  className="text-[12px] text-[var(--accent)] font-semibold cursor-pointer"
                >
                  Auto-Syncing (4s) · Refresh
                </button>
              )}
            </div>

            {!user ? (
              <div className="p-5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-center space-y-3">
                <p className="text-[13px] text-[var(--text-secondary)]">
                  Sign in as a Citizen to view your linked incident history, or use the Tracking tab
                  with your Guest Tracking Code.
                </p>
                <div className="flex justify-center gap-2">
                  <Link
                    href="/login"
                    className="px-4 py-2 rounded-[6px] bg-[var(--accent)] text-[var(--accent-fg)] text-[12px] font-bold"
                  >
                    Sign In
                  </Link>
                  <button
                    type="button"
                    onClick={() => setTab("track")}
                    className="px-4 py-2 rounded-[6px] bg-[var(--bg-panel)] border border-[var(--border-active)] text-[12px] font-semibold text-[var(--text-primary)]"
                  >
                    Track Guest Report
                  </button>
                </div>
              </div>
            ) : loadingList && myIncidents.length === 0 ? (
              <p className="text-[12.5px] text-[var(--text-secondary)]">Loading your incidents...</p>
            ) : myIncidents.length === 0 ? (
              <p className="text-[12.5px] text-[var(--text-secondary)]">
                No incidents submitted from this account yet.
              </p>
            ) : (
              <div className="space-y-3">
                {myIncidents.map((inc) => {
                  const tl = selectedTimeline[inc.incident_id];
                  return (
                    <div
                      key={inc.incident_id}
                      className="p-4 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-[12.5px] font-bold text-[var(--text-primary)]">
                              {inc.incident_id}
                            </span>
                            {inc.tracking_code && (
                              <span className="font-mono text-[11.5px] text-[var(--accent)] font-semibold">
                                {inc.tracking_code}
                              </span>
                            )}
                          </div>
                          <div className="text-[12px] text-[var(--text-secondary)] flex items-center gap-1 mt-0.5">
                            <MapPin className="w-3.5 h-3.5 text-[var(--accent)]" />
                            <span>
                              {inc.zone_id} {inc.location_text ? `· ${inc.location_text}` : ""}
                            </span>
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-[4px] text-[11px] font-bold border ${
                            STATUS_BADGE[inc.status] ||
                            "bg-[var(--bg-panel)] text-[var(--text-primary)] border-[var(--border-hairline)]"
                          }`}
                        >
                          {inc.status}
                        </span>
                      </div>

                      <p className="text-[13px] text-[var(--text-primary)]">
                        {inc.description || (
                          <span className="italic text-[var(--text-muted)]">{t.myReports.noTypedDesc}</span>
                        )}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[var(--text-secondary)] font-semibold">
                          {formatReportLanguageLabel(inc.report_language)}
                        </span>
                        {inc.voice_audio_path && (
                          <span className="px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--accent)]/40 text-[var(--accent)] font-semibold">
                            {t.myReports.voiceAttached}
                          </span>
                        )}
                      </div>

                      <div className={`p-2.5 rounded-[8px] border space-y-2 ${HELP_TONE[helpStatus(inc.status).tone]}`}>
                        <div className="text-[12.5px] font-semibold">{helpStatus(inc.status).label}</div>
                        <StatusStepper status={inc.status} />
                        {inc.assigned_team && (
                          <div className="text-[11px] pt-0.5 border-t border-current/15">
                            Dispatched unit: <b>{inc.assigned_team.team_name}</b> ({inc.assigned_team.specialty})
                            {inc.assigned_team.distance_km != null && (
                              <> · ~{inc.assigned_team.distance_km.toFixed(1)} km from its base</>
                            )}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => void toggleTimeline(inc.incident_id)}
                        className="text-[12px] text-[var(--accent)] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>{tl ? "Hide Status Timeline" : "View Status Timeline"}</span>
                      </button>

                      {tl && (
                        <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
                          {tl.map((u) => (
                            <div key={u.update_id} className="text-[12px] flex justify-between gap-2">
                              <div>
                                <span className="font-bold text-[var(--text-primary)]">
                                  {u.new_status}
                                </span>
                                <span className="text-[var(--text-secondary)]"> — {u.note}</span>
                              </div>
                              <span className="text-[var(--text-muted)] shrink-0 font-mono text-[11px]">
                                {u.updated_at.slice(0, 16).replace("T", " ")}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: PUBLIC / GUEST TRACKING */}
        {tab === "track" && (
          <div
            style={{ boxShadow: "var(--card-shadow)" }}
            className="rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] p-4 space-y-4"
          >
            <div>
              <h2 className="text-[16px] font-bold text-[var(--text-primary)]">
                {t.track.heading}
              </h2>
              <p className="text-[12.5px] text-[var(--text-secondary)] mt-0.5">
                {t.track.subheading}
              </p>
            </div>

            <form onSubmit={handleTrackLookup} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                required
                value={trackId}
                onChange={(e) => setTrackId(e.target.value)}
                placeholder={`${t.track.incidentIdLabel} (FIQ-...)`}
                className="px-3 py-2.5 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-active)] text-[13px] text-[var(--text-primary)]"
              />
              <input
                type="text"
                required
                value={trackCode}
                onChange={(e) => setTrackCode(e.target.value)}
                placeholder={`${t.track.trackingCodeLabel} (TRK-...)`}
                className="px-3 py-2.5 rounded-[8px] bg-[var(--bg-input)] border border-[var(--border-active)] text-[13px] text-[var(--text-primary)]"
              />
              <button
                type="submit"
                disabled={trackingLoading}
                className="py-2.5 px-4 rounded-[8px] bg-[var(--accent)] text-[var(--accent-fg)] text-[13px] font-bold cursor-pointer"
              >
                {trackingLoading ? t.track.searching : t.track.trackBtn}
              </button>
            </form>

            {trackError && (
              <div className="p-3 rounded-[8px] bg-[#FEF2F2] dark:bg-[#D9635C]/15 border border-[#DCA8A3] dark:border-[#D9635C]/45 text-[12px] text-[#991B1B] dark:text-[#E5A099]">
                {trackError}
              </div>
            )}

            {trackResult && (
              <div className="p-4 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-[13.5px] font-bold text-[var(--text-primary)]">
                      {trackResult.incident.incident_id}
                    </div>
                    <div className="text-[12px] text-[var(--text-secondary)]">
                      {trackResult.incident.zone_id} · {trackResult.incident.location_text}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-[4px] text-[11px] font-bold border ${
                      STATUS_BADGE[trackResult.incident.status] ||
                      "bg-[var(--bg-panel)] text-[var(--text-primary)] border-[var(--border-hairline)]"
                    }`}
                  >
                    {trackResult.incident.status}
                  </span>
                </div>

                <div className={`p-2.5 rounded-[8px] border space-y-2 ${HELP_TONE[helpStatus(trackResult.incident.status).tone]}`}>
                  <div className="text-[12.5px] font-semibold">{helpStatus(trackResult.incident.status).label}</div>
                  <StatusStepper status={trackResult.incident.status} />
                  {trackResult.incident.assigned_team && (
                    <div className="text-[11px] pt-0.5 border-t border-current/15">
                      Dispatched unit: <b>{trackResult.incident.assigned_team.team_name}</b> ({trackResult.incident.assigned_team.specialty})
                      {trackResult.incident.assigned_team.distance_km != null && (
                        <> · ~{trackResult.incident.assigned_team.distance_km.toFixed(1)} km from its base</>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                  {trackResult.timeline.map((u) => (
                    <div key={u.update_id} className="text-[12px] flex justify-between gap-2">
                      <div>
                        <span className="font-bold text-[var(--accent)]">{u.new_status}</span>
                        <span className="text-[var(--text-secondary)]"> — {u.note}</span>
                      </div>
                      <span className="text-[var(--text-muted)] font-mono text-[11px] shrink-0">
                        {u.updated_at.slice(0, 16).replace("T", " ")}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 5: SAFETY & PREPAREDNESS */}
        {tab === "safety" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div
              style={{ boxShadow: "var(--card-shadow)" }}
              className="rounded-[12px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] p-5 space-y-3"
            >
              <h2 className="text-[16px] font-bold text-[var(--text-primary)]">
                Citizen Flood Safety &amp; Preparedness
              </h2>
              <ul className="space-y-2.5 text-[13px] text-[var(--text-secondary)] list-disc pl-5">
                <li>
                  Move elderly residents, children, and medical supplies to upper floors before water
                  rises.
                </li>
                <li>
                  Avoid walking or driving through moving floodwater or near downed power lines.
                </li>
                <li>
                  Keep emergency contacts, drinking water, flashlights, and medications in a
                  waterproof kit.
                </li>
                <li>
                  If trapped, submit a Water Rescue report immediately with exact landmark and people
                  count.
                </li>
              </ul>
            </div>
            <div
              style={{ boxShadow: "var(--card-shadow)" }}
              className="rounded-[12px] bg-[#123D2B] text-white border border-[#255A42] p-5 space-y-3"
            >
              <h2 className="text-[16px] font-bold text-[#F5C928]">
                Hyderabad Emergency Helplines
              </h2>
              <p className="text-[12.5px] text-[#D3E4D8]">
                Toll-free emergency services active 24x7 across Greater Hyderabad.
              </p>
              <div className="grid grid-cols-3 gap-2.5 pt-1">
                {[
                  { num: "108", label: "Ambulance" },
                  { num: "101", label: "Fire & Rescue" },
                  { num: "100", label: "Police" },
                ].map((d) => (
                  <a
                    key={d.num}
                    href={`tel:${d.num}`}
                    className="p-3 rounded-[10px] bg-[#1A523B] border border-[#2F6E51] hover:border-[#F5C928] text-center space-y-0.5"
                  >
                    <div className="text-[16px] font-bold text-[#F5C928]">{d.num}</div>
                    <div className="text-[11px] text-[#E8F1E7]">{d.label}</div>
                  </a>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#123D2B] border-t border-[#255A42] grid grid-cols-5 py-1.5 px-1 text-white">
        {NAV_TABS.slice(0, 4).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-[6px] text-[10px] font-semibold cursor-pointer ${
                active ? "text-[#F5C928] font-bold" : "text-[#C5D8CB]"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-[64px]">{item.label}</span>
            </button>
          );
        })}
        <Link
          href="/login"
          className="flex flex-col items-center justify-center gap-0.5 py-1 rounded-[6px] text-[10px] font-semibold text-[#C5D8CB]"
        >
          <Repeat className="w-4 h-4" />
          <span>Portals</span>
        </Link>
      </nav>
    </div>
  );
}
