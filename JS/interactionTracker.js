/**
 * interactionTracker.js
 * ─────────────────────────────────────────────────────────
 * Lightweight interaction tracking system.
 * Stores events in localStorage so they survive page refresh.
 *
 * Event schema:
 *   { user_id, car_id, action_type, timestamp, metadata }
 *
 * action_type values:
 *   'view'    – card became visible
 *   'click'   – user clicked/opened modal
 *   'search'  – user triggered a search
 *   'booking' – user confirmed a rental
 *   'rating'  – user submitted a star rating
 * ─────────────────────────────────────────────────────────
 */

'use strict';

const InteractionTracker = (() => {

  const STORAGE_KEY  = 'hw_interactions';
  const MAX_EVENTS   = 500;   // cap to avoid bloating localStorage

  // ── INTERNAL HELPERS ───────────────────────────────────

  function loadAll() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    } catch (_) {
      return [];
    }
  }

  function saveAll(events) {
    try {
      // Keep only the most recent MAX_EVENTS
      const trimmed = events.slice(-MAX_EVENTS);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    } catch (_) {
      // localStorage full or unavailable — fail silently
    }
  }

  // ── RECORD AN EVENT ────────────────────────────────────
  /**
   * @param {string|number} userId
   * @param {number}        carId
   * @param {string}        actionType  – 'view' | 'click' | 'booking' | 'rating' | 'search'
   * @param {Object}        metadata    – optional extra data
   */
  function record(userId, carId, actionType, metadata = {}) {
    if (!userId || !carId || !actionType) return;

    const event = {
      user_id    : String(userId),
      car_id     : Number(carId),
      action_type: actionType,
      timestamp  : Date.now(),
      ...metadata,
    };

    const events = loadAll();
    events.push(event);
    saveAll(events);
  }

  // ── CONVENIENCE METHODS ────────────────────────────────
  const view    = (uid, cid)            => record(uid, cid, 'view');
  const click   = (uid, cid)            => record(uid, cid, 'click');
  const booking = (uid, cid, cost)      => record(uid, cid, 'booking', { cost });
  const rating  = (uid, cid, stars)     => record(uid, cid, 'rating',  { stars });
  const search  = (uid, prefs)          => record(uid, 0,   'search',  { prefs });

  // ── QUERIES ────────────────────────────────────────────

  /** All events for a specific user */
  function forUser(userId) {
    return loadAll().filter(e => e.user_id === String(userId));
  }

  /** All events for a specific car */
  function forCar(carId) {
    return loadAll().filter(e => e.car_id === Number(carId));
  }

  /** Booking count per car → { carId: count } */
  function bookingCounts() {
    const counts = {};
    loadAll()
      .filter(e => e.action_type === 'booking')
      .forEach(e => {
        counts[e.car_id] = (counts[e.car_id] || 0) + 1;
      });
    return counts;
  }

  /**
   * Per-car interaction score for a specific user.
   * Weights: booking(5) > click(2) > view(1) > rating(3)
   * Returns { carId: score }
   */
  function userInteractionScores(userId) {
    const WEIGHTS = { booking: 5, click: 2, view: 1, rating: 3, search: 0 };
    const scores = {};
    forUser(userId).forEach(e => {
      if (!e.car_id) return;
      scores[e.car_id] = (scores[e.car_id] || 0) + (WEIGHTS[e.action_type] || 0);
    });
    return scores;
  }

  /**
   * Returns carIds this user has interacted with, ordered by score desc
   */
  function topCarsForUser(userId, limit = 5) {
    const scores = userInteractionScores(userId);
    return Object.entries(scores)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([carId]) => Number(carId));
  }

  /**
   * Cars this user has booked (to exclude from "also liked" suggestions)
   */
  function bookedCarIds(userId) {
    return forUser(userId)
      .filter(e => e.action_type === 'booking')
      .map(e => e.car_id);
  }

  /**
   * Global popularity map: carId → total weighted interaction score
   */
  function globalPopularity() {
    const WEIGHTS = { booking: 5, click: 2, view: 1, rating: 3 };
    const scores = {};
    loadAll().forEach(e => {
      if (!e.car_id) return;
      scores[e.car_id] = (scores[e.car_id] || 0) + (WEIGHTS[e.action_type] || 0);
    });
    return scores;
  }

  /**
   * Users who also booked a given car (for collaborative filtering)
   */
  function usersWhoBooked(carId) {
    return [...new Set(
      loadAll()
        .filter(e => e.car_id === Number(carId) && e.action_type === 'booking')
        .map(e => e.user_id)
    )];
  }

  /**
   * What other cars did users who booked `carId` also book?
   * Returns { carId: sharedUserCount }
   */
  function alsoBookedWith(carId) {
    const users  = usersWhoBooked(carId);
    const counts = {};
    loadAll()
      .filter(e => users.includes(e.user_id) && e.action_type === 'booking' && e.car_id !== Number(carId))
      .forEach(e => {
        counts[e.car_id] = (counts[e.car_id] || 0) + 1;
      });
    return counts;
  }

  /** Clear all interactions (admin / debug use) */
  function clearAll() {
    localStorage.removeItem(STORAGE_KEY);
  }

  /** Export raw events (for admin dashboard) */
  function exportAll() {
    return loadAll();
  }

  // ── PUBLIC API ─────────────────────────────────────────
  return {
    record,
    view, click, booking, rating, search,
    forUser, forCar,
    bookingCounts,
    userInteractionScores,
    topCarsForUser,
    bookedCarIds,
    globalPopularity,
    usersWhoBooked,
    alsoBookedWith,
    clearAll,
    exportAll,
  };

})();

if (typeof module !== 'undefined') module.exports = InteractionTracker;
