import React, { useEffect, useState } from 'react';
import { ChevronLeft, ArrowRight, ShieldCheck, AlertCircle, Loader2 } from 'lucide-react';
import OtpInput from './shared/OtpInput';
import SimulatedTag from './shared/SimulatedTag';
import { api } from '../api';

export function useOtpFlow({ phoneNumber, profile, initialDevCode, onVerified }) {
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState(initialDevCode);
  const [resendTimer, setResendTimer] = useState(30);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    if (resendTimer <= 0) return undefined;
    const t = setTimeout(() => setResendTimer((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendTimer]);

  const verify = async (event) => {
    event?.preventDefault();
    if (code.length !== 6) {
      setError('Enter all 6 digits.');
      return;
    }
    setError('');
    setVerifying(true);
    try {
      const user = await api.verifyOtp(phoneNumber, code);
      onVerified(user);
    } catch (err) {
      setError(err.message || 'That code did not work. Please try again.');
      setCode('');
    } finally {
      setVerifying(false);
    }
  };

  const resend = async () => {
    if (resendTimer > 0) return;
    setError('');
    try {
      const res = await api.sendOtp(phoneNumber, profile);
      setDevCode(res?.dev_code || null);
      setResendTimer(30);
      setToast('A new code has been sent.');
      setTimeout(() => setToast(''), 3000);
    } catch (err) {
      setError(err.message || 'Could not resend the code.');
    }
  };

  return { code, setCode, devCode, resendTimer, error, toast, verifying, verify, resend };
}

export default function OtpScreen({ phoneNumber, profile, devCode: initialDevCode, onVerifySuccess, onChangeNumber, onBack }) {
  const otp = useOtpFlow({ phoneNumber, profile, initialDevCode, onVerified: onVerifySuccess });

  return (
    <div className="otp-screen-container">
      <div className="otp-top-bar">
        <button className="back-btn" onClick={onBack} aria-label="Back">
          <ChevronLeft size={20} />
        </button>
      </div>

      <div className="otp-centered-container">
        <div className="otp-header-group">
          <div className="otp-badge-icon">
            <ShieldCheck size={24} color="#3B82F6" />
          </div>
          <h1 className="otp-main-title">Verify your number</h1>
          <p className="otp-subtitle">Enter the 6-digit code sent to your mobile number.</p>
          <div className="phone-number-chip">
            <span>+91 {phoneNumber}</span>
            <button className="change-num-inline-btn" onClick={onChangeNumber}>Change</button>
          </div>
        </div>

        {otp.devCode && (
          <div className="lk-dev-code">
            <SimulatedTag show label="Demo" /> No SMS is sent in demo mode. Use code <strong>{otp.devCode}</strong>
          </div>
        )}
        {otp.toast && <div className="otp-toast">{otp.toast}</div>}

        <form onSubmit={otp.verify} className="otp-form">
          <OtpInput value={otp.code} onChange={otp.setCode} disabled={otp.verifying} />

          {otp.error && (
            <div className="lk-inline-error" role="alert">
              <AlertCircle size={15} /> {otp.error}
            </div>
          )}

          <button
            type="submit"
            className={`primary-btn verify-btn ${otp.code.length === 6 ? 'active' : ''}`}
            disabled={otp.verifying}
          >
            {otp.verifying && <Loader2 size={18} className="lk-spin" />}
            <span>{otp.verifying ? 'Verifying…' : 'Verify & Continue'}</span>
            {!otp.verifying && <ArrowRight size={18} />}
          </button>
        </form>

        <div className="otp-footer-actions">
          <div className="resend-wrapper">
            <span className="resend-prompt">Didn't receive the code?</span>
            {otp.resendTimer <= 0 ? (
              <button className="resend-link-btn" onClick={otp.resend}>Resend OTP</button>
            ) : (
              <span className="resend-countdown">Resend in <strong>{otp.resendTimer}s</strong></span>
            )}
          </div>
          <button className="change-number-btn" onClick={onChangeNumber}>Change mobile number</button>
        </div>
      </div>
    </div>
  );
}
