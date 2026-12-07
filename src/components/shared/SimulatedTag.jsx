import React from 'react';
import { FlaskConical } from 'lucide-react';

// Marks any output that came from the simulator rather than a real model or
// real government data, as the paper (Section IX-A) says the prototype does.
export default function SimulatedTag({ show = true, label = 'Simulated', title }) {
  if (!show) return null;
  return (
    <span
      className="simulated-tag"
      title={title || 'Demo mode: this result is simulated, not produced by a trained model or real records.'}
    >
      <FlaskConical size={11} />
      {label}
    </span>
  );
}

export function DemoModeBanner({ show }) {
  if (!show) return null;
  return (
    <div className="demo-mode-banner" role="note">
      <FlaskConical size={13} />
      <span className="lk-banner-long">
        Demo mode: no backend connected. OTP, classification, ward lookup and statuses are simulated.
      </span>
      <span className="lk-banner-short">Demo mode: results are simulated</span>
    </div>
  );
}
