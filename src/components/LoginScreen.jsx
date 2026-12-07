import React, { useState } from 'react';
import { ArrowRight, Phone, ChevronLeft, AlertCircle, Loader2 } from 'lucide-react';
import { api } from '../api';

export const isValidIndianMobile = (phone) => /^[6-9]\d{9}$/.test(phone);

export default function LoginScreen({ onOtpSent, onNavigateToSignUp, onSkipGuest, onBackToWelcome }) {
  const [phoneNumber, setPhoneNumber] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isValidIndianMobile(phoneNumber)) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }
    setError('');
    setSending(true);
    try {
      const res = await api.sendOtp(phoneNumber);
      onOtpSent(phoneNumber, res?.dev_code || null);
    } catch (err) {
      setError(err.message || 'Could not send the code. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="login-screen-container">
      <div className="login-top-bar">
        <button className="back-btn" onClick={onBackToWelcome} aria-label="Back to welcome">
          <ChevronLeft size={20} />
        </button>
      </div>

      <div className="login-centered-container">
        <div className="login-header-group">
          <span className="login-badge">Citizen Login</span>
          <h2 className="login-title">Welcome to Loksha 👋</h2>
          <p className="login-subtitle">Enter your mobile number to report and track civic issues in Chennai.</p>
        </div>

        <form onSubmit={handleSubmit} className="login-form" noValidate>
          <div className="form-group">
            <label className="form-label" htmlFor="login-phone">Mobile Number</label>
            <div className="input-icon-wrapper phone-wrapper">
              <Phone size={18} className="input-icon" />
              <span className="country-code">+91</span>
              <input
                id="login-phone"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                className="form-input phone-input"
                placeholder="10-digit mobile number"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                maxLength={10}
                required
              />
            </div>
          </div>

          {error && (
            <div className="lk-inline-error" role="alert">
              <AlertCircle size={15} /> {error}
            </div>
          )}

          <button type="submit" className="primary-btn login-btn" disabled={sending}>
            {sending ? <Loader2 size={18} className="lk-spin" /> : null}
            <span>{sending ? 'Sending code…' : 'Get Verification Code'}</span>
            {!sending && <ArrowRight size={18} />}
          </button>
        </form>

        <div className="login-footer">
          <div className="resend-wrapper" style={{ justifyContent: 'center', marginBottom: '10px' }}>
            <span>New to Loksha?</span>
            <button className="resend-link-btn" onClick={onNavigateToSignUp}>Sign up</button>
          </div>
          <button className="guest-link-btn" onClick={onSkipGuest}>Skip & Explore as Guest</button>
        </div>
      </div>
    </div>
  );
}
