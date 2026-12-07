import React, { useState } from 'react';
import { ArrowRight, User, Phone, Mail, ChevronLeft, AlertCircle, Loader2 } from 'lucide-react';
import { api } from '../api';
import { isValidIndianMobile } from './LoginScreen';

export function useSignupForm(onOtpSent) {
  const [form, setForm] = useState({ name: '', phone: '', email: '' });
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  const update = (key) => (e) => {
    const value = key === 'phone' ? e.target.value.replace(/\D/g, '').slice(0, 10) : e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (form.name.trim().length < 2) return setError('Enter your full name.');
    if (!isValidIndianMobile(form.phone)) return setError('Enter a valid 10-digit mobile number.');
    if (form.email && !/^\S+@\S+\.\S+$/.test(form.email)) return setError('Enter a valid email or leave it empty.');
    setError('');
    setSending(true);
    try {
      const profile = { name: form.name.trim(), email: form.email.trim() || null };
      const res = await api.sendOtp(form.phone, profile);
      onOtpSent(form.phone, res?.dev_code || null, profile);
    } catch (err) {
      setError(err.message || 'Could not send the code. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return { form, update, error, sending, submit };
}

export default function SignUpScreen({ onOtpSent, onNavigateToLogin, onBack }) {
  const { form, update, error, sending, submit } = useSignupForm(onOtpSent);

  return (
    <div className="signup-screen-container">
      <div className="signup-top-bar">
        <button className="back-btn" onClick={onBack} aria-label="Back">
          <ChevronLeft size={20} />
        </button>
      </div>

      <div className="signup-centered-container">
        <div className="signup-header-group">
          <span className="login-badge">New Citizen</span>
          <h1 className="signup-main-title">Create your Loksha account</h1>
          <p className="signup-subtitle">Join Loksha to report and track civic issues.</p>
        </div>

        <form onSubmit={submit} className="signup-form" noValidate>
          <div className="form-group">
            <label className="form-label" htmlFor="su-name">Full Name</label>
            <div className="input-icon-wrapper">
              <User size={18} className="input-icon" />
              <input id="su-name" type="text" autoComplete="name" className="form-input signup-input" placeholder="Enter your full name" value={form.name} onChange={update('name')} required />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="su-phone">Mobile Number</label>
            <div className="input-icon-wrapper phone-wrapper">
              <Phone size={18} className="input-icon" />
              <span className="country-code">+91</span>
              <input id="su-phone" type="tel" inputMode="numeric" autoComplete="tel-national" className="form-input phone-input" placeholder="10-digit mobile number" value={form.phone} onChange={update('phone')} maxLength={10} required />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="su-email">Email (Optional)</label>
            <div className="input-icon-wrapper">
              <Mail size={18} className="input-icon" />
              <input id="su-email" type="email" autoComplete="email" className="form-input signup-input" placeholder="name@example.com" value={form.email} onChange={update('email')} />
            </div>
          </div>

          {error && (
            <div className="lk-inline-error" role="alert">
              <AlertCircle size={15} /> {error}
            </div>
          )}

          <button type="submit" className="primary-btn signup-btn" disabled={sending}>
            {sending && <Loader2 size={18} className="lk-spin" />}
            <span>{sending ? 'Sending code…' : 'Create Account'}</span>
            {!sending && <ArrowRight size={18} />}
          </button>
        </form>

        <div className="signup-footer">
          <span className="footer-prompt">Already have an account?</span>
          <button className="login-link-btn" onClick={onNavigateToLogin}>Log in</button>
        </div>
      </div>
    </div>
  );
}
