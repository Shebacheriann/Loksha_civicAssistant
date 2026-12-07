import React, { useState } from 'react';
import { X, Search } from 'lucide-react';
import ComplaintDetails, { StatusPill } from '../shared/ComplaintDetails';
import { useAppState } from '../../state/AppState';
import { relativeTime } from '../../lib/complaints';

export default function TrackComplaintModal({ isOpen, onClose }) {
  const { complaints, isLoggedIn } = useAppState();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedItem, setSelectedItem] = useState(null);

  if (!isOpen) return null;

  const q = searchQuery.toLowerCase();
  const filtered = complaints.filter(
    (c) => c.title.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) || c.category.toLowerCase().includes(q)
  );

  const close = () => {
    setSelectedItem(null);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="bottom-sheet-modal lk-sheet-scroll" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-drag-handle"></div>
        <div className="modal-header">
          <h3 className="modal-title">Track Your Complaints</h3>
          <button className="close-btn" onClick={close} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {selectedItem ? (
          <div>
            <button className="lk-text-btn" onClick={() => setSelectedItem(null)}>
              ← Back to list
            </button>
            <ComplaintDetails complaint={selectedItem} compact />
          </div>
        ) : (
          <>
            <div className="form-group" style={{ marginBottom: '16px' }}>
              <div style={{ position: 'relative' }}>
                <Search size={16} style={{ position: 'absolute', left: '12px', top: '14px', color: '#94A3B8' }} />
                <input
                  type="text"
                  className="form-input"
                  style={{ paddingLeft: '38px' }}
                  placeholder="Search by grievance ID, title or category…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {!isLoggedIn && <div className="lk-empty-card">Log in to track your complaints.</div>}
              {isLoggedIn && filtered.length === 0 && <div className="lk-empty-card">No complaints match your search.</div>}
              {filtered.map((item) => (
                <div key={item.id} className="complaint-card" onClick={() => setSelectedItem(item)} role="button" tabIndex={0}>
                  <div className="complaint-card-top">
                    <div className="complaint-info">
                      <span style={{ fontSize: '11px', color: '#94A3B8', fontWeight: '600' }}>
                        #{item.id} · {relativeTime(item.created_at)}
                      </span>
                      <h4 className="complaint-title">{item.title}</h4>
                    </div>
                    <StatusPill status={item.status} />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
