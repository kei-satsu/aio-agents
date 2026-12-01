import { useCallback, useEffect, useRef, useState } from 'react';

const NOTICE_DURATION_MS = 4_000;

export function useTransientNotice(): [string, (message: string) => void] {
  const [notice, setNotice] = useState('');
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showNotice = useCallback((message: string) => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    setNotice(message);

    if (message) {
      timeoutRef.current = setTimeout(() => {
        setNotice('');
        timeoutRef.current = null;
      }, NOTICE_DURATION_MS);
    }
  }, []);

  useEffect(() => () => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
  }, []);

  return [notice, showNotice];
}
