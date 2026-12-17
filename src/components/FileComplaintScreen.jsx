import React, { useEffect, useRef, useState } from 'react';
import LocationPage from './LocationPage';
import SimulatedTag from './shared/SimulatedTag';
import PreparedComplaintCard from './shared/PreparedComplaintCard';
import AuthImage from './shared/AuthImage';
import { StatusPill, StatusTimeline } from './shared/ComplaintDetails';
import { formatDateTime } from '../lib/complaints';
import { api } from '../api';
import { readStore, writeStore } from '../api/token';
import { useAppState } from '../state/AppState';
import {
  ChevronLeft,
  Mic,
  Edit3,
  Camera,
  MapPin,
  Sparkles,
  Check,
  CheckCircle2,
  Trash2,
  Eye,
  Bookmark,
  Send,
  Calendar,
  Building2,
  Upload,
  StopCircle,
  RotateCcw,
  X,
  AlertCircle,
  Loader2,
  HelpCircle,
  Gauge,
  Tag,
  ShieldCheck,
  LogIn
} from 'lucide-react';

const DRAFT_KEY = 'loksha.draft';

// Keeps an in-progress complaint alive if this screen remounts, e.g. when the
// window crosses the desktop/mobile breakpoint or the citizen taps another tab
// and comes back. Cleared once the complaint is submitted.
let sessionCache = null;

const SpeechRecognitionImpl =
  typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

const LANGUAGES = [
  { id: 'en-IN', label: 'English / Tanglish' },
  { id: 'ta-IN', label: 'தமிழ் (Tamil)' }
];

export default function FileComplaintScreen({ onBackToHome, onSubmitSuccess, onRequireLogin }) {
  const { isLoggedIn, isMock } = useAppState();
  const draft = readStore(DRAFT_KEY, null);
  // A finished submission is only restored if the screen remounted instantly
  // (layout switch); otherwise "File a Complaint" starts a fresh form.
  if (sessionCache?.createdTicket && Date.now() - (sessionCache.unmountedAt || 0) > 2000) sessionCache = null;
  const cache = sessionCache || {};

  // Sub-pages: null | 'talk' | 'text' | 'photo' | 'location' | 'view-complaint' | 'askback' | 'status-view'
  const [subPage, setSubPage] = useState(cache.subPage ?? null);

  // Saved complaint inputs
  const [voiceData, setVoiceData] = useState(cache.voiceData ?? (draft?.voiceData || ''));
  const [audioBlob, setAudioBlob] = useState(cache.audioBlob ?? null);
  const [textData, setTextData] = useState(cache.textData ?? (draft?.textData || ''));
  const [photoData, setPhotoData] = useState(cache.photoData ?? null); // preview data URL
  const [photoFile, setPhotoFile] = useState(cache.photoFile ?? null); // File/Blob to upload
  const [photoFileName, setPhotoFileName] = useState(cache.photoFileName ?? '');
  const [location, setLocation] = useState(cache.location ?? (draft?.location || null));

  // Temporary editing state for sub-pages
  const [language, setLanguage] = useState(draft?.language || 'en-IN');
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [tempVoice, setTempVoice] = useState('');
  const [tempAudio, setTempAudio] = useState(null);
  const [voiceNote, setVoiceNote] = useState('');
  const [tempText, setTempText] = useState('');
  const [tempPhoto, setTempPhoto] = useState(null);
  const [tempPhotoFile, setTempPhotoFile] = useState(null);
  const [tempPhotoName, setTempPhotoName] = useState('');

  // Analysis / submission
  const [analysis, setAnalysis] = useState(cache.analysis ?? null);
  const [analysisError, setAnalysisError] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [askbackAnswer, setAskbackAnswer] = useState('');
  const [askbackHistory, setAskbackHistory] = useState(cache.askbackHistory ?? []);
  const [consent, setConsent] = useState(cache.consent ?? false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [createdTicket, setCreatedTicket] = useState(cache.createdTicket ?? null);
  const [formError, setFormError] = useState('');
  const [draftSaved, setDraftSaved] = useState(false);

  // Device errors
  const [micError, setMicError] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isCameraStarting, setIsCameraStarting] = useState(false);

  const audioStreamRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recognitionRef = useRef(null);
  const liveTranscriptRef = useRef('');
  const recordingTimeoutRef = useRef(null);
  const videoRef = useRef(null);
  const cameraStreamRef = useRef(null);
  const fileInputRef = useRef(null);

  const isTalkDone = Boolean(voiceData);
  const isTextDone = Boolean(textData);
  const isPhotoDone = Boolean(photoData);
  const isLocationDone = Boolean(location?.isConfirmed);
  const completedCount = [isTalkDone, isTextDone, isPhotoDone, isLocationDone].filter(Boolean).length;
  const progressPercent = (completedCount / 4) * 100;

  const complaintText = [textData, voiceData].filter(Boolean).join('\n\n');

  // Any change to the inputs makes an earlier analysis stale.
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    setAnalysis(null);
    setAskbackHistory([]);
  }, [voiceData, textData, location?.lat, location?.lng, location?.address]);

  // Mirror the in-progress complaint into the session cache.
  useEffect(() => {
    sessionCache = {
      subPage: ['talk', 'text', 'photo'].includes(subPage) ? null : subPage,
      voiceData, audioBlob, textData, photoData, photoFile, photoFileName,
      location, analysis, askbackHistory, consent, createdTicket
    };
  });

  useEffect(
    () => () => {
      if (sessionCache) sessionCache.unmountedAt = Date.now();
    },
    []
  );

  const leave = () => {
    if (createdTicket) sessionCache = null;
    onBackToHome();
  };

  // ------------------------------------------------------------------
  // Voice: record audio, transcribe, let the citizen correct it
  // ------------------------------------------------------------------
  const stopAudioStream = () => {
    audioStreamRef.current?.getTracks().forEach((track) => track.stop());
    audioStreamRef.current = null;
  };

  const finishRecording = async () => {
    stopAudioStream();
    const blob = audioChunksRef.current.length
      ? new Blob(audioChunksRef.current, { type: mediaRecorderRef.current?.mimeType || 'audio/webm' })
      : null;
    mediaRecorderRef.current = null;
    setTempAudio(isMock ? blob : null);

    const browserText = liveTranscriptRef.current.trim();
    setTempVoice(browserText);
    if (!isMock) {
      setVoiceNote(
        browserText
          ? 'Transcribed by your browser. Please review or edit below.'
          : 'No words were picked up. Try again closer to the mic, or type below.'
      );
      return;
    }
    setVoiceNote(
      browserText
        ? 'Transcribed by your browser’s speech recognition. Please check it.'
        : SpeechRecognitionImpl
          ? 'No words were picked up. Try again closer to the mic, or type below.'
          : 'This browser cannot transcribe speech in demo mode. Please type what you said below.'
    );
  };

  const stopRecording = () => {
    if (recordingTimeoutRef.current) {
      clearTimeout(recordingTimeoutRef.current);
      recordingTimeoutRef.current = null;
    }
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    try {
      rec?.stop();
    } catch {
      /* already stopped */
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else if (isMock || !rec) {
      finishRecording();
    }
    setIsRecording(false);
  };

  const handleToggleRecord = async () => {
    if (isRecording) {
      stopRecording();
      return;
    }
    setMicError('');
    setVoiceNote('');

    if (!isMock) {
      if (!SpeechRecognitionImpl) {
        setMicError('Voice needs Chrome or Edge; please type instead.');
        return;
      }
      liveTranscriptRef.current = '';
      const rec = new SpeechRecognitionImpl();
      rec.lang = language;
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          if (event.results[i].isFinal) liveTranscriptRef.current += `${event.results[i][0].transcript} `;
        }
      };
      rec.onerror = (event) => {
        if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
          setMicError('Microphone access is needed to record your complaint. Allow access in your browser and try again.');
        } else if (event?.error !== 'aborted' && event?.error !== 'no-speech') {
          setMicError('Voice recognition hit an issue. You can edit or type your complaint below.');
        }
      };
      rec.onend = () => {
        if (recordingTimeoutRef.current) {
          clearTimeout(recordingTimeoutRef.current);
          recordingTimeoutRef.current = null;
        }
        recognitionRef.current = null;
        setIsRecording(false);
        finishRecording();
      };
      try {
        rec.start();
        recognitionRef.current = rec;
        setIsRecording(true);
        recordingTimeoutRef.current = setTimeout(stopRecording, 60000);
      } catch {
        recognitionRef.current = null;
        setIsRecording(false);
        setMicError('Could not start voice recognition. Please try again or type instead.');
      }
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError('Microphone access is not available in this browser. You can type your complaint in the Text step instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      audioChunksRef.current = [];
      liveTranscriptRef.current = '';

      if (typeof MediaRecorder !== 'undefined') {
        const recorder = new MediaRecorder(stream);
        recorder.ondataavailable = (e) => e.data.size && audioChunksRef.current.push(e.data);
        recorder.onstop = finishRecording;
        recorder.start();
        mediaRecorderRef.current = recorder;
      }

      // Live transcript preview from the browser (Chrome/Edge support en-IN and ta-IN).
      if (SpeechRecognitionImpl) {
        const rec = new SpeechRecognitionImpl();
        rec.lang = language;
        rec.continuous = true;
        rec.interimResults = false;
        rec.onresult = (event) => {
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            if (event.results[i].isFinal) liveTranscriptRef.current += `${event.results[i][0].transcript} `;
          }
        };
        rec.onerror = () => {};
        try {
          rec.start();
          recognitionRef.current = rec;
        } catch {
          recognitionRef.current = null;
        }
      }

      setIsRecording(true);
      recordingTimeoutRef.current = setTimeout(stopRecording, 60000);
    } catch (error) {
      setIsRecording(false);
      stopAudioStream();
      setMicError(
        error?.name === 'NotAllowedError'
          ? 'Microphone access is needed to record your complaint. Allow access in your browser and try again.'
          : 'We could not access your microphone. Please check your device settings and try again.'
      );
    }
  };

  // ------------------------------------------------------------------
  // Photo
  // ------------------------------------------------------------------
  const stopCameraStream = () => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  const handleOpenCamera = async () => {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is not available in this browser. Please upload a photo from your device instead.');
      return;
    }
    setIsCameraStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      cameraStreamRef.current = stream;
      setIsCameraOpen(true);
      setIsCameraStarting(false);
      requestAnimationFrame(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      });
    } catch (error) {
      setIsCameraStarting(false);
      stopCameraStream();
      setCameraError(
        error?.name === 'NotAllowedError'
          ? 'Camera access is needed to take a photo. Allow access in your browser and try again.'
          : 'We could not access your camera. Please check your device settings and try again.'
      );
    }
  };

  const handleCloseCamera = () => {
    stopCameraStream();
    setIsCameraOpen(false);
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('The camera is still starting. Please wait a moment and try again.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    const name = `camera-capture-${new Date().toISOString().slice(0, 10)}.jpg`;
    setTempPhoto(canvas.toDataURL('image/jpeg', 0.88));
    canvas.toBlob((blob) => setTempPhotoFile(blob), 'image/jpeg', 0.88);
    setTempPhotoName(name);
    handleCloseCamera();
  };

  const handlePhotoFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const okType = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name);
    if (!okType) {
      setCameraError('Please choose a JPG, PNG, or WEBP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setCameraError('That photo is larger than 5 MB. Please choose a smaller one.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setTempPhoto(reader.result);
      setTempPhotoFile(file);
      setTempPhotoName(file.name);
      setCameraError('');
    };
    reader.onerror = () => setCameraError('We could not read that image. Please choose another file.');
    reader.readAsDataURL(file);
  };

  useEffect(
    () => () => {
      stopAudioStream();
      stopCameraStream();
      try {
        recognitionRef.current?.stop();
      } catch {
        /* ignore */
      }
      if (recordingTimeoutRef.current) clearTimeout(recordingTimeoutRef.current);
    },
    []
  );

  // ------------------------------------------------------------------
  // Analysis (CG-MCU) with ask-back
  // ------------------------------------------------------------------
  const analysisInput = () => ({
    text: textData || null,
    transcript: voiceData || null,
    address: location?.address || null,
    lat: location?.lat ?? null,
    lng: location?.lng ?? null,
    has_photo: Boolean(photoFile)
  });

  const runAnalysis = async () => {
    setIsAnalyzing(true);
    setAnalysisError('');
    try {
      const result = await api.analyze(analysisInput());
      setAnalysis(result);
      if (result.abstain) setSubPage('askback');
    } catch (error) {
      setAnalysisError(error.message || 'Loksha could not analyse the complaint. Please try again.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const goToReview = () => {
    setFormError('');
    if (!complaintText.trim()) {
      setFormError('Describe the problem first: record it in Talk or type it in Text.');
      return;
    }
    if (!isLocationDone) {
      setFormError('Add the location so the complaint reaches the right ward.');
      return;
    }
    setSubPage('view-complaint');
    if (!analysis || analysis.abstain) runAnalysis();
  };

  const submitAskback = async (answer) => {
    const value = (answer || askbackAnswer).trim();
    if (!value || !analysis) return;
    setIsAnalyzing(true);
    setAnalysisError('');
    try {
      const result = await api.answerAskback(analysis.analysis_id, value);
      setAskbackHistory((h) => [...h, { question: analysis.question, answer: value }]);
      setAskbackAnswer('');
      setAnalysis(result);
      setSubPage(result.abstain ? 'askback' : 'view-complaint');
    } catch (error) {
      setAnalysisError(error.message || 'Could not use that answer. Please try again.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  // ------------------------------------------------------------------
  // Draft + submit
  // ------------------------------------------------------------------
  const handleSaveDraft = () => {
    writeStore(DRAFT_KEY, { voiceData, textData, location, language, savedAt: new Date().toISOString() });
    setDraftSaved(true);
    setTimeout(() => setDraftSaved(false), 2500);
  };

  const handleSubmit = async () => {
    setSubmitError('');
    if (!isLoggedIn) {
      setSubmitError('Please log in with your mobile number to submit. Your complaint stays here.');
      handleSaveDraft();
      return;
    }
    if (!consent) {
      setSubmitError('Please tick the consent box to submit.');
      return;
    }
    setIsSubmitting(true);
    try {
      const media = [];
      if (photoFile) media.push(await api.uploadMedia(photoFile, 'photo', photoFileName || 'photo.jpg'));

      const ticket = await api.submitComplaint({
        analysis_id: analysis?.analysis_id || null,
        analysis, // used only by the simulator
        text: textData || null,
        transcript: voiceData || null,
        address: location?.address || null,
        lat: location?.lat ?? null,
        lng: location?.lng ?? null,
        media_ids: media.map((m) => m.id),
        media,
        askback: askbackHistory,
        consent: true
      });
      setCreatedTicket(ticket);
      writeStore(DRAFT_KEY, null);
      onSubmitSuccess?.(ticket);
      setSubPage('status-view');
    } catch (error) {
      setSubmitError(error.message || 'Submission failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const complaintFlowSections = [
    { id: 'talk', label: 'Talk', done: isTalkDone },
    { id: 'text', label: 'Text', done: isTextDone },
    { id: 'photo', label: 'Photo', done: isPhotoDone },
    { id: 'location', label: 'Location', done: isLocationDone }
  ];

  const ComplaintFlowNav = ({ active }) => (
    <nav className="complaint-flow-nav" aria-label="Complaint workflow">
      <button
        type="button"
        className={`complaint-flow-nav-item overview ${!active ? 'active' : ''}`}
        onClick={() => setSubPage(null)}
      >
        Overview
      </button>
      {complaintFlowSections.map((section) => (
        <button
          type="button"
          key={section.id}
          className={`complaint-flow-nav-item ${active === section.id ? 'active' : ''}`}
          onClick={() => openSection(section.id)}
        >
          {section.label}
          {section.done && <Check size={14} aria-label="Completed" />}
        </button>
      ))}
    </nav>
  );

  const openSection = (id) => {
    if (id === 'talk') {
      setTempVoice(voiceData);
      setTempAudio(audioBlob);
      setVoiceNote('');
    }
    if (id === 'text') setTempText(textData);
    if (id === 'photo') {
      setTempPhoto(photoData);
      setTempPhotoFile(photoFile);
      setTempPhotoName(photoFileName);
    }
    setSubPage(id);
  };

  // ==================================================================
  // LOCATION
  // ==================================================================
  if (subPage === 'location') {
    return (
      <div className="complaint-location-shell">
        <ComplaintFlowNav active="location" />
        <LocationPage
          initialLocation={location}
          onSaveLocation={(loc) => {
            setLocation(loc);
            setFormError('');
            setSubPage(null);
          }}
          onBack={() => setSubPage(null)}
        />
      </div>
    );
  }

  // ==================================================================
  // ASK-BACK (one targeted clarifying question)
  // ==================================================================
  if (subPage === 'askback' && analysis?.abstain) {
    return (
      <div className="file-complaint-page subpage-view">
        <ComplaintFlowNav active="askback" />
        <div className="top-nav-bar">
          <button className="back-btn" onClick={() => setSubPage(null)}>
            <ChevronLeft size={20} />
          </button>
          <span className="nav-page-title">One quick question</span>
          <div style={{ width: 38 }}></div>
        </div>

        <div className="subpage-body">
          <div className="subpage-header">
            <div className="subpage-icon-badge text">
              <HelpCircle size={24} />
            </div>
            <h2>Loksha needs one detail</h2>
            <p>Rather than guess, Loksha asks when it isn’t sure. Your answer sends the complaint to the right team.</p>
            <SimulatedTag show={Boolean(analysis?.simulated)} />
          </div>

          <div className="lk-askback-card">
            <p className="lk-askback-question">{analysis.question}</p>
            <div className="lk-askback-options">
              {(analysis.options || []).map((opt) => (
                <button
                  type="button"
                  key={opt.value}
                  className="lk-askback-option"
                  disabled={isAnalyzing}
                  onClick={() => submitAskback(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <form
              className="lk-askback-free"
              onSubmit={(e) => {
                e.preventDefault();
                submitAskback();
              }}
            >
              <input
                className="form-input"
                placeholder="Or answer in your own words…"
                value={askbackAnswer}
                onChange={(e) => setAskbackAnswer(e.target.value)}
              />
              <button type="submit" className="chat-send-btn" disabled={isAnalyzing || !askbackAnswer.trim()} aria-label="Send answer">
                {isAnalyzing ? <Loader2 size={16} className="lk-spin" /> : <Send size={16} />}
              </button>
            </form>
          </div>

          {analysisError && (
            <div className="permission-message error" role="alert">
              <AlertCircle size={17} />
              <span>{analysisError}</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==================================================================
  // REVIEW: official complaint view + consent + submit
  // ==================================================================
  if (subPage === 'view-complaint') {
    const ready = analysis && !analysis.abstain;
    const loc = analysis?.location || {};
    const ward = loc.ward ?? location?.ward;
    const zone = loc.zone ?? location?.zone;
    const wardText = ward ? `Ward ${ward}${zone ? ` · ${zone}` : ''}` : zone || null;
    const locationUnresolved = loc.status === 'unresolved' || loc.status === 'outside';

    return (
      <div className="file-complaint-page full-complaint-view-screen">
        <ComplaintFlowNav active="view-complaint" />
        <div className="top-nav-bar">
          <button className="back-btn" onClick={() => setSubPage(null)}>
            <ChevronLeft size={20} />
          </button>
          <span className="nav-page-title">Review Complaint</span>
          <div style={{ width: 38 }}></div>
        </div>

        <div className="complaint-doc-body">
          <div className="complaint-document-header">
            <div className="document-header-topline">
              <div>
                <span className="document-eyebrow">Citizen submission</span>
                <span className="doc-draft-id">Draft · not yet submitted</span>
              </div>
              <span className="status-pill draft">
                <span className="status-dot"></span> Draft
              </span>
            </div>
            <div className="document-header-title-row">
              <div>
                <h1 className="doc-subject-title">Review your complaint</h1>
                <p className="document-header-subtitle">Check the details before sending this grievance to the responsible office.</p>
              </div>
              <span className="ai-verified-tag">
                <Sparkles size={13} /> Prepared by Loksha
              </span>
            </div>
          </div>

          {isAnalyzing && (
            <div className="lk-analyzing">
              <Loader2 size={18} className="lk-spin" />
              <span>Loksha is reading your complaint…</span>
            </div>
          )}

          {analysisError && (
            <div className="permission-message error" role="alert">
              <AlertCircle size={17} />
              <span>{analysisError}</span>
              <button type="button" onClick={runAnalysis}>Try again</button>
            </div>
          )}

          {ready && (
            <section className="doc-section-card">
              <div className="doc-section-heading">
                <span className="doc-section-number">01</span>
                <div>
                  <span className="doc-section-label">Subject & category</span>
                  <p className="doc-section-hint">Suggested by Loksha from your description</p>
                </div>
                <SimulatedTag show={Boolean(analysis?.simulated)} />
              </div>
              <h2 className="doc-content-title">{analysis.title}</h2>
              <div className="lk-chip-row">
                <span className="lk-chip"><Tag size={13} /> {analysis.category}</span>
                <span className="lk-chip">{Math.round(analysis.confidence * 100)}% confidence</span>
                {analysis.severity && (
                  <span className={`lk-chip sev-${analysis.severity.level}`}>
                    <Gauge size={13} /> Severity: {analysis.severity.level}
                  </span>
                )}
              </div>
              {askbackHistory.length > 0 && (
                <p className="doc-section-hint" style={{ marginTop: 10 }}>
                  You clarified: “{askbackHistory[askbackHistory.length - 1].answer}”
                </p>
              )}
            </section>
          )}

          <section className="doc-section-card">
            <div className="doc-section-heading">
              <span className="doc-section-number">02</span>
              <div>
                <span className="doc-section-label">Description</span>
                <p className="doc-section-hint">In your own words</p>
              </div>
            </div>
            {textData && <p className="doc-text-body">{textData}</p>}
            {voiceData && (
              <p className="doc-text-body">
                <strong>Voice (transcribed):</strong> {voiceData}
              </p>
            )}
          </section>

          <section className="doc-section-card">
            <div className="doc-section-heading">
              <span className="doc-section-number">03</span>
              <div>
                <span className="doc-section-label">Location</span>
                <p className="doc-section-hint">Where the issue is</p>
              </div>
            </div>
            <div className="doc-detail-grid">
              <div className="doc-detail-item wide">
                <span className="doc-detail-label">Address</span>
                <strong><MapPin size={15} /> {location?.address || 'Not provided'}</strong>
              </div>
              <div className="doc-detail-item">
                <span className="doc-detail-label">GCC ward / zone</span>
                <strong>{wardText || 'Looked up after submission'}</strong>
              </div>
              {location?.lat != null && (
                <div className="doc-detail-item">
                  <span className="doc-detail-label">GPS coordinates</span>
                  <strong>{location.lat.toFixed(6)}, {location.lng.toFixed(6)}</strong>
                </div>
              )}
            </div>
            {locationUnresolved && (
              <div className="permission-message error" role="alert" style={{ marginTop: 12 }}>
                <AlertCircle size={17} />
                <span>Loksha couldn’t place this inside a GCC ward. Please pin the exact spot on the map.</span>
                <button type="button" onClick={() => setSubPage('location')}>Pin on map</button>
              </div>
            )}
          </section>

          <section className="doc-section-card">
            <div className="doc-section-heading">
              <span className="doc-section-number">04</span>
              <div>
                <span className="doc-section-label">Photo evidence</span>
                <p className="doc-section-hint">Helps officers verify the issue</p>
              </div>
            </div>
            {photoData ? (
              <div className="document-evidence-grid">
                <div className="document-evidence-card">
                  <img src={photoData} alt="Complaint evidence" className="doc-img" />
                  <span className="photo-attached-tag">Evidence attached</span>
                  {photoFileName && <span className="document-evidence-name">{photoFileName}</span>}
                </div>
              </div>
            ) : (
              <p className="doc-empty-text inline-empty">No photo attached</p>
            )}
          </section>

          <section className="doc-section-card">
            <div className="doc-section-heading">
              <span className="doc-section-number">05</span>
              <div>
                <span className="doc-section-label">Responsible office</span>
                <p className="doc-section-hint">From the official GCC office table</p>
              </div>
            </div>
            <div className="department-callout">
              <div className="department-icon"><Building2 size={20} /></div>
              <div>
                <strong>{loc.office || 'Assigned after submission'}</strong>
                <span>
                  {loc.office
                    ? 'Based on the category and your GCC zone.'
                    : 'Loksha only names an office from official records. It never guesses.'}
                </span>
              </div>
            </div>
          </section>

          {ready && (
            <PreparedComplaintCard
              title={analysis.title}
              office={loc.office}
              description={analysis.english_text || complaintText}
              originalText={analysis.original_text || complaintText}
              address={location?.address}
              ward={ward}
              zone={zone}
              date={formatDateTime(new Date().toISOString())}
              photoUrl={photoData}
            />
          )}

          <label className="lk-consent">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              <ShieldCheck size={15} /> I confirm these details are true, and I agree that Loksha may share this complaint, its
              photo and location with the Greater Chennai Corporation to resolve it. My phone number is shared only with
              the officials handling it.
            </span>
          </label>

          <div className="document-submission-meta">
            <Calendar size={16} />
            <div>
              <span>Prepared on</span>
              <strong>{new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</strong>
            </div>
          </div>

          {submitError && (
            <div className="permission-message error" role="alert">
              <AlertCircle size={17} />
              <span>{submitError}</span>
              {!isLoggedIn && onRequireLogin && (
                <button type="button" onClick={onRequireLogin}>
                  <LogIn size={14} /> Log in
                </button>
              )}
            </div>
          )}
        </div>

        <div className="file-complaint-footer document-action-footer">
          <button className="secondary-outline-btn document-edit-btn" onClick={() => setSubPage(null)}>
            <Edit3 size={16} />
            Edit Inputs
          </button>
          <button
            className="primary-btn document-submit-btn"
            onClick={handleSubmit}
            disabled={!ready || isSubmitting || locationUnresolved}
          >
            {isSubmitting ? <Loader2 size={18} className="lk-spin" /> : <Send size={18} />}
            <span>{isSubmitting ? 'Submitting…' : 'Submit Complaint'}</span>
          </button>
        </div>
      </div>
    );
  }

  // ==================================================================
  // SUBMITTED
  // ==================================================================
  if (subPage === 'status-view' && createdTicket) {
    const submittedPhotoUrl = createdTicket.media?.[0]?.url || photoData;
    return (
      <div className="file-complaint-page">
        <div className="top-nav-bar">
          <button className="back-btn" onClick={leave}>
            <ChevronLeft size={20} />
          </button>
          <span className="nav-page-title">Complaint Submitted</span>
          <div style={{ width: 38 }}></div>
        </div>

        <div className="success-screen-body">
          <div className="success-badge-icon">
            <CheckCircle2 size={44} color="#10B981" />
          </div>
          <h2 className="success-title">Submitted successfully</h2>
          <p className="success-subtitle">
            Your grievance ID is <strong>{createdTicket.id}</strong>. Keep it to track progress.
          </p>

          <div className="ticket-summary-card">
            <div className="ticket-header-row">
              <span className="ticket-id-tag">#{createdTicket.id}</span>
              <StatusPill status={createdTicket.status} />
            </div>
            <h3 className="ticket-title">{createdTicket.title}</h3>
            <p className="ticket-cat">
              {createdTicket.category} <SimulatedTag show={Boolean(createdTicket?.simulated)} />
            </p>
            {createdTicket.nearby_reports > 0 && (
              <p className="lk-nearby-reports">
                {createdTicket.nearby_reports} other citizens reported this nearby · priority raised
              </p>
            )}
            <p className="ticket-loc">📍 {createdTicket.address || 'Location provided'}</p>
            {submittedPhotoUrl && (
              <AuthImage className="lk-detail-photo" src={submittedPhotoUrl} alt="Complaint evidence" />
            )}
            <StatusTimeline complaint={createdTicket} />
          </div>

          <PreparedComplaintCard
            title={createdTicket.title}
            office={createdTicket.office}
            description={createdTicket.description}
            originalText={createdTicket.transcript}
            address={createdTicket.address}
            ward={createdTicket.ward}
            zone={createdTicket.zone}
            grievanceId={createdTicket.id}
            date={formatDateTime(createdTicket.created_at)}
            photoUrl={submittedPhotoUrl}
          />

          <button className="primary-btn" onClick={leave} style={{ borderRadius: '28px', padding: '16px' }}>
            Return to Home
          </button>
        </div>
      </div>
    );
  }

  // ==================================================================
  // TALK
  // ==================================================================
  if (subPage === 'talk') {
    const voiceUnsupported = !isMock && !SpeechRecognitionImpl;
    return (
      <div className="file-complaint-page subpage-view">
        <ComplaintFlowNav active="talk" />
        <div className="top-nav-bar">
          <button className="back-btn" onClick={() => setSubPage(null)}>
            <ChevronLeft size={20} />
          </button>
          <span className="nav-page-title">Describe the Issue</span>
          <div style={{ width: 38 }}></div>
        </div>

        <div className="subpage-body">
          <div className="subpage-header">
            <div className="subpage-icon-badge voice">
              <Mic size={24} />
            </div>
            <h2>Speak to Loksha</h2>
            <p>Tap the mic button to describe what needs fixing. Loksha will turn your words into a clear complaint.</p>
          </div>

          <div className="lk-lang-toggle" role="radiogroup" aria-label="Language you will speak">
            {LANGUAGES.map((l) => (
              <button
                type="button"
                key={l.id}
                role="radio"
                aria-checked={language === l.id}
                className={language === l.id ? 'active' : ''}
                disabled={isRecording}
                onClick={() => setLanguage(l.id)}
              >
                {l.label}
              </button>
            ))}
          </div>

          {voiceUnsupported && (
            <div className="permission-message error" role="alert">
              <AlertCircle size={17} />
              <span>Voice needs Chrome or Edge; please type instead.</span>
            </div>
          )}

          <div className="mic-recorder-zone">
            <button
              className={`giant-mic-btn ${isRecording ? 'recording' : ''}`}
              onClick={handleToggleRecord}
              disabled={isTranscribing || voiceUnsupported}
            >
              {isRecording ? <StopCircle size={36} /> : <Mic size={36} />}
            </button>
            {isRecording && (
              <div className="audio-wave-container" style={{ width: '200px', margin: '20px auto 0 auto' }}>
                <div className="bar bar1"></div>
                <div className="bar bar2"></div>
                <div className="bar bar3"></div>
                <div className="bar bar4"></div>
                <div className="bar bar5"></div>
              </div>
            )}
            <span className="mic-hint-text">
              {isTranscribing
                ? 'Transcribing…'
                : isRecording
                  ? 'Listening… Tap to stop'
                  : tempAudio || tempVoice
                    ? 'Tap mic to re-record'
                    : 'Tap mic to start recording'}
            </span>
          </div>

          {micError && (
            <div className="permission-message error" role="alert">
              <AlertCircle size={17} />
              <span>{micError}</span>
              <button type="button" onClick={handleToggleRecord}>Try again</button>
            </div>
          )}

          {!isRecording && (tempAudio || tempVoice || voiceNote) && (
            <div className="transcript-card">
              <span className="transcript-label">
                What Loksha heard. Correct anything that is wrong
                {isMock && <SimulatedTag show label="Demo" />}
              </span>
              {voiceNote && <p className="lk-voice-note">{voiceNote}</p>}
              <textarea
                className="form-textarea"
                rows="4"
                value={tempVoice}
                onChange={(e) => setTempVoice(e.target.value)}
                placeholder="Type or correct what you said…"
                style={{ borderRadius: '14px', padding: '12px', fontSize: '14px', background: '#FFFFFF', width: '100%' }}
              />
            </div>
          )}
        </div>

        <div className="file-complaint-footer">
          <button
            className="primary-btn"
            style={{ borderRadius: '28px', padding: '16px' }}
            disabled={isRecording || isTranscribing || !tempVoice.trim()}
            onClick={() => {
              setVoiceData(tempVoice.trim());
              setAudioBlob(tempAudio);
              setSubPage(null);
            }}
          >
            Save Voice Entry
          </button>
        </div>
      </div>
    );
  }

  // ==================================================================
  // TEXT
  // ==================================================================
  if (subPage === 'text') {
    return (
      <div className="file-complaint-page subpage-view">
        <ComplaintFlowNav active="text" />
        <div className="top-nav-bar">
          <button className="back-btn" onClick={() => setSubPage(null)}>
            <ChevronLeft size={20} />
          </button>
          <span className="nav-page-title">Add Details</span>
          <div style={{ width: 38 }}></div>
        </div>

        <div className="subpage-body">
          <div className="subpage-header">
            <div className="subpage-icon-badge text">
              <Edit3 size={24} />
            </div>
            <h2>Written details</h2>
            <p>Describe the problem in English, Tamil or Tanglish: what it is, a nearby landmark, and how long it has been there.</p>
          </div>

          <div className="form-group" style={{ width: '100%', marginTop: '16px' }}>
            <textarea
              className="form-textarea"
              rows="5"
              maxLength={2000}
              placeholder="e.g. Huge pothole near the bus stop on the main road in Ambattur, there for several days"
              value={tempText}
              onChange={(e) => setTempText(e.target.value)}
              style={{ borderRadius: '16px', padding: '16px', fontSize: '14px', background: '#FFFFFF' }}
            />
            <span className="lk-char-count">{tempText.length}/2000</span>
          </div>
        </div>

        <div className="file-complaint-footer">
          <button
            className="primary-btn"
            style={{ borderRadius: '28px', padding: '16px' }}
            onClick={() => {
              setTextData(tempText.trim());
              setFormError('');
              setSubPage(null);
            }}
          >
            Save Text Details
          </button>
        </div>
      </div>
    );
  }

  // ==================================================================
  // PHOTO
  // ==================================================================
  if (subPage === 'photo') {
    return (
      <div className="file-complaint-page subpage-view">
        <ComplaintFlowNav active="photo" />
        <div className="top-nav-bar">
          <button className="back-btn" onClick={() => setSubPage(null)}>
            <ChevronLeft size={20} />
          </button>
          <span className="nav-page-title">Add Evidence</span>
          <div style={{ width: 38 }}></div>
        </div>

        <div className="subpage-body">
          <div className="subpage-header">
            <div className="subpage-icon-badge photo">
              <Camera size={24} />
            </div>
            <h2>Photo Evidence</h2>
            <p>Add a photo to help officers understand and verify the issue.</p>
          </div>

          {cameraError && (
            <div className="permission-message error" role="alert">
              <AlertCircle size={17} />
              <span>{cameraError}</span>
              {!isCameraOpen && <button type="button" onClick={handleOpenCamera}>Try again</button>}
            </div>
          )}

          {isCameraOpen ? (
            <div className="camera-capture-card">
              <video ref={videoRef} className="camera-video-preview" autoPlay playsInline muted />
              <div className="camera-capture-actions">
                <button type="button" className="secondary-outline-btn" onClick={handleCloseCamera}>
                  <X size={16} /> Cancel
                </button>
                <button type="button" className="photo-capture-btn" onClick={handleCapturePhoto}>
                  <Camera size={17} /> Capture Photo
                </button>
              </div>
            </div>
          ) : tempPhoto ? (
            <div className="photo-preview-container">
              <div className="photo-preview-image-wrap">
                <img src={tempPhoto} alt="Selected complaint evidence" className="full-photo-preview" />
                <span className="photo-preview-check"><Check size={14} /></span>
              </div>
              <div className="photo-preview-meta">
                <div>
                  <strong>Photo ready to attach</strong>
                  <span>{tempPhotoName || 'Selected image'}</span>
                </div>
                <button
                  type="button"
                  className="delete-photo-btn"
                  onClick={() => {
                    setTempPhoto(null);
                    setTempPhotoFile(null);
                    setTempPhotoName('');
                  }}
                >
                  <Trash2 size={15} /> Remove
                </button>
              </div>
              <div className="photo-replace-actions">
                <button type="button" className="photo-upload-link" onClick={() => fileInputRef.current?.click()}>
                  <Upload size={15} /> Upload a different photo
                </button>
                <button type="button" className="photo-upload-link" onClick={handleOpenCamera}>
                  <RotateCcw size={15} /> Take another photo
                </button>
              </div>
            </div>
          ) : (
            <div className="photo-upload-section">
              <button type="button" className="photo-capture-btn photo-capture-btn-large" onClick={handleOpenCamera} disabled={isCameraStarting}>
                <span className="photo-action-icon"><Camera size={25} /></span>
                <span className="photo-action-copy">
                  <strong>{isCameraStarting ? 'Opening camera…' : 'Take a Photo'}</strong>
                  <small>Use your camera to capture evidence</small>
                </span>
              </button>
              <div className="photo-upload-divider"><span>or</span></div>
              <button type="button" className="photo-upload-link" onClick={() => fileInputRef.current?.click()}>
                <Upload size={15} /> Upload from device
              </button>
            </div>
          )}
          <input
            ref={fileInputRef}
            className="visually-hidden-input"
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            onChange={handlePhotoFileChange}
          />
        </div>

        <div className="file-complaint-footer">
          <button
            className="primary-btn"
            style={{ borderRadius: '28px', padding: '16px' }}
            onClick={() => {
              setPhotoData(tempPhoto);
              setPhotoFile(tempPhotoFile);
              setPhotoFileName(tempPhotoName);
              setSubPage(null);
            }}
          >
            Save Photo Evidence
          </button>
        </div>
      </div>
    );
  }

  // ==================================================================
  // OVERVIEW
  // ==================================================================
  const cards = [
    {
      id: 'talk',
      title: 'Talk',
      sub: 'Describe the issue',
      icon: Mic,
      cls: 'voice',
      done: isTalkDone
    },
    { id: 'text', title: 'Text', sub: 'Type the details', icon: Edit3, cls: 'text', done: isTextDone },
    {
      id: 'photo',
      title: 'Photo',
      sub: 'Add evidence',
      icon: Camera,
      cls: 'photo',
      done: isPhotoDone,
      badge: 'Optional',
      disabled: false
    },
    {
      id: 'location',
      title: 'Location',
      sub: isLocationDone ? 'Location confirmed' : 'Required',
      icon: MapPin,
      cls: 'location',
      done: isLocationDone
    }
  ];

  return (
    <div className="file-complaint-page main-options-screen">
      <ComplaintFlowNav />

      <div className="top-nav-bar">
        <button className="back-btn" onClick={onBackToHome} title="Back to Home">
          <ChevronLeft size={20} />
        </button>
        <span className="nav-page-title">File a Complaint</span>
        <div style={{ width: 38 }}></div>
      </div>

      <div className="file-complaint-scroll-content">
        <div className="page-header-group">
          <h1 className="page-main-title">File a Complaint</h1>
          <p className="page-subtitle">
            Talk <em>or</em> type what happened, then confirm the location. A photo helps.
          </p>
        </div>

        <div className="clean-progress-bar-container">
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${Math.max(progressPercent, 5)}%` }}></div>
          </div>
        </div>

        <div className="equally-sized-options-grid">
          {cards.map(({ id, title, sub, icon: Icon, cls, done, badge, disabled }) => (
            <button
              type="button"
              key={id}
              className={`option-equal-card ${done ? 'completed' : ''} ${disabled ? 'is-disabled' : ''}`}
              disabled={disabled}
              onClick={() => openSection(id)}
            >
              {done && (
                <div className="check-badge">
                  <Check size={13} color="#FFFFFF" strokeWidth={3} />
                </div>
              )}
              <div className="option-top-flex">
                <div className={`option-icon-box ${cls}`}>
                  <Icon size={22} />
                </div>
                {badge && (
                  <span className={disabled ? 'phase-ii-tag' : 'optional-tag'}>{badge}</span>
                )}
              </div>
              <div className="option-text-group">
                <h3 className="option-title">{title}</h3>
                <p className="option-sub">{sub}</p>
              </div>
            </button>
          ))}
        </div>

        {formError && (
          <div className="permission-message error" role="alert" style={{ marginTop: 16 }}>
            <AlertCircle size={17} />
            <span>{formError}</span>
          </div>
        )}
        {draftSaved && (
          <div className="location-info-note success" style={{ marginTop: 16 }}>
            <CheckCircle2 size={15} />
            <span>Draft saved on this device. Photos and recordings are not saved in drafts.</span>
          </div>
        )}
      </div>

      <div className="file-complaint-footer action-buttons-group">
        <button className="primary-btn submit-main-btn" onClick={goToReview}>
          <Eye size={18} />
          <span>Review & Submit</span>
        </button>
        <div className="secondary-btn-row">
          <button className="secondary-action-btn" onClick={handleSaveDraft}>
            <Bookmark size={15} />
            <span>Save Draft</span>
          </button>
          <button
            className="secondary-action-btn"
            onClick={() => {
              writeStore(DRAFT_KEY, null);
              setVoiceData('');
              setAudioBlob(null);
              setTextData('');
              setPhotoData(null);
              setPhotoFile(null);
              setPhotoFileName('');
              setLocation(null);
              setFormError('');
            }}
          >
            <Trash2 size={15} />
            <span>Clear</span>
          </button>
        </div>
      </div>
    </div>
  );
}
