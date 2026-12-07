import React from 'react';
import { useAppState } from '../state/AppState';
import { StatusPill } from './shared/ComplaintDetails';
import SimulatedTag from './shared/SimulatedTag';
import { relativeTime } from '../lib/complaints';

export default function RecentComplaints({ onSelectComplaint, onLogin }) {
  const { complaints, complaintsLoading, complaintsError, isLoggedIn, refreshComplaints } = useAppState();

  return (
    <section className="recent-section">
      <div className="recent-header">
        <h3 className="recent-section-title">Recent Complaints</h3>
      </div>

      <div className="recent-cards-list">
        {!isLoggedIn && (
          <div className="lk-empty-card">
            <p>Log in to see the complaints you have filed.</p>
            {onLogin && <button className="resend-link-btn" onClick={onLogin}>Log in</button>}
          </div>
        )}
        {isLoggedIn && complaintsLoading && complaints.length === 0 && <div className="lk-empty-card">Loading…</div>}
        {isLoggedIn && complaintsError && (
          <div className="lk-empty-card">
            <p>{complaintsError}</p>
            <button className="resend-link-btn" onClick={refreshComplaints}>Retry</button>
          </div>
        )}
        {isLoggedIn && !complaintsLoading && !complaintsError && complaints.length === 0 && (
          <div className="lk-empty-card">No complaints yet. Tap “File a Complaint” to report one.</div>
        )}

        {complaints.slice(0, 3).map((item) => (
          <div
            key={item.id}
            className="complaint-card"
            onClick={() => onSelectComplaint(item)}
            onKeyDown={(e) => e.key === 'Enter' && onSelectComplaint(item)}
            role="button"
            tabIndex={0}
          >
            <div className="complaint-card-top">
              <div className="complaint-info">
                <h4 className="complaint-title">{item.title}</h4>
                <div className="complaint-meta">
                  <span>#{item.id}</span>
                  <span className="complaint-meta-dot"></span>
                  <span>{relativeTime(item.created_at)}</span>
                  {item.simulated && <SimulatedTag label="Demo" />}
                </div>
              </div>
              <StatusPill status={item.status} />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
