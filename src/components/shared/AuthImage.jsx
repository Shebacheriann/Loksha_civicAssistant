import React, { useEffect, useState } from 'react';
import { API_URL } from '../../api/config';
import { getToken } from '../../api/token';

export default function AuthImage({ src, alt, className }) {
  const isLocalOrAbsolute =
    !src ||
    src.startsWith('data:') ||
    src.startsWith('blob:') ||
    src.startsWith('http://') ||
    src.startsWith('https://');

  const [objectUrl, setObjectUrl] = useState(isLocalOrAbsolute ? src : '');

  useEffect(() => {
    if (isLocalOrAbsolute) {
      setObjectUrl(src || '');
      return undefined;
    }

    let cancelled = false;
    let createdUrl = '';
    const token = getToken();
    const headers = token ? { Authorization: `Bearer ${token}` } : {};

    fetch(`${API_URL}${src}`, { headers })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      })
      .catch(() => {
        if (!cancelled) setObjectUrl('');
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [src, isLocalOrAbsolute]);

  if (!objectUrl) return null;
  return <img src={objectUrl} alt={alt} className={className} />;
}
