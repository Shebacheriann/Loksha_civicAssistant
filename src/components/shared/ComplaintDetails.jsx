import React from 'react';
import {
  CheckCircle2,
  Circle,
  MapPin,
  Building2,
  Gauge,
  Tag,
  FileSearch,
  ShieldCheck,
  Clock3
} from 'lucide-react';
import SimulatedTag from './SimulatedTag';
import AuthImage from './AuthImage';
import {
  STATUS_FLOW,
  statusType,
  formatDateTime,
  relativeTime,
  wardLabel,
  officeLabel,
  citizenCanSeeLiability
} from '../../lib/complaints';

export function StatusPill({ status }) {
  return (
    <span className={`status-pill ${statusType(status)}`}>
      <span className="status-dot"></span> {status}
    </span>
  );
}

// Lifecycle timeline: Submitted -> Acknowledged -> Assigned -> In Progress -> Resolved -> Closed
export function StatusTimeline({ complaint }) {
  const events = complaint.timeline || [];
  const reachedIndex = STATUS_FLOW.indexOf(complaint.status);
  return (
    <ol className="lk-timeline">
      {STATUS_FLOW.map((step, index) => {
        const event = events.find((e) => e.status === step);
        const state = index < reachedIndex ? 'done' : index === reachedIndex ? 'current' : 'pending';
        return (
          <li key={step} className={`lk-timeline-step ${state}`}>
            <span className="lk-timeline-marker">
              {state === 'pending' ? <Circle size={14} /> : <CheckCircle2 size={14} />}
            </span>
            <div className="lk-timeline-body">
              <strong>{step}</strong>
              {event?.note && <span>{event.note}</span>}
              <small>{event ? formatDateTime(event.at) : state === 'pending' ? 'Pending' : ''}</small>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const TIER_COPY = {
  Verified: {
    title: 'Covered by a contractor guarantee',
    hint: 'Official records show this work is still inside its defect liability period. An inspection has been requested.'
  },
  Expired: {
    title: 'Contractor guarantee has ended',
    hint: 'Records show the defect liability period for this work has ended, so this is handled as a regular repair.'
  }
};

// Liability evidence card (Section V-F). Requests inspection; never asserts fault.
export function LiabilityCard({ liability }) {
  if (!citizenCanSeeLiability(liability)) return null;
  const copy = TIER_COPY[liability.tier];
  return (
    <section className={`lk-liability-card tier-${liability.tier.toLowerCase()}`}>
      <header>
        <span className="lk-liability-icon">
          {liability.tier === 'Verified' ? <ShieldCheck size={18} /> : <FileSearch size={18} />}
        </span>
        <div>
          <span className="lk-liability-eyebrow">
            Contract records · <b>{liability.tier}</b>
          </span>
          <h4>{copy.title}</h4>
        </div>
        <SimulatedTag show={Boolean(liability?.simulated)} />
      </header>
      <p className="lk-liability-statement">{liability.statement}</p>
      {liability.fields?.length > 0 && (
        <dl className="lk-liability-fields">
          {liability.fields.map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd>
                {f.value}
                {f.source && (
                  <small>
                    {f.source.document}
                    {f.source.page ? `, p. ${f.source.page}` : ''}
                    {f.source.level ? ` · Level ${f.source.level}` : ''}
                  </small>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="lk-liability-hint">{copy.hint} Any action on a contractor is decided by officials.</p>
    </section>
  );
}

// Everything a citizen sees about one grievance. Used by the mobile sheets
// and the desktop detail page so they never drift apart.
export default function ComplaintDetails({ complaint, compact = false }) {
  if (!complaint) return null;
  const photo = complaint.media?.find((m) => m.kind === 'photo');
  return (
    <div className={`lk-complaint-details ${compact ? 'compact' : ''}`}>
      <div className="lk-detail-topline">
        <span className="detail-id-badge">#{complaint.id}</span>
        <StatusPill status={complaint.status} />
        <SimulatedTag show={Boolean(complaint?.simulated)} label="Demo data" />
      </div>

      <h2 className="lk-detail-title">{complaint.title}</h2>
      <p className="lk-detail-desc">{complaint.description}</p>

      <div className="lk-detail-grid">
        <div>
          <span><Tag size={13} /> Category</span>
          <strong>
            {complaint.category}
            {complaint.category_confidence != null && (
              <em> · {Math.round(complaint.category_confidence * 100)}% confidence</em>
            )}
          </strong>
        </div>
        <div>
          <span><Clock3 size={13} /> Reported</span>
          <strong>{relativeTime(complaint.created_at)}</strong>
        </div>
        <div className="wide">
          <span><MapPin size={13} /> Location</span>
          <strong>{complaint.address || 'Location not provided'}</strong>
        </div>
        <div>
          <span><MapPin size={13} /> Ward / zone</span>
          <strong className={complaint.ward || complaint.zone ? '' : 'muted'}>{wardLabel(complaint)}</strong>
        </div>
        <div>
          <span><Building2 size={13} /> Responsible office</span>
          <strong className={complaint.office ? '' : 'muted'}>{officeLabel(complaint)}</strong>
        </div>
        {complaint.severity && (
          <div>
            <span><Gauge size={13} /> Severity</span>
            <strong className={`sev-${complaint.severity.level}`}>
              {complaint.severity.level} ({complaint.severity.score}/100)
            </strong>
          </div>
        )}
      </div>

      {complaint.nearby_reports > 0 && (
        <p className="lk-nearby-reports">
          {complaint.nearby_reports} other citizens reported this nearby · priority raised
        </p>
      )}

      {photo?.url && <AuthImage className="lk-detail-photo" src={photo.url} alt="Evidence attached to this complaint" />}

      <LiabilityCard liability={complaint.liability} />

      <h3 className="lk-detail-subhead">Progress</h3>
      <StatusTimeline complaint={complaint} />
    </div>
  );
}
