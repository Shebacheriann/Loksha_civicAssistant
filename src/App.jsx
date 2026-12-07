import React, { useState, useEffect } from 'react';
import WelcomeScreen from './components/WelcomeScreen';
import LoginScreen from './components/LoginScreen';
import OtpScreen from './components/OtpScreen';
import SignUpScreen from './components/SignUpScreen';
import FileComplaintScreen from './components/FileComplaintScreen';
import DesktopLayout from './components/DesktopLayout';

import Header from './components/Header';
import ActionCards from './components/ActionCards';
import RecentComplaints from './components/RecentComplaints';
import FloatingAIButton from './components/FloatingAIButton';

import TrackComplaintModal from './components/Modals/TrackComplaintModal';
import ChatModal from './components/Modals/ChatModal';
import ComplaintDetailModal from './components/Modals/ComplaintDetailModal';
import NotificationDrawer from './components/Modals/NotificationDrawer';
import ProfileDrawer from './components/Modals/ProfileDrawer';
import { DemoModeBanner } from './components/shared/SimulatedTag';
import { AppStateProvider, useAppState } from './state/AppState';
import { Monitor, Wifi, Battery, Signal, Sparkles } from 'lucide-react';

function AppInner() {
  const { setUser, setIsGuest, addComplaint, booting, user, isMock } = useAppState();

  // 'welcome' | 'login' | 'otp' | 'signup' | 'home' | 'file-complaint' | 'track' | 'detail'
  const [currentScreen, setCurrentScreen] = useState('welcome');
  const [auth, setAuth] = useState({ phone: '', devCode: null, profile: null });

  const [activeModal, setActiveModal] = useState(null);
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [resumeFiling, setResumeFiling] = useState(false);

  const [isMobileViewport, setIsMobileViewport] = useState(
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );
  const [forceMobileView, setForceMobileView] = useState(false);

  useEffect(() => {
    // Debounced so brief resizes (scrollbars, screenshots) don't flip layouts.
    let timer;
    const handleResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setIsMobileViewport(window.innerWidth < 1024), 200);
    };
    window.addEventListener('resize', handleResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  // A restored session skips the welcome/login screens.
  useEffect(() => {
    if (!booting && user && ['welcome', 'login'].includes(currentScreen)) setCurrentScreen('home');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booting]);

  const authHandlers = {
    onOtpSent: (phone, devCode, profile = null) => {
      setAuth({ phone, devCode, profile });
      setCurrentScreen('otp');
    },
    onVerified: (verifiedUser) => {
      setUser(verifiedUser);
      setIsGuest(false);
      setCurrentScreen(resumeFiling ? 'file-complaint' : 'home');
      setResumeFiling(false);
    },
    onGuest: () => {
      setIsGuest(true);
      setCurrentScreen('home');
    },
    // From the complaint flow: log in, then come back to the saved draft.
    onRequireLogin: () => {
      setResumeFiling(true);
      setCurrentScreen('login');
    }
  };

  const isMobileLayout = isMobileViewport || forceMobileView;

  if (!isMobileLayout) {
    return (
      <DesktopLayout
        currentScreen={currentScreen}
        setCurrentScreen={setCurrentScreen}
        auth={auth}
        authHandlers={authHandlers}
        onAddNewComplaint={addComplaint}
        setForceMobileView={setForceMobileView}
      />
    );
  }

  return (
    <div className="app-viewport-wrapper mobile-mode">
      {!isMobileViewport && (
        <div className="view-mode-bar">
          <div className="bar-brand">
            <Sparkles size={16} color="#60A5FA" />
            <span>Mobile Device Preview</span>
          </div>
          <button className="view-mode-btn active" onClick={() => setForceMobileView(false)}>
            <Monitor size={14} /> Switch to Full Desktop Website View
          </button>
        </div>
      )}

      <div className="mobile-device-frame">
        {(
          <div className="phone-status-bar">
            <span>9:41</span>
            <div className="notch-pill"></div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Signal size={14} />
              <Wifi size={14} />
              <Battery size={16} />
            </div>
          </div>
        )}

        <DemoModeBanner show={isMock && currentScreen !== 'welcome'} />

        {currentScreen === 'welcome' && <WelcomeScreen onGetStarted={() => setCurrentScreen('login')} />}

        {currentScreen === 'login' && (
          <LoginScreen
            onOtpSent={authHandlers.onOtpSent}
            onNavigateToSignUp={() => setCurrentScreen('signup')}
            onSkipGuest={authHandlers.onGuest}
            onBackToWelcome={() => setCurrentScreen('welcome')}
          />
        )}

        {currentScreen === 'otp' && (
          <OtpScreen
            phoneNumber={auth.phone}
            profile={auth.profile}
            devCode={auth.devCode}
            onVerifySuccess={authHandlers.onVerified}
            onChangeNumber={() => setCurrentScreen(auth.profile ? 'signup' : 'login')}
            onBack={() => setCurrentScreen(auth.profile ? 'signup' : 'login')}
          />
        )}

        {currentScreen === 'signup' && (
          <SignUpScreen
            onOtpSent={authHandlers.onOtpSent}
            onNavigateToLogin={() => setCurrentScreen('login')}
            onBack={() => setCurrentScreen('login')}
          />
        )}

        {currentScreen === 'file-complaint' && (
          <FileComplaintScreen
            onBackToHome={() => setCurrentScreen('home')}
            onSubmitSuccess={addComplaint}
            onRequireLogin={authHandlers.onRequireLogin}
          />
        )}

        {currentScreen === 'home' && (
          <>
            <main className="mobile-screen-content">
              <Header onOpenNotifications={() => setActiveModal('notifications')} onOpenProfile={() => setActiveModal('profile')} />
              <ActionCards
                onFileComplaint={() => setCurrentScreen('file-complaint')}
                onTrackComplaint={() => setActiveModal('track')}
                onChatWithLoksha={() => setActiveModal('chat')}
              />
              <RecentComplaints
                onSelectComplaint={(item) => {
                  setSelectedComplaint(item);
                  setActiveModal('detail');
                }}
                onLogin={() => setCurrentScreen('login')}
              />
              <FloatingAIButton onClick={() => setActiveModal('chat')} />
            </main>

            <TrackComplaintModal isOpen={activeModal === 'track'} onClose={() => setActiveModal(null)} />
            <ChatModal isOpen={activeModal === 'chat'} onClose={() => setActiveModal(null)} />
            <ComplaintDetailModal
              item={activeModal === 'detail' ? selectedComplaint : null}
              onClose={() => {
                setActiveModal(null);
                setSelectedComplaint(null);
              }}
            />
            <NotificationDrawer isOpen={activeModal === 'notifications'} onClose={() => setActiveModal(null)} />
            <ProfileDrawer
              isOpen={activeModal === 'profile'}
              onClose={() => setActiveModal(null)}
              onLogin={() => setCurrentScreen('login')}
              onLoggedOut={() => setCurrentScreen('welcome')}
            />
          </>
        )}

        <div className="phone-home-indicator"></div>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AppStateProvider>
      <AppInner />
    </AppStateProvider>
  );
}
