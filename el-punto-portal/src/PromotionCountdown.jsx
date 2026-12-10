import React, { useSyncExternalStore } from 'react';
import { formatPromotionTimeRemaining } from './lib/promotions.js';

const listeners = new Set();
let clockTime = Date.now();
let interval;

function subscribe(listener) {
  if (listeners.size === 0) {
    clockTime = Date.now();
    interval = setInterval(() => {
      clockTime = Date.now();
      listeners.forEach((notify) => notify());
    }, 1000);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) clearInterval(interval);
  };
}

const readClock = () => clockTime;

export default function PromotionCountdown({ endsAt }) {
  const now = useSyncExternalStore(subscribe, readClock, readClock);
  const label = formatPromotionTimeRemaining(endsAt, now);
  if (!label) return null;

  return (
    <span className="product-promotion__countdown" role="timer">
      Termina en <strong>{label}</strong>
    </span>
  );
}
