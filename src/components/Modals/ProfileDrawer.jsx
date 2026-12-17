import React from 'react';
import { X, Phone, Mail, ShieldCheck, LogOut, LogIn } from 'lucide-react';
import { useAppState } from '../../state/AppState';
import { initials } from '../../lib/complaints';
import SimulatedTag from '../shared/SimulatedTag';

export default function ProfileDrawer({ isOpen, onClose, onLogin, onLoggedOut }) {
  const { user, logout } = useAppState();
  if (!isOpen) return null;

  const handleLogout = async () => {
    await logout();
    onClose();
    onLoggedOut?.();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="bottom-sheet-modal" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-drag-handle"></div>
        <div className="modal-header">
          <h3 className="modal-title">Citizen Profile</h3>
          <button className="close-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {user ? (
          <>
            <div className="lk-profile-head">
              <div className="lk-profile-avatar">{initials(user.name)}</div>
              <h4>{user.name || 'Citizen'}</h4>
              <SimulatedTag show={Boolean(user?.simulated)} label="Demo account" />
            </div>
            <div className="lk-profile-rows">
              <div>
                <Phone size={18} />
                <span>+91 {user.phone?.replace(/(\d{5})(\d{5})/, '$1 $2')}</span>
              </div>
              {user.email && (
                <div>
                  <Mail size={18} />
                  <span>{user.email}</span>
                </div>
              )}
              <div>
                <ShieldCheck size={18} color="#10B981" />
                <span>Mobile number verified by OTP</span>
              </div>
            </div>
            <button className="primary-btn lk-btn-muted" onClick={handleLogout}>
              <LogOut size={16} /> Log out
            </button>
          </>
        ) : (
          <>
            <div className="lk-profile-head">
              <div className="lk-profile-avatar">G</div>
              <h4>Guest</h4>
              <p>Log in with your mobile number to file and track complaints.</p>
            </div>
            <button
              className="primary-btn"
              onClick={() => {
                onClose();
                onLogin?.();
              }}
            >
              <LogIn size={16} /> Log in
            </button>
          </>
        )}
      </div>
    </div>
  );
}
