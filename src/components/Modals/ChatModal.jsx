import React, { useEffect, useRef, useState } from 'react';
import { X, Send, Sparkles, Bot, User, Minus, Maximize2, Loader2 } from 'lucide-react';
import { api } from '../../api';
import { useAppState } from '../../state/AppState';
import SimulatedTag from '../shared/SimulatedTag';

export default function ChatModal({ isOpen, onClose }) {
  const { user, isMock } = useAppState();
  const greeting = `Hello${user?.name ? ` ${user.name.split(' ')[0]}` : ''}! 👋 I'm Loksha. I can help you file a complaint, check its status, or explain how Loksha works.`;
  const [messages, setMessages] = useState([{ id: 1, role: 'assistant', content: greeting }]);
  const [input, setInput] = useState('');
  const [isMinimized, setIsMinimized] = useState(false);
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  if (!isOpen) return null;

  const handleSend = async (textToSend) => {
    const text = (textToSend || input).trim();
    if (!text || sending) return;
    const next = [...messages, { id: Date.now(), role: 'user', content: text }];
    setMessages(next);
    if (!textToSend) setInput('');
    setSending(true);
    try {
      const res = await api.chat(next.map(({ role, content }) => ({ role, content })));
      setMessages((prev) => [...prev, { id: Date.now() + 1, role: 'assistant', content: res.reply, simulated: res.simulated }]);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        { id: Date.now() + 1, role: 'assistant', content: error.message || 'Sorry, I could not reply just now.', error: true }
      ]);
    } finally {
      setSending(false);
    }
  };

  const renderMessage = (text) =>
    text.split('**').map((part, index) =>
      index % 2 === 1 ? <strong key={index}>{part}</strong> : <React.Fragment key={index}>{part}</React.Fragment>
    );

  const suggestions = ['How do I report a pothole?', 'Status of my latest complaint', 'What is a defect liability period?'];

  return (
    <div className="modal-backdrop chat-modal-backdrop" onClick={onClose}>
      <section
        className={`chat-assistant-panel ${isMinimized ? 'minimized' : ''}`}
        onClick={(event) => event.stopPropagation()}
        aria-label="Loksha Assistant"
      >
        <header className="chat-assistant-header">
          <div className="chat-assistant-identity">
            <div className="chat-avatar">
              <Sparkles size={18} />
            </div>
            <div>
              <h3>Loksha Assistant</h3>
              <span>
                <i className="chat-online-dot"></i> {isMock ? 'Demo replies' : 'Online'}
              </span>
            </div>
          </div>
          <div className="chat-header-actions">
            <button
              type="button"
              className="chat-control-btn"
              onClick={() => setIsMinimized((p) => !p)}
              aria-label={isMinimized ? 'Expand chat' : 'Minimize chat'}
            >
              {isMinimized ? <Maximize2 size={16} /> : <Minus size={17} />}
            </button>
            <button type="button" className="chat-control-btn" onClick={onClose} aria-label="Close chat">
              <X size={17} />
            </button>
          </div>
        </header>

        {isMinimized ? (
          <button type="button" className="chat-minimized-reopen" onClick={() => setIsMinimized(false)}>
            <Bot size={16} />
            <span>Open conversation</span>
          </button>
        ) : (
          <>
            <div className="chat-assistant-intro">
              <span className="chat-intro-icon"><Bot size={15} /></span>
              <span>Ask about filing a grievance, tracking a complaint, or how contractor liability checks work.</span>
            </div>

            <div className="chat-suggestions" aria-label="Suggested questions">
              {suggestions.map((s) => (
                <button type="button" key={s} onClick={() => handleSend(s)} className="chat-suggestion-chip">
                  {s}
                </button>
              ))}
            </div>

            <div className="chat-container" aria-live="polite">
              {messages.map((m) => (
                <div key={m.id} className={`chat-message-row ${m.role === 'assistant' ? 'bot' : 'user'}`}>
                  <div className="chat-message-avatar">{m.role === 'assistant' ? <Sparkles size={12} /> : <User size={12} />}</div>
                  <div className="chat-bubble">
                    {renderMessage(m.content)}
                    {m.simulated && (
                      <div style={{ marginTop: 6 }}>
                        <SimulatedTag show={Boolean(m?.simulated)} label="Demo reply" />
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {sending && (
                <div className="chat-message-row bot">
                  <div className="chat-message-avatar"><Sparkles size={12} /></div>
                  <div className="chat-bubble"><Loader2 size={14} className="lk-spin" /></div>
                </div>
              )}
              <div ref={endRef} />
            </div>

            <form
              className="chat-input-row"
              onSubmit={(event) => {
                event.preventDefault();
                handleSend();
              }}
            >
              <input
                type="text"
                className="form-input"
                placeholder="Ask Loksha…"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                aria-label="Message Loksha"
              />
              <button type="submit" className="chat-send-btn" aria-label="Send message" disabled={sending}>
                <Send size={17} />
              </button>
            </form>
          </>
        )}
      </section>
    </div>
  );
}
