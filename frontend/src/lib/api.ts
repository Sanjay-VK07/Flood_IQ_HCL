import type {
  Advisory,
  AllocationPlan,
  AuthUser,
  DashboardResponse,
  DatasetStatusResponse,
  HistoricalWeatherResponse,
  ForecastResponse,
  HazardGuidance,
  HazardKey,
  HazardsOverview,
  RelayConfig,
  RelayIngestResponse,
  RelayPacket,
  VoiceIntakeReport,
  Incident,
  IncidentUpdate,
  LoginResponse,
  MissionActionType,
  PreparednessActionItem,
  PreparednessChecklist,
  PriorityBreakdown,
  PublicTrackResponse,
  ResponseTeam,
  RiskResponse,
  SystemStatusResponse,
  TeamIncidentsResponse,
  TeamRecommendation,
  ZoneRaw,
  FloodModelStatus,
  PredictionHistoryRecord,
  ResponseTimeMetricsResponse,
  CredibilityCues,
  OverdueCheckinAlert,
  CheckinState,
} from "./types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL === "same-origin"
    ? ""
    : process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export function getApiBase(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL;
  if (configured === "same-origin") {
    return "";
  }
  if (configured) {
    return configured;
  }
  if (typeof window !== "undefined" && window.location?.hostname) {
    // Behind standard HTTP/HTTPS ports (e.g. Render / reverse proxy) or bundled FastAPI port 8001, use same-origin
    if (
      window.location.port === "" ||
      window.location.port === "80" ||
      window.location.port === "443" ||
      window.location.port === "8001"
    ) {
      return "";
    }
    if (window.location.port === "3001") {
      return `${window.location.protocol}//${window.location.hostname}:8001`;
    }
    return `${window.location.protocol}//${window.location.hostname}:8000`;
  }
  return API_BASE;
}

const TOKEN_STORAGE_KEY = "floodiq_auth_token";

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export class ApiHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiHttpError";
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(`${getApiBase()}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...authHeaders,
      ...(init?.headers || {}),
    },
    cache: "no-store",
  });

  if (!res.ok) {
    let message = `API error ${res.status}`;
    try {
      const errBody = await res.json();
      if (errBody?.detail) {
        message = typeof errBody.detail === "string" ? errBody.detail : JSON.stringify(errBody.detail);
      }
    } catch {
      // ignore non-JSON error
    }
    throw new ApiHttpError(res.status, message);
  }

  return res.json() as Promise<T>;
}

export const api = {
  login: (email: string, password: string) =>
    request<LoginResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  logout: () =>
    request<{ status: string }>("/api/auth/logout", {
      method: "POST",
    }),

  getMe: () => request<{ user: AuthUser }>("/api/auth/me"),

  getFollowupQuestions: (category: string, language: string) =>
    request<{
      language: string;
      category: string;
      questions: string[];
      emergency_numbers: Record<string, string>;
    }>(`/api/triage/follow-up?category=${encodeURIComponent(category)}&language=${encodeURIComponent(language)}`),

  getDashboard: (rainfallMm: number, useSimulation: boolean) =>
    request<DashboardResponse>(
      `/api/dashboard?rainfall_mm=${encodeURIComponent(rainfallMm)}&use_simulation=${useSimulation}`
    ),

  getZones: () => request<ZoneRaw[]>("/api/zones"),

  simulateRisk: (rainfallMm: number, useSimulation: boolean) =>
    request<RiskResponse>("/api/risk/simulate", {
      method: "POST",
      body: JSON.stringify({ rainfall_mm: rainfallMm, use_simulation: useSimulation }),
    }),

  listIncidents: (status?: string, zoneId?: string, requestType?: string) => {
    const params = new URLSearchParams();
    if (status && status !== "All") params.set("status", status);
    if (zoneId && zoneId !== "All") params.set("zone_id", zoneId);
    if (requestType && requestType !== "All") params.set("request_type", requestType);
    const qs = params.toString();
    return request<Incident[]>(`/api/incidents${qs ? `?${qs}` : ""}`);
  },

  listCitizenIncidents: () => request<Incident[]>("/api/citizen/incidents"),

  exportIncidentsCsv: async (): Promise<Blob> => {
    const token = getStoredToken();
    const res = await fetch(`${getApiBase()}/api/incidents/export`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Export failed (${res.status})`);
    return res.blob();
  },

  listTeamIncidents: () => request<TeamIncidentsResponse>("/api/team/incidents"),

  trackPublicIncident: (incidentId: string, trackingCode: string) =>
    request<PublicTrackResponse>(
      `/api/public/track/${encodeURIComponent(incidentId)}?tracking_code=${encodeURIComponent(trackingCode)}`
    ),

  createIncident: (payload: {
    zone_id: string;
    description: string;
    location_text: string;
    reported_category: string;
    request_type?: "emergency" | "civic";
    reported_urgency?: string | null;
    people_affected: number;
    photo_data_url?: string | null;
    client_report_id?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    report_language?: string;
  }) =>
    request<{ incident: Incident; priority_breakdown: PriorityBreakdown; timeline: IncidentUpdate[] }>(
      "/api/incidents",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  createVoiceIncident: async (
    formData: FormData
  ): Promise<{ incident: Incident; priority_breakdown: PriorityBreakdown; timeline: IncidentUpdate[] }> => {
    const token = getStoredToken();
    const res = await fetch(`${getApiBase()}/api/incidents/voice`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: formData,
    });
    if (!res.ok) {
      let detail = `Voice upload failed (${res.status})`;
      try {
        const j = await res.json();
        if (j?.detail) detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
      } catch {
        // ignore JSON parse error
      }
      throw new Error(detail);
    }
    return res.json();
  },

  fetchIncidentVoiceBlob: async (incidentId: string): Promise<Blob> => {
    const token = getStoredToken();
    const res = await fetch(`${getApiBase()}/api/incidents/${encodeURIComponent(incidentId)}/voice`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Unable to load voice recording (${res.status})`);
    }
    return res.blob();
  },

  getIncident: (id: string) =>
    request<{
      incident: Incident;
      priority_breakdown: PriorityBreakdown;
      timeline: IncidentUpdate[];
      credibility_cues?: CredibilityCues;
    }>(
      `/api/incidents/${encodeURIComponent(id)}`
    ),

  getTeams: () => request<ResponseTeam[]>("/api/teams"),

  getAllocation: () => request<AllocationPlan>("/api/allocation"),

  getForecast: () => request<ForecastResponse>("/api/forecast"),

  getPreparednessChecklists: (zoneId?: string) =>
    request<PreparednessChecklist[]>(
      `/api/preparedness/checklists${zoneId ? `?zone_id=${encodeURIComponent(zoneId)}` : ""}`
    ),

  togglePreparednessAction: (actionId: string, completed: boolean) =>
    request<PreparednessActionItem>(`/api/preparedness/actions/${encodeURIComponent(actionId)}`, {
      method: "PATCH",
      body: JSON.stringify({ completed }),
    }),

  listAdvisories: (zoneId?: string) =>
    request<Advisory[]>(`/api/advisories${zoneId ? `?zone_id=${encodeURIComponent(zoneId)}` : ""}`),

  createAdvisory: (payload: { title: string; message: string; zone_id: string; severity: string }) =>
    request<{ advisory_id: string; status: string }>("/api/advisories", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  deactivateAdvisory: (advisoryId: string) =>
    request<{ status: string }>(`/api/advisories/${advisoryId}/deactivate`, { method: "POST" }),

  getRecommendations: (id: string) =>
    request<TeamRecommendation>(`/api/incidents/${encodeURIComponent(id)}/recommendations`),

  approveDispatch: (id: string, teamId: string, note?: string) =>
    request<{ incident: Incident; timeline: IncidentUpdate[] }>(
      `/api/incidents/${encodeURIComponent(id)}/approve-dispatch`,
      {
        method: "POST",
        body: JSON.stringify({ team_id: teamId, note }),
      }
    ),

  updateStatus: (id: string, status: string, note?: string, clientUpdateId?: string) =>
    request<{ incident: Incident; timeline: IncidentUpdate[] }>(
      `/api/incidents/${encodeURIComponent(id)}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status, note, client_update_id: clientUpdateId }),
      }
    ),

  missionAction: (
    id: string,
    payload: {
      action: MissionActionType;
      note?: string;
      confirm_resolution?: boolean;
      client_update_id?: string;
    }
  ) =>
    request<{ incident: Incident; timeline: IncidentUpdate[] }>(
      `/api/incidents/${encodeURIComponent(id)}/mission`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  getTimeline: (id: string) =>
    request<IncidentUpdate[]>(`/api/incidents/${encodeURIComponent(id)}/timeline`),

  resetDemo: () =>
    request<{ status: string; incident_count: number; team_count: number }>("/api/demo/reset", {
      method: "POST",
    }),

  getSystemStatus: () => request<SystemStatusResponse>("/api/system/status"),

  getDatasetStatus: () => request<DatasetStatusResponse>("/api/dataset/status"),

  refreshDataset: () =>
    request<DatasetStatusResponse>("/api/dataset/refresh", {
      method: "POST",
    }),

  getHistoricalWeather: (zoneId: string, days = 30) =>
    request<HistoricalWeatherResponse>(
      `/api/weather/historical/${encodeURIComponent(zoneId)}?days=${days}`
    ),

  getHazards: (rainfallMm: number, useSimulation: boolean, demo: boolean) =>
    request<HazardsOverview>(
      `/api/hazards?rainfall_mm=${encodeURIComponent(rainfallMm)}&use_simulation=${useSimulation}&demo=${demo}`
    ),

  getHazardGuidance: (hazard: HazardKey, language: string) =>
    request<HazardGuidance>(
      `/api/hazards/guidance?hazard=${encodeURIComponent(hazard)}&language=${encodeURIComponent(language)}`
    ),

  getRelayConfig: () => request<RelayConfig>("/api/relay/config"),

  buildRelayPacket: (payload: {
    hazard: string;
    zone_id: string;
    category: string;
    message: string;
    people: number;
    urgency?: string | null;
    language: string;
    latitude?: number | null;
    longitude?: number | null;
    hops: number;
  }) =>
    request<{ packet: string; length: number; format: string }>("/api/relay/build", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  ingestRelayPacket: (packet: string, transport: string) =>
    request<RelayIngestResponse>("/api/relay/ingest", {
      method: "POST",
      body: JSON.stringify({ packet, transport }),
    }),

  listRelayPackets: (limit = 30) =>
    request<{ count: number; packets: RelayPacket[] }>(`/api/relay/packets?limit=${limit}`),

  getVoiceIntake: (limit = 25) =>
    request<{ count: number; reports: VoiceIntakeReport[] }>(`/api/voice/intake?limit=${limit}`),

  getPredictionModels: () => request<FloodModelStatus>("/api/prediction/models"),

  getZonePredictions: (horizon = "nowcast", modelName = "selected") =>
    request<Record<string, unknown>>(
      `/api/prediction/zones?horizon=${encodeURIComponent(horizon)}&model_name=${encodeURIComponent(modelName)}`
    ),

  simulatePrediction: (payload: {
    zone_id?: string;
    rainfall_24h: number;
    rainfall_6h?: number;
    rainfall_3h?: number;
    rainfall_1h?: number;
    rainfall_72h?: number;
    soil_moisture?: number;
    elevation_m?: number;
    model_name?: string;
    forecast_horizon?: string;
  }) =>
    request<Record<string, unknown>>("/api/prediction/simulate", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getPredictionHistory: (zoneId?: string, limit = 20) =>
    request<PredictionHistoryRecord[]>(
      `/api/prediction/history?${zoneId ? `zone_id=${encodeURIComponent(zoneId)}&` : ""}limit=${limit}`
    ),

  getResponseTimeMetrics: () =>
    request<ResponseTimeMetricsResponse>("/api/metrics/response-times"),

  submitTeamCheckin: (
    incidentId: string,
    status: "OK" | "Delayed" | "Need Assistance",
    note?: string
  ) =>
    request<{
      checkin_id: string;
      incident_id: string;
      status: string;
      checked_in_at: string;
      is_late: boolean;
      state: CheckinState;
      timeline: IncidentUpdate[];
    }>(`/api/team/incidents/${encodeURIComponent(incidentId)}/checkin`, {
      method: "POST",
      body: JSON.stringify({ status, note: note || null }),
    }),

  listCheckinAlerts: () =>
    request<{ interval_minutes: number; tracking_mode: string; alerts: OverdueCheckinAlert[] }>(
      "/api/checkins/alerts"
    ),

  acknowledgeCheckinAlert: (incidentId: string, note?: string) =>
    request<{ incident_id: string; acknowledged_by: string; acknowledged_at: string; timeline: IncidentUpdate[] }>(
      `/api/incidents/${encodeURIComponent(incidentId)}/checkin-alert/acknowledge`,
      {
        method: "POST",
        body: JSON.stringify({ note: note || null }),
      }
    ),
};
