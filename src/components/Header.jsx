import React from 'react';
import { Bell } from 'lucide-react';
import { useAppState } from '../state/AppState';
import { initials } from '../lib/complaints';

export default function Header({ onOpenNotifications, onOpenProfile }) {
  const { user } = useAppState();
  const firstName = user?.name ? user.name.split(' ')[0] : user ? '' : 'Guest';

  return (
    <header className="top-header">
      <div className="profile-greeting-group">
        <button className="profile-avatar-btn" onClick={onOpenProfile} title="Open profile" aria-label="Profile menu">
          {initials(user?.name, user ? 'C' : 'G')}
        </button>
        <div className="greeting-text-group">
          <h1 className="greeting-title">Hi{firstName ? `, ${firstName}` : ''} 👋</h1>
        </div>
      </div>

      <div className="header-right-actions">
        <button className="icon-btn" onClick={onOpenNotifications} title="Notifications" aria-label="Notifications">
          <Bell size={20} />
          {user && <span className="unread-badge"></span>}
        </button>
      </div>
    </header>
  );
}
