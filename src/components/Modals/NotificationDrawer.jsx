import React, { useEffect, useState } from 'react';
import { X, Bell } from 'lucide-react';
import { api } from '../../api';
import { useAppState } from '../../state/AppState';
import { relativeTime } from '../../lib/complaints';
import SimulatedTag from '../shared/SimulatedTag';

export default function NotificationDrawer({ isOpen, onClose }) {
  const { isLoggedIn, complaints } = useAppState();
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen || !isLoggedIn) return;
    setError('');
    api
      .listNotifications()
      .then((list) => setItems(Array.isArray(list) ? list : []))
      .catch((e) => setError(e.message || 'Could not load notifications.'));
  }, [isOpen, isLoggedIn, complaints]);

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="bottom-sheet-modal lk-sheet-scroll" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-drag-handle"></div>
        <div className="modal-header">
          <h3 className="modal-title">Notifications</h3>
          <button className="close-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {!isLoggedIn && <div className="lk-empty-card">Log in to get updates on your complaints.</div>}
          {error && <div className="lk-empty-card">{error}</div>}
          {isLoggedIn && !error && items.length === 0 && <div className="lk-empty-card">No notifications yet</div>}
          {items.map((n, i) => (
            <div key={n.id} className={`lk-notification ${i === 0 ? 'unread' : ''}`}>
              <Bell size={18} />
              <div>
                <h4>
                  {n.title} <SimulatedTag show={Boolean(n?.simulated)} label="Demo" />
                </h4>
                {n.body && <p>{n.body}</p>}
                <span>{relativeTime(n.at)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
