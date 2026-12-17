import React from 'react';
import { Printer } from 'lucide-react';
import AuthImage from './AuthImage';

export default function PreparedComplaintCard({
  title,
  office,
  description,
  originalText,
  address,
  ward,
  zone,
  grievanceId,
  date,
  photoUrl
}) {
  const showOriginal =
    Boolean(originalText && description) &&
    originalText.trim().toLowerCase() !== description.trim().toLowerCase();

  const wardZone = ward ? `Ward ${ward}${zone ? ` · ${zone}` : ''}` : zone || null;
  const locationText = [address || 'Location provided', wardZone].filter(Boolean).join(' · ');

  return (
    <section className="doc-section-card lk-prepared-letter" aria-label="Prepared complaint letter">
      <div className="lk-prepared-letter-head">
        <div>
          <span className="doc-section-label">Prepared complaint</span>
          <p className="doc-section-hint">Official grievance summary</p>
        </div>
        <button
          type="button"
          className="lk-print-btn lk-no-print"
          onClick={() => window.print()}
        >
          <Printer size={14} />
          <span>Download / Print</span>
        </button>
      </div>

      <dl className="lk-letter-grid">
        <div>
          <dt>To</dt>
          <dd>{office || 'Assigned after submission'}</dd>
        </div>
        <div>
          <dt>Subject</dt>
          <dd>{title}</dd>
        </div>
        <div>
          <dt>Description</dt>
          <dd>{description}</dd>
        </div>
        {showOriginal && (
          <div>
            <dt>Original (as spoken/typed)</dt>
            <dd>{originalText}</dd>
          </div>
        )}
        <div>
          <dt>Location</dt>
          <dd>{locationText}</dd>
        </div>
        {grievanceId && (
          <div>
            <dt>Grievance ID</dt>
            <dd>#{grievanceId}</dd>
          </div>
        )}
        {date && (
          <div>
            <dt>Date</dt>
            <dd>{date}</dd>
          </div>
        )}
        {photoUrl && (
          <div>
            <dt>Photo evidence</dt>
            <dd>
              <AuthImage className="lk-detail-photo" src={photoUrl} alt="Complaint evidence" />
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
