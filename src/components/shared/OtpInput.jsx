import React, { useEffect, useRef } from 'react';

// Six boxes that behave like one field: type or paste continuously, focus
// moves on its own, backspace goes back. Works with mobile numeric keyboards
// and SMS autofill (autocomplete="one-time-code").
export default function OtpInput({ value, onChange, length = 6, autoFocus = true, disabled = false }) {
  const refs = useRef([]);
  const digits = Array.from({ length }, (_, i) => value[i] || '');

  useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
  }, [autoFocus]);

  const setFrom = (index, raw) => {
    const clean = raw.replace(/\D/g, '');
    const next = [...digits];
    if (!clean) {
      next[index] = '';
      onChange(next.join(''));
      return;
    }
    clean
      .slice(0, length - index)
      .split('')
      .forEach((d, offset) => {
        next[index + offset] = d;
      });
    onChange(next.join(''));
    refs.current[Math.min(index + clean.length, length - 1)]?.focus();
  };

  const handleKeyDown = (index, event) => {
    if (event.key === 'Backspace' && !digits[index] && index > 0) {
      event.preventDefault();
      const next = [...digits];
      next[index - 1] = '';
      onChange(next.join(''));
      refs.current[index - 1]?.focus();
    } else if (event.key === 'ArrowLeft' && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (event.key === 'ArrowRight' && index < length - 1) {
      refs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (index, event) => {
    event.preventDefault();
    setFrom(index, event.clipboardData.getData('text'));
  };

  return (
    <div className="otp-boxes-row desktop-otp-boxes-row" role="group" aria-label="One-time password">
      {digits.map((digit, idx) => (
        <input
          key={idx}
          ref={(el) => {
            refs.current[idx] = el;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={length}
          className={`otp-digit-box ${digit ? 'filled' : ''}`}
          value={digit}
          disabled={disabled}
          aria-label={`Digit ${idx + 1}`}
          onChange={(e) => setFrom(idx, e.target.value.slice(digit ? 1 : 0) || e.target.value)}
          onKeyDown={(e) => handleKeyDown(idx, e)}
          onPaste={(e) => handlePaste(idx, e)}
          onFocus={(e) => e.target.select()}
          autoComplete={idx === 0 ? 'one-time-code' : 'off'}
        />
      ))}
    </div>
  );
}
