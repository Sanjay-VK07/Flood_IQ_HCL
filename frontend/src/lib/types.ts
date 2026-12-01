export type RiskBand = "Low" | "Moderate" | "High" | "Critical";

export type UserRole = "citizen" | "authority" | "response_team";

export interface AuthUser {
  user_id: string;
  email: string;
  full_name: string;
  role: UserRole;
  team_id: string | null;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  user: AuthUser;
}

export interface ScoreComponent {
  raw: number;
  weight: number;
  contribution: number;
}

export interface PrepAction {
  action: string;
  reason: string;
}

export interface FloodLikelihood {
  available: boolean;
  likelihood_index: number | null;
  flood_probability?: number | null;
  risk_category?: string | null;
  band: string | null;
  model_name?: string | null;
  model_key?: string | null;
  forecast_horizon?: string | null;
  contributing_factors?: string[];
  top_drivers?: string[];
  shap_values?: Record<string, number>;
  source: string;
  note: string;
}

export interface EvaluatedZone {
  zone_id: string;
  zone_name: string;
  latitude: number;
  longitude: number;
  drainage_score: number;
  low_lying_score: number;
  rainfall_mm: number;
  rainfall_source: string;
  forecast_precipitation_6h_mm?: number | null;
  forecast_window_start?: string | null;
  forecast_window_end?: string | null;
  forecast_source?: string | null;
  elevation_m?: number | null;
  flood_likelihood?: FloodLikelihood | null;
  risk_score: number;
  risk_level: RiskBand;
  reasons: string[];
  score_breakdown: {
    rainfall: ScoreComponent;
    drainage: ScoreComponent;
    low_lying: ScoreComponent;
  };
  prep_checklist: PrepAction[];
}

export interface ZoneRaw {
  zone_id: string;
  zone_name: string;
  latitude: number;
  longitude: number;
  drainage_score: number;
  low_lying_score: number;
  description: string;
}

export interface ForecastProjection {
  horizon: string;
  rainfall_mm: number;
  risk_score: number;
  risk_level: RiskBand;
  reasons?: string[];
  flood_likelihood: FloodLikelihood;
}

export interface ForecastZone {
  zone_id: string;
  zone_name: string;
  fetched_at?: string | null;
  coverage_start?: string | null;
  coverage_end?: string | null;
  coverage_hours?: number | null;
  peak_risk_level?: RiskBand;
  peak_horizon?: string | null;
  prep_actions?: PrepAction[];
  projections: ForecastProjection[];
}

export interface ForecastResponse {
  available: boolean;
  reason?: string;
  source?: string;
  fetched_at?: string | null;
  last_successful_update_at?: string | null;
  data_note?: string;
  zones: ForecastZone[];
}

export interface PreparednessActionItem {
  action_id: string;
  checklist_id: string;
  zone_id: string;
  action_text: string;
  reason: string;
  completed: boolean;
  completed_by: string | null;
  completed_at: string | null;
}

export interface PreparednessChecklist {
  checklist_id: string;
  zone_id: string;
  zone_name: string;
  triggered_from: string;
  triggered_to: RiskBand;
  trigger_source: string;
  rainfall_mm: number;
  created_at: string;
  actions: PreparednessActionItem[];
  completed_count: number;
  total_count: number;
  progress_label: string;
}

export interface Advisory {
  advisory_id: string;
  zone_id: string;
  severity: "Emergency" | "Warning" | "Advisory";
  title: string;
  message: string;
  active: number;
  created_by: string | null;
  created_at: string;
}

export interface AllocationEntry {
  incident_id: string;
  priority_score: number;
  priority_band: RiskBand;
  zone_id: string;
  ai_category: string;
  recommended_team: ResponseTeam;
  match_score: number;
  distance_km: number;
  reason: string;
}

export interface AllocationPlan {
  plan: AllocationEntry[];
  unassigned: { incident_id: string; priority_score: number; zone_id: string; ai_category: string; reason: string }[];
  available_team_count: number;
  open_incident_count: number;
  assigned_count: number;
}

export interface AssignedTeamView {
  team_id: string;
  team_name: string;
  specialty: string;
  base_zone: string;
  distance_km: number | null;
}

export interface Incident {
  incident_id: string;
  zone_id: string;
  zone_name?: string;
  zone_latitude?: number | null;
  zone_longitude?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  description: string;
  location_text: string;
  reported_category: string;
  request_type?: "emergency" | "civic";
  reported_urgency?: string | null;
  people_affected: number;
  ai_category: string | null;
  ai_urgency: string | null;
  vulnerable_flag: number | boolean;
  vulnerable_group: string;
  stranded: number | boolean;
  unable_to_evacuate: number | boolean;
  immediate_hazard: number | boolean;
  ai_rationale: string;
  triage_mode: string | null;
  priority_score: number;
  operator_priority: number | null;
  status: string;
  assigned_team_id: string | null;
  created_by_user_id?: string | null;
  reporter_type?: string | null;
  tracking_code?: string | null;
  photo_data_url?: string | null;
  report_language?: "en" | "hi" | "te" | string;
  voice_audio_path?: string | null;
  voice_audio_mime?: string | null;
  voice_duration_sec?: number | null;
  voice_size_bytes?: number | null;
  voice_transcript?: string | null;
  voice_transcript_status?: string | null;
  voice_transcript_confidence?: number | null;
  assigned_team?: AssignedTeamView | null;
  created_at: string;
  updated_at: string;
  acknowledged_at?: string | null;
  en_route_at?: string | null;
  on_scene_at?: string | null;
  resolved_at?: string | null;
  resolution_note?: string | null;
}

export type MissionActionType =
  | "acknowledge"
  | "en_route"
  | "on_scene"
  | "progress_note"
  | "resolve";

export interface PublicTrackResponse {
  incident: {
    incident_id: string;
    tracking_code: string;
    zone_id: string;
    location_text: string;
    reported_category: string;
    ai_category: string | null;
    ai_urgency: string | null;
    status: string;
    assigned_team_id: string | null;
    assigned_team?: AssignedTeamView | null;
    reporter_type: string | null;
    created_at: string;
    updated_at: string;
  };
  timeline: IncidentUpdate[];
}

export interface TeamCheckinRecord {
  checkin_id: string;
  incident_id: string;
  team_id: string;
  status: "OK" | "Delayed" | "Need Assistance";
  note: string;
  checked_in_at: string;
  is_late: number;
}

export interface CheckinState {
  active_dispatch: boolean;
  interval_minutes: number;
  last_checkin: TeamCheckinRecord | null;
  window_started_at: string | null;
  due_at: string | null;
  is_overdue: boolean;
  minutes_overdue: number;
  alert_active: boolean;
  alert_acknowledged: boolean;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  tracking_mode: string;
}

export interface OverdueCheckinAlert {
  incident_id: string;
  team_id: string;
  team_name: string;
  zone_id: string;
  zone_name: string;
  incident_status: string;
  interval_minutes: number;
  due_at: string;
  minutes_overdue: number;
  last_checkin: TeamCheckinRecord | null;
  message: string;
}

export interface TeamIncidentsResponse {
  team: ResponseTeam | null;
  incidents: (Incident & { checkin_state?: CheckinState })[];
  checkin_interval_minutes?: number;
}

export interface PriorityFactor {
  score: number;
  weight: number;
  contribution: number;
}

export interface PriorityBreakdown {
  priority_score: number;
  priority_band: RiskBand;
  factors: {
    severity: PriorityFactor;
    stranded: PriorityFactor;
    vulnerability: PriorityFactor;
    people_affected: PriorityFactor;
    hazard: PriorityFactor;
  };
  priority_rationale: string;
}

export interface IncidentUpdate {
  update_id: string;
  incident_id: string;
  old_status: string | null;
  new_status: string | null;
  assigned_team_id?: string | null;
  note: string;
  update_type?: string;
  client_update_id?: string | null;
  updated_at: string;
}

export interface ResponseTeam {
  team_id: string;
  team_name: string;
  specialty: string;
  base_zone: string;
  latitude: number;
  longitude: number;
  status: "Available" | "Assigned" | "Unavailable";
  current_incident_id: string | null;
}

export interface TeamCandidate {
  team: ResponseTeam;
  match_score: number;
  specialty_score: number;
  distance_score: number;
  distance_km: number;
  distance_desc: string;
  reason: string;
}

export interface TeamRecommendation {
  recommended_team: ResponseTeam | null;
  match_score?: number;
  match_reason: string;
  distance_km?: number;
  distance_desc?: string;
  alternatives: TeamCandidate[];
  available_team_count: number;
  eligible_team_count?: number;
}

export interface WeatherContext {
  mode: string;
  source_label: string;
  use_simulation: boolean;
  rainfall_mm: number | null;
  forecast_available?: boolean;
  forecast_error?: string | null;
  fetched_at?: string | null;
  last_successful_update_at?: string | null;
  coverage_start?: string | null;
  coverage_end?: string | null;
  coverage_hours?: number | null;
}

export interface HighRiskNoReportAlert {
  zone_id: string;
  zone_name: string;
  risk_level: RiskBand | string;
  risk_score: number;
  rainfall_mm?: number;
  reasons?: string[];
  suggested_action: string;
}

export interface ReportedHotspot {
  hotspot_id: string;
  zone_id: string;
  zone_name: string;
  approx_latitude: number;
  approx_longitude: number;
  report_count: number;
  latest_reported_at: string | null;
  label: string;
  privacy_note: string;
}

export interface DashboardResponse {
  weather: WeatherContext;
  risk_summary: Record<RiskBand, number>;
  zones: EvaluatedZone[];
  high_risk_no_reports?: HighRiskNoReportAlert[];
  incidents: Incident[];
  hotspots?: ReportedHotspot[];
  teams: ResponseTeam[];
  recent_activity: IncidentUpdate[];
}

export interface RiskResponse {
  mode: string;
  source_label: string;
  use_simulation: boolean;
  rainfall_mm: number;
  model_mode?: string;
  ml_signal?: string;
  dataset_available?: boolean;
  forecast_available?: boolean;
  forecast_cached?: boolean;
  cache_reason?: string | null;
  forecast_error?: string | null;
  fetched_at?: string | null;
  last_successful_update_at?: string | null;
  coverage_start?: string | null;
  coverage_end?: string | null;
  coverage_hours?: number | null;
  zones: EvaluatedZone[];
  summary: Record<RiskBand, number>;
}

export interface ModelConfusionMatrix {
  true_positive: number;
  false_positive: number;
  true_negative: number;
  false_negative: number;
}

export interface ModelEvalMetrics {
  accuracy?: number;
  precision_at_05?: number;
  recall_at_05?: number;
  f1_at_05?: number;
  roc_auc?: number;
  pr_auc?: number;
  pr_auc_average_precision?: number;
  brier_score?: number;
  false_alarm_rate?: number;
  recall_at_precision_80?: number;
  confusion_matrix?: ModelConfusionMatrix;
  evaluation?: string;
  [key: string]: unknown;
}

export interface ShapFeatureImportance {
  feature: string;
  mean_abs_shap: number;
  rank: number;
  domain_description: string;
}

export interface MissingFeaturePlan {
  feature: string;
  status: string;
  integration_plan: string;
  current_handling: string;
}

export interface FloodModelStatus {
  available: boolean;
  error?: string | null;
  model_type?: string | null;
  selected_model?: string | null;
  task?: string;
  trained_at?: string;
  feature_columns?: string[];
  training_rows_used?: number;
  class_counts?: { flood: number; no_flood: number; class_imbalance_ratio?: string };
  base_rate_positive?: number;
  metrics?: ModelEvalMetrics;
  test_results_all_models?: Record<string, ModelEvalMetrics>;
  validation_results?: Record<string, ModelEvalMetrics>;
  baselines_test?: Record<string, ModelEvalMetrics>;
  feature_importance?: Array<{ feature: string; [key: string]: unknown }>;
  shap_feature_importance?: ShapFeatureImportance[];
  missing_environmental_features_plan?: MissingFeaturePlan[];
  honesty_notes?: string[];
}

export interface PredictionHistoryRecord {
  id: number;
  zone_id: string;
  timestamp: string;
  model_name: string;
  forecast_horizon: string;
  flood_probability: number;
  risk_category: string;
  rainfall_24h: number;
  soil_moisture?: number;
  elevation_m?: number;
  contributing_factors: string[];
}

export interface DatasetStatusResponse {
  available: boolean;
  generated_at?: string;
  cache_age_seconds?: number;
  record_count?: number;
  date_coverage?: {
    start: string | null;
    end: string | null;
    pilot_zone_archive_window: string;
  };
  geographic_coverage?: {
    zenodo_total_global_records: number;
    zenodo_india_records: number;
    zenodo_within_300km_hyderabad: number;
    zenodo_within_100km_hyderabad: number;
  };
  class_distribution?: Record<string, number>;
}

export interface HistoricalWeatherResponse {
  zone_id: string;
  zone_name: string;
  elevation_m: number | null;
  summary: {
    total_days?: number;
    max_24h_mm?: number | null;
    p95_24h_mm?: number | null;
    mean_24h_mm?: number | null;
  };
  records: {
    date: string;
    rainfall_24h: number | null;
    relative_humidity: number | null;
    temperature: number | null;
    soil_moisture: number | null;
    flood_event: string;
  }[];
}

/* ------------------------------------------------------------------ *
 * Multi-hazard (flood + heatwave + earthquake) and no-tower relay
 * ------------------------------------------------------------------ */

export type HazardKey = "flood" | "heatwave" | "earthquake";

export interface HeatMetrics {
  temperature_c: number | null;
  relative_humidity: number | null;
  heat_index_c: number | null;
  peak_heat_index_c: number | null;
  peak_at: string | null;
  apparent_c: number | null;
}

export interface HazardSignal {
  score: number;
  level: RiskBand;
  available: boolean;
  detail: string[];
  metrics?: HeatMetrics | null;
}

export interface HazardZoneRow {
  zone_id: string;
  zone_name: string;
  latitude: number;
  longitude: number;
  hazards: Record<HazardKey, HazardSignal>;
  overall: {
    hazard: HazardKey;
    hazard_label: string;
    score: number;
    level: RiskBand;
  };
}

export interface HazardSummaryBlock {
  available: boolean;
  data_source?: string | null;
  source_label?: string | null;
  reason?: string | null;
  fetched_at?: string | null;
  peak_score?: number | null;
  peak_level?: RiskBand | null;
  note?: string | null;
  peak_heat_index_c?: number | null;
  event_count?: number | null;
  max_magnitude?: number | null;
  nearest_event_km?: number | null;
  aftershock?: { likelihood: number; basis: string } | null;
  events?: { event_id: string; magnitude: number; place: string | null; distance_km: number }[];
}

export interface GuidanceBlock {
  headline: string;
  do: string[];
  avoid: string[];
  officer: string[];
}

export interface HazardGuidance {
  hazard: HazardKey;
  label: string;
  language: string;
  headline: string;
  do: string[];
  avoid: string[];
  officer_actions: string[];
  emergency_numbers: Record<string, string>;
}

export interface HazardsOverview {
  generated_at: string;
  demo_scenario: boolean;
  hazard_labels: Record<string, string>;
  hazards: Record<HazardKey, HazardSummaryBlock>;
  summary: {
    dominant_hazard: HazardKey;
    dominant_hazard_label: string;
    counts: Record<RiskBand, number>;
    zones: number;
  };
  zones: HazardZoneRow[];
  flood_context: {
    mode?: string;
    source_label?: string | null;
    forecast_available?: boolean | null;
    forecast_error?: string | null;
    fetched_at?: string | null;
    coverage_start?: string | null;
    coverage_end?: string | null;
  };
}

export interface RelayPacket {
  packet_id: string;
  hazard: HazardKey;
  transport: string;
  zone_id: string | null;
  reported_category: string | null;
  urgency: string | null;
  latitude: number | null;
  longitude: number | null;
  people_affected: number;
  message: string;
  hops: number;
  raw_packet: string;
  incident_id: string | null;
  status: string;
  received_at: string;
  duplicate?: boolean;
}

export interface RelayTransport {
  id: string;
  label: string;
  detail: string;
  live: boolean;
}

export interface RelayConfig {
  sms_gateway_number: string;
  sms_shortcode: string;
  sms_keyword?: string;
  sms_inbound_ready?: boolean;
  msg91_callback_path?: string;
  mesh_channel: string;
  packet_format: string;
  transports: RelayTransport[];
  note: string;
}

export interface RelayIngestResponse {
  packet: RelayPacket;
  incident: Incident | null;
  priority_breakdown?: PriorityBreakdown;
  warnings: string[];
}

export interface VoiceIntakeReport {
  incident_id: string;
  zone_id: string;
  zone_name: string;
  location_text: string | null;
  status: string;
  priority_score: number | null;
  ai_category: string | null;
  ai_urgency: string | null;
  report_language: string | null;
  voice_duration_sec: number | null;
  voice_transcript: string | null;
  voice_transcript_status: string | null;
  description: string | null;
  assigned_team_id: string | null;
  created_at: string;
}

export interface SystemStatusResponse {
  weather: {
    connected: boolean;
    latency_ms: number | null;
    error: string | null;
    offline_mode: boolean;
  };
  ai: {
    provider?: string;
    mode: string;
    model: string;
    groq_configured: boolean;
    offline_mode: boolean;
    fallback_active?: boolean;
    latest_provider_status?: string;
    rate_limited?: boolean;
    cooldown_remaining_seconds?: number;
    last_success_at?: string | null;
    last_error?: string | null;
    cache_entries?: number;
    cache_hits?: number;
  };
  ml_model?: FloodModelStatus;
  database: {
    engine: string;
    incident_count: number;
    team_count: number;
    zone_count: number;
  };
  formulas: {
    risk: {
      expression: string;
      weights: Record<string, number>;
      rainfall_ceiling_mm: number;
    };
    priority: {
      expression: string;
      weights: Record<string, number>;
    };
  };
  status_transitions: Record<string, string[]>;
  limitations: string[];
}

export interface CredibilityCues {
  review_label: string;
  immediate_life_safety: boolean;
  likely_duplicate: {
    matched_incident_id: string;
    similarity: number;
    reason: string;
  } | null;
  corroborating_count: number;
  corroborating_ids: string[];
  forecast_agreement: "supports" | "partial" | "low_forecast_context" | "unavailable";
  forecast_note: string;
  signals: string[];
  priority_unaffected_by_forecast: boolean;
  authority_note: string;
}

export interface ResponseTimeStageMetric {
  key: string;
  label: string;
  sample_count: number;
  status: "empty" | "insufficient_sample" | "ok";
  median_minutes: number | null;
  mean_minutes: number | null;
  min_minutes: number | null;
  max_minutes: number | null;
  samples_minutes: number[];
}

export interface ResponseTimeCohort {
  total_incidents: number;
  stages: ResponseTimeStageMetric[];
  note?: string;
}

export interface ResponseTimeMetricsResponse {
  operational: ResponseTimeCohort;
  demo: ResponseTimeCohort & { note: string };
  minimum_sample_for_summary: number;
}
