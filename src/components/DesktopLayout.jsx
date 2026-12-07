import React, { useState } from 'react';
import FileComplaintScreen from './FileComplaintScreen';
import NotificationDrawer from './Modals/NotificationDrawer';
import ProfileDrawer from './Modals/ProfileDrawer';
import ChatModal from './Modals/ChatModal';
import OtpInput from './shared/OtpInput';
import ComplaintDetails, { StatusPill } from './shared/ComplaintDetails';
import SimulatedTag, { DemoModeBanner } from './shared/SimulatedTag';
import { useOtpFlow } from './OtpScreen';
import { useSignupForm } from './SignUpScreen';
import { isValidIndianMobile } from './LoginScreen';
import { useAppState } from '../state/AppState';
import { api } from '../api';
import { relativeTime, isOpen, initials } from '../lib/complaints';

import {
  Sparkles,
  PlusCircle,
  Search,
  Bell,
  User,
  Home,
  FileText,
  Clock,
  MessageSquare,
  MapPin,
  ChevronRight,
  ArrowLeft,
  Smartphone,
  Phone,
  Mail,
  ArrowRight,
  KeyRound,
  UserPlus,
  AlertCircle,
  Loader2
} from 'lucide-react';

// NOTE: every view is a module-level component. The old file defined them
// inside DesktopLayout, which re-created them on each keystroke and made
// inputs lose focus.

const APP_SCREENS = ['home', 'file-complaint', 'track', 'detail'];

function DesktopNavbar({ currentScreen, setCurrentScreen, openModal, setForceMobileView }) {
  const { user } = useAppState();
  const inApp = APP_SCREENS.includes(currentScreen);
  return (
    <header className="desktop-navbar">
      <div className="desktop-nav-container">
        <div className="desktop-brand" onClick={() => setCurrentScreen(user ? 'home' : 'welcome')} style={{ cursor: 'pointer' }}>
          <div className="brand-logo-icon">
            <Sparkles size={20} color="#FFFFFF" />
          </div>
          <div className="brand-text-group">
            <span className="brand-name">Loksha</span>
            <span className="brand-tag">Civic Grievance Assistant · Chennai</span>
          </div>
        </div>

        {inApp && (
          <nav className="desktop-nav-links">
            <button className={`desktop-nav-btn ${currentScreen === 'home' ? 'active' : ''}`} onClick={() => setCurrentScreen('home')}>
              <Home size={16} />
              <span>Home</span>
            </button>
            <button
              className={`desktop-nav-btn ${currentScreen === 'file-complaint' ? 'active' : ''}`}
              onClick={() => setCurrentScreen('file-complaint')}
            >
              <PlusCircle size={16} />
              <span>File a Complaint</span>
            </button>
            <button className={`desktop-nav-btn ${currentScreen === 'track' ? 'active' : ''}`} onClick={() => setCurrentScreen('track')}>
              <FileText size={16} />
              <span>Track Complaints</span>
            </button>
            <button className="desktop-nav-btn" onClick={() => openModal('chat')}>
              <MessageSquare size={16} />
              <span>Chat with Loksha</span>
            </button>
          </nav>
        )}

        <div className="desktop-nav-right">
          <button className="mobile-preview-toggle-btn" onClick={() => setForceMobileView(true)} title="Switch to mobile preview">
            <Smartphone size={15} />
            <span>Mobile Preview</span>
          </button>

          {inApp ? (
            <>
              <button className="desktop-icon-nav-btn" onClick={() => openModal('notifications')} title="Notifications">
                <Bell size={18} />
                {user && <span className="nav-unread-dot"></span>}
              </button>
              <div className="desktop-user-profile-chip" onClick={() => openModal('profile')} title="Profile">
                <div className="user-avatar-circle">{initials(user?.name, user ? 'C' : 'G')}</div>
                <span className="user-name">{user ? user.name?.split(' ')[0] || 'Citizen' : 'Guest'}</span>
              </div>
            </>
          ) : (
            !user && (
              <button className="desktop-login-link" onClick={() => setCurrentScreen('login')}>
                Log In
              </button>
            )
          )}
        </div>
      </div>
    </header>
  );
}

function DesktopWelcomeView({ setCurrentScreen }) {
  return (
    <div className="desktop-welcome-hero">
      <div className="desktop-content-container">
        <div className="welcome-hero-grid">
          <div className="welcome-hero-left">
            <span className="hero-greeting-badge">👋 Vanakkam, Chennai</span>
            <h1 className="hero-welcome-title">Hi, I'm Loksha 👋</h1>
            <h2 className="hero-welcome-subtitle">Your smart civic grievance assistant.</h2>
            <p className="hero-welcome-desc">
              Report a pothole, uncleared garbage, a blocked drain or a broken streetlight by voice, text or photo. Loksha finds
              your GCC ward and the right office, and asks you one question when it isn’t sure instead of guessing.
            </p>
            <button className="desktop-get-started-btn" onClick={() => setCurrentScreen('login')}>
              <span>Get Started</span>
              <ArrowRight size={20} />
            </button>
          </div>
          <div className="welcome-hero-right">
            <div className="hero-mascot-frame">
              <img src="/loksha_mascot.jpg" alt="Loksha assistant" className="hero-mascot-large" />
              <div className="hero-mascot-glow"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AuthAside({ title, text }) {
  return (
    <div className="auth-card-right">
      <div className="auth-visual-box">
        <img src="/loksha_mascot.jpg" alt="Loksha" />
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
    </div>
  );
}

function DesktopLoginView({ setCurrentScreen, authHandlers }) {
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!isValidIndianMobile(phone)) return setError('Enter a valid 10-digit mobile number.');
    setError('');
    setSending(true);
    try {
      const res = await api.sendOtp(phone);
      authHandlers.onOtpSent(phone, res?.dev_code || null);
    } catch (err) {
      setError(err.message || 'Could not send the code.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="desktop-auth-page">
      <div className="desktop-auth-card-wide">
        <div className="auth-card-left">
          <div className="auth-brand-badge">
            <Sparkles size={16} /> Citizen Login
          </div>
          <h2>Enter your mobile number</h2>
          <p>We'll send a 6-digit code to verify your number.</p>

          <form onSubmit={submit} className="desktop-auth-form" noValidate>
            <div className="input-icon-wrapper phone-wrapper">
              <Phone size={18} className="input-icon" />
              <span className="country-code">+91</span>
              <input
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                className="form-input phone-input"
                placeholder="10-digit mobile number"
                maxLength={10}
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                autoFocus
              />
            </div>
            {error && (
              <div className="lk-inline-error" role="alert">
                <AlertCircle size={15} /> {error}
              </div>
            )}
            <button type="submit" className="primary-btn desktop-form-btn" disabled={sending}>
              {sending && <Loader2 size={18} className="lk-spin" />}
              <span>{sending ? 'Sending…' : 'Send OTP'}</span>
              {!sending && <ArrowRight size={18} />}
            </button>
          </form>

          <div className="auth-footer-links">
            <button className="auth-link-btn" onClick={() => setCurrentScreen('signup')}>
              New to Loksha? <strong>Sign Up</strong>
            </button>
            <span className="dot-sep">•</span>
            <button className="auth-link-btn" onClick={authHandlers.onGuest}>
              Continue as Guest
            </button>
          </div>
        </div>
        <AuthAside title="Quick civic access" text="Report potholes, garbage, drains and streetlights in a few simple steps." />
      </div>
    </div>
  );
}

function DesktopOtpView({ setCurrentScreen, auth, authHandlers }) {
  const otp = useOtpFlow({
    phoneNumber: auth.phone,
    profile: auth.profile,
    initialDevCode: auth.devCode,
    onVerified: authHandlers.onVerified
  });
  const back = () => setCurrentScreen(auth.profile ? 'signup' : 'login');

  return (
    <div className="desktop-auth-page">
      <div className="desktop-auth-card-wide">
        <div className="auth-card-left" style={{ width: '100%', maxWidth: '520px', margin: '0 auto' }}>
          <button className="desktop-back-btn" onClick={back} style={{ marginBottom: '16px' }}>
            <ArrowLeft size={16} /> Change mobile number
          </button>
          <div className="otp-icon-badge">
            <KeyRound size={26} color="#3B82F6" />
          </div>
          <h2>Verify your number</h2>
          <p>
            Enter the 6-digit code sent to <strong>+91 {auth.phone}</strong>.
          </p>
          {otp.devCode && (
            <div className="lk-dev-code">
              <SimulatedTag label="Demo" /> No SMS is sent in demo mode. Use code <strong>{otp.devCode}</strong>
            </div>
          )}
          {otp.toast && <div className="otp-toast">{otp.toast}</div>}

          <form onSubmit={otp.verify}>
            <OtpInput value={otp.code} onChange={otp.setCode} disabled={otp.verifying} />
            {otp.error && (
              <div className="lk-inline-error" role="alert">
                <AlertCircle size={15} /> {otp.error}
              </div>
            )}
            <button type="submit" className="primary-btn desktop-form-btn" disabled={otp.verifying}>
              {otp.verifying && <Loader2 size={18} className="lk-spin" />}
              <span>{otp.verifying ? 'Verifying…' : 'Verify & Continue'}</span>
              {!otp.verifying && <ArrowRight size={18} />}
            </button>
          </form>

          <div className="auth-footer-links" style={{ marginTop: '20px' }}>
            {otp.resendTimer > 0 ? (
              <span className="auth-link-btn">Resend code in {otp.resendTimer}s</span>
            ) : (
              <button className="auth-link-btn" onClick={otp.resend}>
                Didn't receive the code? <strong>Resend OTP</strong>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function DesktopSignUpView({ setCurrentScreen, authHandlers }) {
  const { form, update, error, sending, submit } = useSignupForm(authHandlers.onOtpSent);
  return (
    <div className="desktop-auth-page">
      <div className="desktop-auth-card-wide">
        <div className="auth-card-left">
          <div className="auth-brand-badge">
            <UserPlus size={16} /> Create Account
          </div>
          <h2>Create your Loksha account</h2>
          <p>Join Loksha to report civic issues and track their progress.</p>

          <form onSubmit={submit} className="desktop-auth-form" noValidate>
            <div className="form-group">
              <label className="form-label" htmlFor="dsu-name">Full Name</label>
              <div className="input-icon-wrapper">
                <User size={18} className="input-icon" />
                <input id="dsu-name" type="text" autoComplete="name" className="form-input signup-input" placeholder="Enter your full name" value={form.name} onChange={update('name')} />
              </div>
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="dsu-phone">Mobile Number</label>
              <div className="input-icon-wrapper phone-wrapper">
                <Phone size={18} className="input-icon" />
                <span className="country-code">+91</span>
                <input id="dsu-phone" type="tel" inputMode="numeric" className="form-input phone-input" placeholder="10-digit mobile number" maxLength={10} value={form.phone} onChange={update('phone')} />
              </div>
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="dsu-email">Email (Optional)</label>
              <div className="input-icon-wrapper">
                <Mail size={18} className="input-icon" />
                <input id="dsu-email" type="email" autoComplete="email" className="form-input signup-input" placeholder="name@example.com" value={form.email} onChange={update('email')} />
              </div>
            </div>
            {error && (
              <div className="lk-inline-error" role="alert">
                <AlertCircle size={15} /> {error}
              </div>
            )}
            <button type="submit" className="primary-btn desktop-form-btn" disabled={sending}>
              {sending && <Loader2 size={18} className="lk-spin" />}
              <span>{sending ? 'Sending code…' : 'Create Account'}</span>
              {!sending && <ArrowRight size={18} />}
            </button>
          </form>

          <div className="auth-footer-links">
            <button className="auth-link-btn" onClick={() => setCurrentScreen('login')}>
              Already have an account? <strong>Log in</strong>
            </button>
          </div>
        </div>
        <AuthAside title="Civic help for Chennai" text="One place to report problems to the Greater Chennai Corporation and follow them to resolution." />
      </div>
    </div>
  );
}

function ComplaintCard({ item, onOpen }) {
  return (
    <div className="desktop-complaint-card" onClick={() => onOpen(item)}>
      <div className="complaint-card-header">
        <span className="complaint-id-chip">#{item.id}</span>
        <StatusPill status={item.status} />
      </div>
      <h3 className="complaint-title-text">
        {item.title} {item.simulated && <SimulatedTag label="Demo" />}
      </h3>
      <p className="complaint-desc-text">{item.description}</p>
      <div className="complaint-footer-meta">
        <span className="meta-item"><MapPin size={14} /> {item.address || 'Location not provided'}</span>
        <span className="meta-item"><Clock size={14} /> {relativeTime(item.created_at)}</span>
      </div>
    </div>
  );
}

function DesktopHomeView({ setCurrentScreen, openModal, openComplaint }) {
  const { user, complaints, complaintsLoading, complaintsError, refreshComplaints } = useAppState();
  const firstName = user?.name ? user.name.split(' ')[0] : user ? '' : 'Guest';

  return (
    <div className="desktop-home-page">
      <div className="desktop-content-container">
        <div className="desktop-hero-section">
          <div className="hero-text-content">
            <span className="hero-badge">👋 Welcome{user ? ' back' : ''}</span>
            <h1 className="hero-title">Hi{firstName ? `, ${firstName}` : ''} 👋</h1>
            <p className="hero-subtitle">Report a civic issue in Chennai or follow the complaints you have filed.</p>
          </div>
          <div className="hero-mascot-card">
            <img src="/loksha_mascot.jpg" alt="Loksha" className="hero-mascot-img" />
            <div className="mascot-info-tag">
              <Sparkles size={14} color="#3B82F6" />
              <span>Loksha is ready</span>
            </div>
          </div>
        </div>

        <div className="desktop-action-cards-grid">
          <div className="desktop-action-card card-file" onClick={() => setCurrentScreen('file-complaint')}>
            <div className="desktop-card-icon file"><PlusCircle size={28} /></div>
            <div className="desktop-card-content">
              <h3>File a Complaint</h3>
              <p>Report a civic issue using voice, text, photo and location.</p>
            </div>
            <div className="card-arrow-btn"><ChevronRight size={20} /></div>
          </div>
          <div className="desktop-action-card card-track" onClick={() => setCurrentScreen('track')}>
            <div className="desktop-card-icon track"><Clock size={28} /></div>
            <div className="desktop-card-content">
              <h3>Track a Complaint</h3>
              <p>See status updates and the full timeline for each complaint.</p>
            </div>
            <div className="card-arrow-btn"><ChevronRight size={20} /></div>
          </div>
          <div className="desktop-action-card card-chat" onClick={() => openModal('chat')}>
            <div className="desktop-card-icon chat"><MessageSquare size={28} /></div>
            <div className="desktop-card-content">
              <h3>Chat with Loksha</h3>
              <p>Ask how to report something or where your complaint stands.</p>
            </div>
            <div className="card-arrow-btn"><ChevronRight size={20} /></div>
          </div>
        </div>

        <div className="desktop-recent-section">
          <div className="section-header-flex">
            <div>
              <h2 className="section-title">Recent Complaints</h2>
              <p className="section-subtitle">Your latest grievances</p>
            </div>
            <button className="view-all-btn" onClick={() => setCurrentScreen('track')}>View All Complaints</button>
          </div>

          {!user && (
            <div className="lk-empty-card">
              Log in to see your complaints.{' '}
              <button className="resend-link-btn" onClick={() => setCurrentScreen('login')}>Log in</button>
            </div>
          )}
          {user && complaintsError && (
            <div className="lk-empty-card">
              {complaintsError} <button className="resend-link-btn" onClick={refreshComplaints}>Retry</button>
            </div>
          )}
          {user && !complaintsLoading && !complaintsError && complaints.length === 0 && (
            <div className="lk-empty-card">No complaints yet.</div>
          )}
          <div className="desktop-complaints-grid">
            {complaints.slice(0, 2).map((item) => (
              <ComplaintCard key={item.id} item={item} onOpen={openComplaint} />
            ))}
          </div>
        </div>
      </div>

      <button className="floating-ai-button desktop-fab" onClick={() => openModal('chat')} title="Chat with Loksha">
        <div className="ai-pulse-ring"></div>
        <Sparkles size={24} />
      </button>
    </div>
  );
}

function DesktopTrackView({ setCurrentScreen, openComplaint }) {
  const { complaints, user } = useAppState();
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState('all');

  const q = term.toLowerCase();
  const filtered = complaints.filter((c) => {
    const matches = c.title.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) || c.category.toLowerCase().includes(q);
    const statusOk = filter === 'all' || (filter === 'open' && isOpen(c.status)) || (filter === 'closed' && !isOpen(c.status));
    return matches && statusOk;
  });
  const openCount = complaints.filter((c) => isOpen(c.status)).length;

  return (
    <div className="desktop-track-page">
      <div className="desktop-content-container">
        <div className="desktop-page-header">
          <button className="desktop-back-btn" onClick={() => setCurrentScreen('home')}>
            <ArrowLeft size={18} /> Back to Home
          </button>
          <h1 className="desktop-page-title">Track Complaints</h1>
          <p className="desktop-page-sub">Follow official updates for every grievance you have filed.</p>
        </div>

        <div className="desktop-toolbar-card">
          <div className="desktop-search-input-box">
            <Search size={18} color="#94A3B8" />
            <input type="text" placeholder="Search by grievance ID, title or category…" value={term} onChange={(e) => setTerm(e.target.value)} />
          </div>
          <div className="status-filter-tabs">
            <button className={`filter-tab ${filter === 'all' ? 'active' : ''}`} onClick={() => setFilter('all')}>
              All ({complaints.length})
            </button>
            <button className={`filter-tab ${filter === 'open' ? 'active' : ''}`} onClick={() => setFilter('open')}>
              Open ({openCount})
            </button>
            <button className={`filter-tab ${filter === 'closed' ? 'active' : ''}`} onClick={() => setFilter('closed')}>
              Resolved / Closed ({complaints.length - openCount})
            </button>
          </div>
        </div>

        <div className="desktop-table-container">
          <table className="desktop-data-table">
            <thead>
              <tr>
                <th>Grievance ID</th>
                <th>Issue</th>
                <th>Category</th>
                <th>Location</th>
                <th>Filed</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length > 0 ? (
                filtered.map((item) => (
                  <tr key={item.id}>
                    <td><strong className="table-ticket-id">#{item.id}</strong></td>
                    <td>
                      <div className="table-title-cell">
                        <strong>{item.title} {item.simulated && <SimulatedTag label="Demo" />}</strong>
                        <span>{item.description}</span>
                      </div>
                    </td>
                    <td><span className="cat-chip">{item.category}</span></td>
                    <td><span className="loc-text">📍 {item.address || '—'}</span></td>
                    <td><span className="time-text">{relativeTime(item.created_at)}</span></td>
                    <td><StatusPill status={item.status} /></td>
                    <td>
                      <button className="table-action-btn" onClick={() => openComplaint(item)}>View Details</button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="7" style={{ textAlign: 'center', padding: '40px', color: '#64748B' }}>
                    {user ? 'No complaints found.' : 'Log in to see your complaints.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function DesktopDetailView({ setCurrentScreen, complaint }) {
  return (
    <div className="desktop-detail-page">
      <div className="desktop-content-container">
        <button className="desktop-back-btn" onClick={() => setCurrentScreen('track')}>
          <ArrowLeft size={18} /> Back to Complaints
        </button>
        <div className="desktop-card main-detail-card lk-desktop-detail">
          {complaint ? <ComplaintDetails complaint={complaint} /> : <p>Select a complaint to see its details.</p>}
        </div>
      </div>
    </div>
  );
}

export default function DesktopLayout({ currentScreen, setCurrentScreen, auth, authHandlers, onAddNewComplaint, setForceMobileView }) {
  const { isMock } = useAppState();
  const [activeModal, setActiveModal] = useState(null);
  const [selectedComplaint, setSelectedComplaint] = useState(null);

  const openComplaint = (item) => {
    setSelectedComplaint(item);
    setCurrentScreen('detail');
  };
  const nav = { setCurrentScreen, openModal: setActiveModal, openComplaint };

  return (
    <div className="desktop-app-wrapper">
      <DesktopNavbar currentScreen={currentScreen} setCurrentScreen={setCurrentScreen} openModal={setActiveModal} setForceMobileView={setForceMobileView} />
      <DemoModeBanner show={isMock && currentScreen !== 'welcome'} />

      <main className="desktop-main-viewport">
        {currentScreen === 'welcome' && <DesktopWelcomeView {...nav} />}
        {currentScreen === 'login' && <DesktopLoginView {...nav} authHandlers={authHandlers} />}
        {currentScreen === 'otp' && <DesktopOtpView {...nav} auth={auth} authHandlers={authHandlers} />}
        {currentScreen === 'signup' && <DesktopSignUpView {...nav} authHandlers={authHandlers} />}
        {currentScreen === 'home' && <DesktopHomeView {...nav} />}
        {currentScreen === 'file-complaint' && (
          <div className="desktop-file-complaint-wrapper">
            <div className="desktop-content-container">
              <FileComplaintScreen
                onBackToHome={() => setCurrentScreen('home')}
                onSubmitSuccess={onAddNewComplaint}
                onRequireLogin={authHandlers.onRequireLogin}
              />
            </div>
          </div>
        )}
        {currentScreen === 'track' && <DesktopTrackView {...nav} />}
        {currentScreen === 'detail' && <DesktopDetailView {...nav} complaint={selectedComplaint} />}
      </main>

      <NotificationDrawer isOpen={activeModal === 'notifications'} onClose={() => setActiveModal(null)} />
      <ProfileDrawer
        isOpen={activeModal === 'profile'}
        onClose={() => setActiveModal(null)}
        onLogin={() => setCurrentScreen('login')}
        onLoggedOut={() => setCurrentScreen('welcome')}
      />
      <ChatModal isOpen={activeModal === 'chat'} onClose={() => setActiveModal(null)} />
    </div>
  );
}
