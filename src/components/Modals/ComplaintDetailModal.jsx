import React from 'react';
import { X } from 'lucide-react';
import ComplaintDetails from '../shared/ComplaintDetails';

export default function ComplaintDetailModal({ item, onClose }) {
  if (!item) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="bottom-sheet-modal lk-sheet-scroll" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-drag-handle"></div>
        <div className="modal-header">
          <h3 className="modal-title">Complaint details</h3>
          <button className="close-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <ComplaintDetails complaint={item} compact />
        <button className="primary-btn" onClick={onClose} style={{ marginTop: 16 }}>
          Close
        </button>
      </div>
    </div>
  );
}
