export type CitizenLang = "en" | "hi" | "te";

export const LANGUAGE_LABELS: Record<CitizenLang, { native: string; english: string; badge: string }> = {
  en: { native: "English", english: "English", badge: "EN · English" },
  hi: { native: "हिन्दी", english: "Hindi", badge: "HI · हिन्दी (Hindi)" },
  te: { native: "తెలుగు", english: "Telugu", badge: "TE · తెలుగు (Telugu)" },
};

export function formatReportLanguageLabel(code?: string | null): string {
  if (code === "hi") return LANGUAGE_LABELS.hi.badge;
  if (code === "te") return LANGUAGE_LABELS.te.badge;
  return LANGUAGE_LABELS.en.badge;
}

export interface CitizenStrings {
  portalTitle: string;
  portalSubtitle: string;
  languageLabel: string;
  tabs: {
    overview: string;
    report: string;
    myReports: string;
    track: string;
    safety: string;
  };
  auth: {
    signIn: string;
    logout: string;
    guestNote: string;
  };
  overview: {
    activeAdvisories: string;
    noAdvisories: string;
    zoneForecastTitle: string;
    forecastUnavailable: string;
    quickReportCta: string;
    quickTrackCta: string;
    safetyTitle: string;
    safetyTips: string[];
  };
  report: {
    heading: string;
    subheading: string;
    zoneLabel: string;
    landmarkLabel: string;
    landmarkPlaceholder: string;
    pinHeading: string;
    pinEmptyHint: string;
    pinSelectedPrefix: string;
    useCurrentLocation: string;
    locating: string;
    clearPin: string;
    step1Category: string;
    selectOne: string;
    categories: Record<string, string>;
    step2Urgency: string;
    urgencies: Record<string, string>;
    step3People: string;
    step4Voice: string;
    voicePrivacyNote: string;
    voiceStart: string;
    voiceStop: string;
    voiceRecording: string;
    voiceMaxNote: string;
    voiceDiscard: string;
    voiceReady: string;
    voiceErrUnsupported: string;
    voiceErrDenied: string;
    voiceErrTooLarge: string;
    voiceErrGeneric: string;
    step5Description: string;
    descriptionOptionalHint: string;
    descriptionPlaceholder: string;
    descriptionRequiredErr: string;
    landmarkRequiredErr: string;
    step6Photo: string;
    photoChoose: string;
    photoClear: string;
    submitBtn: string;
    submittingBtn: string;
    offlineQueuedNotice: string;
    receiptTitle: string;
    receiptSubtitle: string;
    receiptIncidentId: string;
    receiptTrackingCode: string;
    receiptLanguage: string;
    receiptVoiceAttached: string;
    receiptNewReport: string;
    receiptTrackNow: string;
  };
  myReports: {
    heading: string;
    signInPrompt: string;
    empty: string;
    viewTimeline: string;
    hideTimeline: string;
    voiceAttached: string;
    noTypedDesc: string;
  };
  track: {
    heading: string;
    subheading: string;
    incidentIdLabel: string;
    trackingCodeLabel: string;
    trackBtn: string;
    searching: string;
    statusLabel: string;
    zoneLabel: string;
    timelineTitle: string;
  };
}

export const CITIZEN_I18N: Record<CitizenLang, CitizenStrings> = {
  en: {
    portalTitle: "Citizen Flood Portal",
    portalSubtitle: "Hyderabad Emergency Reporting & Live Status",
    languageLabel: "Language",
    tabs: {
      overview: "Overview",
      report: "Report Emergency",
      myReports: "My Reports",
      track: "Track Request",
      safety: "Safety",
    },
    auth: {
      signIn: "Sign In",
      logout: "Sign Out",
      guestNote: "You can submit an emergency report as a guest without signing in.",
    },
    overview: {
      activeAdvisories: "Active Public Advisories",
      noAdvisories: "No active flood advisories issued right now.",
      zoneForecastTitle: "Live Forecast Flood Outlook",
      forecastUnavailable: "Live forecast unavailable",
      quickReportCta: "Report an Emergency",
      quickTrackCta: "Track Existing Report",
      safetyTitle: "Flood Safety Guidance",
      safetyTips: [
        "Avoid flooded underpasses, low bridges, and fast-moving water.",
        "Stay away from fallen power lines and submerged electrical boxes.",
        "Keep emergency numbers and your tracking code accessible.",
      ],
    },
    report: {
      heading: "Report a Flood Emergency",
      subheading: "Submit location and emergency details. You may type a description, record a short voice message, or both.",
      zoneLabel: "Assessment Zone",
      landmarkLabel: "Landmark / Street Address",
      landmarkPlaceholder: "e.g., Chaderghat Low Bridge Lane 4",
      pinHeading: "Incident Location Pin (Optional)",
      pinEmptyHint: "Tap the map to drop a pin, use your current location, or leave unpinned for an approximate zone-level report.",
      pinSelectedPrefix: "Exact coordinates selected",
      useCurrentLocation: "Use my current location",
      locating: "Locating...",
      clearPin: "Clear pin",
      step1Category: "1. Select Emergency Type",
      selectOne: "Select One",
      categories: {
        "Water Rescue": "Water Rescue / Stranded",
        "Road Blockage": "Road Inundation / Blocked",
        "Drainage Blockage": "Drainage / Nala Overflow",
        "Power Hazard": "Electrical / Power Hazard",
        "Shelter / Relief": "Shelter & Relief Aid",
        Other: "Other Flood Incident",
      },
      step2Urgency: "2. Urgency Level",
      urgencies: {
        Critical: "Critical",
        High: "High",
        Medium: "Medium",
        Low: "Low",
      },
      step3People: "3. People Affected",
      step4Voice: "4. Voice Message (Optional — up to 60s)",
      voicePrivacyNote:
        "Microphone permission is only requested when you tap Record. Your audio will be attached to this emergency report for authorized responders.",
      voiceStart: "Record Voice Message",
      voiceStop: "Stop Recording",
      voiceRecording: "Recording...",
      voiceMaxNote: "Max 60 seconds · Max 5 MB",
      voiceDiscard: "Discard Audio",
      voiceReady: "Voice message recorded. Play it back below before submitting.",
      voiceErrUnsupported: "Audio recording is not supported in this browser. Please type your description below.",
      voiceErrDenied: "Microphone permission was denied. You can still submit a written report below.",
      voiceErrTooLarge: "Recording exceeded the 5 MB size limit. Please record a shorter message or type a description.",
      voiceErrGeneric: "Could not start audio recording. Please type your description below.",
      step5Description: "5. Written Description",
      descriptionOptionalHint: "Optional if a voice message is attached; otherwise required.",
      descriptionPlaceholder: "Describe water depth, trapped people, or hazards in your preferred language...",
      descriptionRequiredErr: "Please type an incident description or record a voice message.",
      landmarkRequiredErr: "Please enter a landmark or street address.",
      step6Photo: "6. Photo Evidence (Optional)",
      photoChoose: "Attach Photo",
      photoClear: "Remove Photo",
      submitBtn: "Submit Emergency Report",
      submittingBtn: "Submitting Report...",
      offlineQueuedNotice: "No connection — your report is saved on this device and will be sent when back online.",
      receiptTitle: "Emergency Report Submitted",
      receiptSubtitle: "Save your Incident ID and Tracking Code to follow responder progress.",
      receiptIncidentId: "Incident ID",
      receiptTrackingCode: "Tracking Code",
      receiptLanguage: "Report Language",
      receiptVoiceAttached: "Voice message attached for officer review",
      receiptNewReport: "Submit Another Report",
      receiptTrackNow: "Track This Report",
    },
    myReports: {
      heading: "My Submitted Reports",
      signInPrompt: "Sign in to view all reports submitted from your account.",
      empty: "You have not submitted any reports yet.",
      viewTimeline: "View Timeline",
      hideTimeline: "Hide Timeline",
      voiceAttached: "Voice message attached",
      noTypedDesc: "Voice-only report (no typed description)",
    },
    track: {
      heading: "Track an Emergency Report",
      subheading: "Enter your Incident ID and 6-character Tracking Code.",
      incidentIdLabel: "Incident ID",
      trackingCodeLabel: "Tracking Code",
      trackBtn: "Check Status",
      searching: "Checking...",
      statusLabel: "Current Status",
      zoneLabel: "Zone",
      timelineTitle: "Response Timeline",
    },
  },
  hi: {
    portalTitle: "नागरिक बाढ़ सहायता पोर्टल",
    portalSubtitle: "हैदराबाद आपातकालीन रिपोर्टिंग और लाइव स्थिति",
    languageLabel: "भाषा",
    tabs: {
      overview: "सारांश",
      report: "आपातकाल रिपोर्ट करें",
      myReports: "मेरी रिपोर्ट्स",
      track: "रिपोर्ट ट्रैक करें",
      safety: "सुरक्षा",
    },
    auth: {
      signIn: "साइन इन करें",
      logout: "साइन आउट",
      guestNote: "आप बिना साइन इन किए भी आपातकालीन रिपोर्ट भेज सकते हैं।",
    },
    overview: {
      activeAdvisories: "सक्रिय सार्वजनिक चेतावनियाँ",
      noAdvisories: "इस समय कोई सक्रिय बाढ़ चेतावनी जारी नहीं है।",
      zoneForecastTitle: "लाइव बाढ़ पूर्वानुमान स्थिति",
      forecastUnavailable: "लाइव पूर्वानुमान उपलब्ध नहीं है",
      quickReportCta: "आपातकाल रिपोर्ट करें",
      quickTrackCta: "मौजूदा रिपोर्ट ट्रैक करें",
      safetyTitle: "बाढ़ सुरक्षा निर्देश",
      safetyTips: [
        "जलमग्न अंडरपास, निचले पुलों और तेज़ बहते पानी से दूर रहें।",
        "गिरे हुए बिजली के तारों और पानी में डूबे बिजली बॉक्स से दूर रहें।",
        "आपातकालीन नंबर और अपना ट्रैकिंग कोड संभाल कर रखें।",
      ],
    },
    report: {
      heading: "बाढ़ आपातकाल की रिपोर्ट करें",
      subheading: "स्थान और आपातकाल का विवरण दें। आप लिखकर बता सकते हैं, छोटा वॉइस संदेश रिकॉर्ड कर सकते हैं, या दोनों कर सकते हैं।",
      zoneLabel: "क्षेत्र (ज़ोन)",
      landmarkLabel: "पहचान चिह्न / सड़क का पता",
      landmarkPlaceholder: "उदा., चादरघाट लो ब्रिज लेन 4",
      pinHeading: "घटना स्थान पिन (वैकल्पिक)",
      pinEmptyHint: "पिन लगाने के लिए मानचित्र पर टैप करें, वर्तमान स्थान चुनें, या अनुमानित क्षेत्र-स्तरीय रिपोर्ट के लिए खाली छोड़ें।",
      pinSelectedPrefix: "सटीक निर्देशांक चुने गए",
      useCurrentLocation: "मेरा वर्तमान स्थान उपयोग करें",
      locating: "स्थान खोज रहे हैं...",
      clearPin: "पिन हटाएँ",
      step1Category: "1. आपातकाल का प्रकार चुनें",
      selectOne: "एक चुनें",
      categories: {
        "Water Rescue": "जल बचाव (रेस्क्यू)",
        "Road Blockage": "सड़क अवरोध / जलमग्न",
        "Drainage Blockage": "नाली / जलभराव ओवरफ्लो",
        "Power Hazard": "बिजली का खतरा",
        "Shelter / Relief": "आश्रय एवं राहत सहायता",
        Other: "अन्य बाढ़ घटना",
      },
      step2Urgency: "2. गंभीरता स्तर",
      urgencies: {
        Critical: "अत्यंत गंभीर",
        High: "उच्च",
        Medium: "मध्यम",
        Low: "कम",
      },
      step3People: "3. प्रभावित लोगों की संख्या",
      step4Voice: "4. वॉइस संदेश (वैकल्पिक — अधिकतम 60 सेकंड)",
      voicePrivacyNote:
        "माइक्रोफ़ोन की अनुमति केवल रिकॉर्ड दबाने पर माँगी जाएगी। आपका ऑडियो केवल अधिकृत बचाव अधिकारियों के लिए इस रिपोर्ट के साथ जोड़ा जाएगा।",
      voiceStart: "वॉइस संदेश रिकॉर्ड करें",
      voiceStop: "रिकॉर्डिंग रोकें",
      voiceRecording: "रिकॉर्डिंग हो रही है...",
      voiceMaxNote: "अधिकतम 60 सेकंड · अधिकतम 5 MB",
      voiceDiscard: "ऑडियो हटाएँ",
      voiceReady: "वॉइस संदेश रिकॉर्ड हो गया है। भेजने से पहले नीचे सुनकर जाँच लें।",
      voiceErrUnsupported: "इस ब्राउज़र में ऑडियो रिकॉर्डिंग समर्थित नहीं है। कृपया नीचे लिखकर विवरण दें।",
      voiceErrDenied: "माइक्रोफ़ोन की अनुमति अस्वीकृत की गई। आप नीचे लिखित रिपोर्ट भेज सकते हैं।",
      voiceErrTooLarge: "रिकॉर्डिंग 5 MB सीमा से बड़ी है। कृपया छोटा संदेश रिकॉर्ड करें या लिखकर भेजें।",
      voiceErrGeneric: "ऑडियो रिकॉर्डिंग शुरू नहीं हो सकी। कृपया नीचे लिखकर विवरण दें।",
      step5Description: "5. लिखित विवरण",
      descriptionOptionalHint: "वॉइस संदेश जोड़ने पर यह वैकल्पिक है; अन्यथा आवश्यक है।",
      descriptionPlaceholder: "अपनी भाषा में पानी का स्तर, फंसे लोगों या खतरे का विवरण लिखें...",
      descriptionRequiredErr: "कृपया घटना का विवरण लिखें या वॉइस संदेश रिकॉर्ड करें।",
      landmarkRequiredErr: "कृपया पहचान चिह्न या सड़क का पता दर्ज करें।",
      step6Photo: "6. फ़ोटो प्रमाण (वैकल्पिक)",
      photoChoose: "फ़ोटो जोड़ें",
      photoClear: "फ़ोटो हटाएँ",
      submitBtn: "आपातकालीन रिपोर्ट भेजें",
      submittingBtn: "रिपोर्ट भेजी जा रही है...",
      offlineQueuedNotice: "इंटरनेट नहीं है — आपकी रिपोर्ट इस डिवाइस पर सहेजी गई है और ऑनलाइन आते ही भेज दी जाएगी।",
      receiptTitle: "आपातकालीन रिपोर्ट दर्ज हो गई",
      receiptSubtitle: "प्रगति देखने के लिए अपनी रिपोर्ट आईडी और ट्रैकिंग कोड सहेज लें।",
      receiptIncidentId: "रिपोर्ट आईडी",
      receiptTrackingCode: "ट्रैकिंग कोड",
      receiptLanguage: "रिपोर्ट की भाषा",
      receiptVoiceAttached: "अधिकारी की समीक्षा के लिए वॉइस संदेश जोड़ा गया",
      receiptNewReport: "एक और रिपोर्ट भेजें",
      receiptTrackNow: "इस रिपोर्ट को ट्रैक करें",
    },
    myReports: {
      heading: "मेरी भेजी गई रिपोर्ट्स",
      signInPrompt: "अपने खाते से भेजी गई सभी रिपोर्ट्स देखने के लिए साइन इन करें।",
      empty: "आपने अभी तक कोई रिपोर्ट नहीं भेजी है।",
      viewTimeline: "टाइमलाइन देखें",
      hideTimeline: "टाइमलाइन छिपाएँ",
      voiceAttached: "वॉइस संदेश संलग्न",
      noTypedDesc: "केवल वॉइस रिपोर्ट (लिखित विवरण नहीं)",
    },
    track: {
      heading: "आपातकालीन रिपोर्ट ट्रैक करें",
      subheading: "अपनी रिपोर्ट आईडी और 6-अक्षरों का ट्रैकिंग कोड दर्ज करें।",
      incidentIdLabel: "रिपोर्ट आईडी",
      trackingCodeLabel: "ट्रैकिंग कोड",
      trackBtn: "स्थिति जाँचें",
      searching: "जाँच हो रही है...",
      statusLabel: "वर्तमान स्थिति",
      zoneLabel: "क्षेत्र",
      timelineTitle: "बचाव कार्यवाही टाइमलाइन",
    },
  },
  te: {
    portalTitle: "పౌర వరద సహాయ పోర్టల్",
    portalSubtitle: "హైదరాబాద్ అత్యవసర నివేదికలు & లైవ్ స్థితి",
    languageLabel: "భాష",
    tabs: {
      overview: "సారాంశం",
      report: "అత్యవసర నివేదిక",
      myReports: "నా నివేదికలు",
      track: "ట్రాక్ చేయండి",
      safety: "భద్రత",
    },
    auth: {
      signIn: "సైన్ ఇన్",
      logout: "సైన్ అవుట్",
      guestNote: "సైన్ ఇన్ చేయకుండానే మీరు అతిథిగా అత్యవసర నివేదిక పంపవచ్చు.",
    },
    overview: {
      activeAdvisories: "ప్రస్తుత ప్రజా హెచ్చరికలు",
      noAdvisories: "ప్రస్తుతం చురుకైన వరద హెచ్చరికలు లేవు.",
      zoneForecastTitle: "లైవ్ వరద అంచనా స్థితి",
      forecastUnavailable: "లైవ్ అంచనా అందుబాటులో లేదు",
      quickReportCta: "అత్యవసర నివేదిక పంపండి",
      quickTrackCta: "నివేదిక స్థితి చూడండి",
      safetyTitle: "వరద భద్రతా సూచనలు",
      safetyTips: [
        "నీరు నిండిన అండర్‌పాస్‌లు, లోతట్టు వంతెనలు మరియు వేగంగా ప్రవహించే నీటికి దూరంగా ఉండండి.",
        "పడిపోయిన విద్యుత్ తీగలు మరియు నీటిలో మునిగిన విద్యుత్ బాక్సులకు దూరంగా ఉండండి.",
        "అత్యవసర నంబర్లు మరియు మీ ట్రాకింగ్ కోడ్‌ను దగ్గర ఉంచుకోండి.",
      ],
    },
    report: {
      heading: "వరద అత్యవసర నివేదిక పంపండి",
      subheading: "ప్రాంతం మరియు అత్యవసర వివరాలు ఇవ్వండి. మీరు టైప్ చేయవచ్చు, చిన్న వాయిస్ సందేశం రికార్డ్ చేయవచ్చు, లేదా రెండూ చేయవచ్చు.",
      zoneLabel: "ప్రాంతం (జోన్)",
      landmarkLabel: "గుర్తు / వీధి చిరునామా",
      landmarkPlaceholder: "ఉదా., చాదర్‌ఘాట్ లో బ్రిడ్జ్ లేన్ 4",
      pinHeading: "సంఘటన స్థలం పిన్ (ఐచ్ఛికం)",
      pinEmptyHint: "పిన్ పెట్టడానికి మ్యాప్‌పై నొక్కండి, ప్రస్తుత లొకేషన్ వాడండి, లేదా సుమారు ప్రాంత నివేదిక కోసం ఖాళీగా వదిలేయండి.",
      pinSelectedPrefix: "ఖచ్చితమైన కోఆర్డినేట్లు ఎంచుకోబడ్డాయి",
      useCurrentLocation: "నా ప్రస్తుత లొకేషన్ వాడండి",
      locating: "లొకేషన్ గుర్తిస్తోంది...",
      clearPin: "పిన్ తొలగించు",
      step1Category: "1. అత్యవసర రకాన్ని ఎంచుకోండి",
      selectOne: "ఒకటి ఎంచుకోండి",
      categories: {
        "Water Rescue": "నీటి రక్షణ (రెస్క్యూ)",
        "Road Blockage": "రహదారి అడ్డు / నీటి నిల్వ",
        "Drainage Blockage": "డ్రైనేజీ పొంగిపొర్లడం",
        "Power Hazard": "విద్యుత్ ప్రమాదం",
        "Shelter / Relief": "ఆశ్రయం & సహాయక సామగ్రి",
        Other: "ఇతర వరద సంఘటన",
      },
      step2Urgency: "2. అత్యవసర స్థాయి",
      urgencies: {
        Critical: "అత్యంత తీవ్రం",
        High: "అధికం",
        Medium: "మధ్యస్థం",
        Low: "తక్కువ",
      },
      step3People: "3. ప్రభావితమైన వ్యక్తుల సంఖ్య",
      step4Voice: "4. వాయిస్ సందేశం (ఐచ్ఛికం — గరిష్టం 60 సెకన్లు)",
      voicePrivacyNote:
        "మీరు రికార్డ్ నొక్కినప్పుడు మాత్రమే మైక్రోఫోన్ అనుమతి అడుగుతాము. మీ ఆడియో ఈ అత్యవసర నివేదికతో అధికారుల కోసం మాత్రమే జతచేయబడుతుంది.",
      voiceStart: "వాయిస్ సందేశం రికార్డ్ చేయండి",
      voiceStop: "రికార్డింగ్ ఆపండి",
      voiceRecording: "రికార్డ్ అవుతోంది...",
      voiceMaxNote: "గరిష్టం 60 సెకన్లు · గరిష్టం 5 MB",
      voiceDiscard: "ఆడియో తొలగించు",
      voiceReady: "వాయిస్ సందేశం రికార్డ్ అయింది. పంపే ముందు క్రింద వినండి.",
      voiceErrUnsupported: "ఈ బ్రౌజర్‌లో ఆడియో రికార్డింగ్ అందుబాటులో లేదు. దయచేసి క్రింద వివరాలు టైప్ చేయండి.",
      voiceErrDenied: "మైక్రోఫోన్ అనుమతి నిరాకరించబడింది. మీరు క్రింద వ్రాతపూర్వక నివేదిక పంపవచ్చు.",
      voiceErrTooLarge: "రికార్డింగ్ 5 MB పరిమితిని మించింది. దయచేసి చిన్న సందేశం రికార్డ్ చేయండి లేదా టైప్ చేయండి.",
      voiceErrGeneric: "ఆడియో రికార్డింగ్ ప్రారంభించలేకపోయాము. దయచేసి క్రింద వివరాలు టైప్ చేయండి.",
      step5Description: "5. వ్రాతపూర్వక వివరణ",
      descriptionOptionalHint: "వాయిస్ సందేశం జతచేస్తే ఇది ఐచ్ఛికం; లేకపోతే తప్పనిసరి.",
      descriptionPlaceholder: "మీ భాషలో నీటి మట్టం, చిక్కుకున్న వ్యక్తులు లేదా ప్రమాద వివరాలను వ్రాయండి...",
      descriptionRequiredErr: "దయచేసి సంఘటన వివరణ వ్రాయండి లేదా వాయిస్ సందేశం రికార్డ్ చేయండి.",
      landmarkRequiredErr: "దయచేసి గుర్తు లేదా వీధి చిరునామా నమోదు చేయండి.",
      step6Photo: "6. ఫోటో ఆధారం (ఐచ్ఛికం)",
      photoChoose: "ఫోటో జతచేయండి",
      photoClear: "ఫోటో తొలగించు",
      submitBtn: "అత్యవసర నివేదిక పంపండి",
      submittingBtn: "నివేదిక పంపుతోంది...",
      offlineQueuedNotice: "ఇంటర్నెట్ లేదు — మీ నివేదిక ఈ డివైస్‌లో సేవ్ అయింది, ఆన్‌లైన్ రాగానే పంపబడుతుంది.",
      receiptTitle: "అత్యవసర నివేదిక నమోదైంది",
      receiptSubtitle: "అధికారుల చర్యలను చూడటానికి మీ నివేదిక ID మరియు ట్రాకింగ్ కోడ్ సేవ్ చేసుకోండి.",
      receiptIncidentId: "నివేదిక ID",
      receiptTrackingCode: "ట్రాకింగ్ కోడ్",
      receiptLanguage: "నివేదిక భాష",
      receiptVoiceAttached: "అధికారి సమీక్ష కోసం వాయిస్ సందేశం జతచేయబడింది",
      receiptNewReport: "మరో నివేదిక పంపండి",
      receiptTrackNow: "ఈ నివేదికను ట్రాక్ చేయండి",
    },
    myReports: {
      heading: "నేను పంపిన నివేదికలు",
      signInPrompt: "మీ ఖాతా నుండి పంపిన నివేదికలన్నీ చూడటానికి సైన్ ఇన్ చేయండి.",
      empty: "మీరు ఇంకా ఏ నివేదికలూ పంపలేదు.",
      viewTimeline: "టైమ్‌లైన్ చూడండి",
      hideTimeline: "టైమ్‌లైన్ దాచు",
      voiceAttached: "వాయిస్ సందేశం జతచేయబడింది",
      noTypedDesc: "వాయిస్ మాత్రమే నివేదిక (వ్రాత వివరణ లేదు)",
    },
    track: {
      heading: "అత్యవసర నివేదికను ట్రాక్ చేయండి",
      subheading: "మీ నివేదిక ID మరియు 6-అక్షరాల ట్రాకింగ్ కోడ్ నమోదు చేయండి.",
      incidentIdLabel: "నివేదిక ID",
      trackingCodeLabel: "ట్రాకింగ్ కోడ్",
      trackBtn: "స్థితి చూడండి",
      searching: "వెతుకుతోంది...",
      statusLabel: "ప్రస్తుత స్థితి",
      zoneLabel: "ప్రాంతం",
      timelineTitle: "సహాయక చర్యల టైమ్‌లైన్",
    },
  },
};
