/**
 * scoringUtils.js
 * ─────────────────────────────────────────────────────────
 * Pure scoring & explanation helpers.
 * No side-effects. Every function is stateless.
 * ─────────────────────────────────────────────────────────
 */

'use strict';

const ScoringUtils = (() => {

  // ── WEIGHTS (must sum to 1.0) ──────────────────────────
  const WEIGHTS = {
    budget       : 0.30,   // highest – budget is the #1 constraint
    carType      : 0.20,
    seats        : 0.15,
    rating       : 0.15,
    transmission : 0.10,
    fuel         : 0.10,
  };

  // ── NORMALISE a value into [0, 1] ─────────────────────
  function normalise(value, min, max) {
    if (max === min) return 1;
    return Math.min(1, Math.max(0, (value - min) / (max - min)));
  }

  // ── BUDGET SCORE ───────────────────────────────────────
  // Full score if inside range.
  // Graceful decay up to 25 % over budget.
  // Hard zero if > 25 % over budget.
  function budgetScore(price, minBudget, maxBudget) {
    if (minBudget === 0 && maxBudget === 0) return 1;          // no filter set
    if (price >= minBudget && price <= maxBudget) return 1;
    if (price < minBudget) {
      // slightly under budget – still good, small penalty
      const underRatio = (minBudget - price) / minBudget;
      return Math.max(0, 1 - underRatio * 0.5);
    }
    // over budget – linear decay
    const overRatio = (price - maxBudget) / maxBudget;
    if (overRatio > 0.25) return 0;
    return 1 - (overRatio / 0.25);
  }

  // ── SEAT SCORE ─────────────────────────────────────────
  // Exact or more seats = full score.
  // One seat short = partial credit.
  // More than 2 seats short = zero.
  function seatScore(carSeats, requiredSeats) {
    if (!requiredSeats || requiredSeats <= 0) return 1;
    if (carSeats >= requiredSeats) return 1;
    const shortfall = requiredSeats - carSeats;
    if (shortfall > 2) return 0;
    return 1 - (shortfall / 2) * 0.5;
  }

  // ── EXACT MATCH SCORE (type / transmission / fuel) ────
  function exactMatchScore(carValue, filterValue) {
    if (!filterValue || filterValue === '') return 0.7;  // no preference → neutral
    return carValue === filterValue ? 1 : 0;
  }

  // ── RATING SCORE ───────────────────────────────────────
  // Normalise 1–5 star rating into [0, 1]
  function ratingScore(rating) {
    return normalise(rating, 1, 5);
  }

  // ── POPULARITY BOOST ───────────────────────────────────
  // Booking count → small [0, 0.15] additive boost
  function popularityBoost(bookingCount, maxBookings) {
    if (!maxBookings || maxBookings === 0) return 0;
    return normalise(bookingCount, 0, maxBookings) * 0.15;
  }

  // ── BEHAVIOUR BOOST ────────────────────────────────────
  // User's personal interaction score → [0, 0.10] additive
  function behaviourBoost(interactionScore, maxInteraction) {
    if (!maxInteraction || maxInteraction === 0) return 0;
    return normalise(interactionScore, 0, maxInteraction) * 0.10;
  }

  // ── MASTER SCORE ───────────────────────────────────────
  /**
   * Returns a final score in [0, 1] for a single car
   * given a set of user preferences and contextual signals.
   *
   * @param {Object} car          - car object from CARS dataset
   * @param {Object} prefs        - user search preferences
   * @param {Object} signals      - { bookingCount, maxBookings, interactionScore, maxInteraction }
   * @returns {Object}            - { score, breakdown }
   */
  function computeScore(car, prefs, signals = {}) {
    const bs   = budgetScore(car.price, prefs.minBudget || 0, prefs.maxBudget || 999999);
    const ts   = exactMatchScore(car.type,  prefs.carType);
    const ss   = seatScore(car.seats, prefs.seats || 1);
    const rs   = ratingScore(car.rating);
    const trns = exactMatchScore(car.trans, prefs.transmission);
    const fs   = exactMatchScore(car.fuel,  prefs.fuel);

    const weightedBase =
      bs   * WEIGHTS.budget       +
      ts   * WEIGHTS.carType      +
      ss   * WEIGHTS.seats        +
      rs   * WEIGHTS.rating       +
      trns * WEIGHTS.transmission +
      fs   * WEIGHTS.fuel;

    const popBoost  = popularityBoost(signals.bookingCount  || 0, signals.maxBookings    || 1);
    const behBoost  = behaviourBoost(signals.interactionScore || 0, signals.maxInteraction || 1);

    const finalScore = Math.min(1, weightedBase + popBoost + behBoost);

    return {
      score: Math.round(finalScore * 1000) / 1000,
      breakdown: { bs, ts, ss, rs, trns, fs, popBoost, behBoost, weightedBase },
    };
  }

  // ── EXPLANATION GENERATOR ──────────────────────────────
  /**
   * Returns an array of human-readable reason strings
   * for why a car was recommended.
   *
   * @param {Object} car
   * @param {Object} prefs
   * @param {Object} breakdown  - from computeScore()
   * @param {number} bookingCount
   * @returns {string[]}
   */
  function generateReasons(car, prefs, breakdown, bookingCount = 0) {
    const reasons = [];

    // Budget
    if (breakdown.bs === 1) {
      if (prefs.minBudget > 0 || prefs.maxBudget < 999999) {
        reasons.push('Fits your budget perfectly');
      }
    } else if (breakdown.bs >= 0.75) {
      reasons.push('Slightly above budget but great value');
    }

    // Car type
    if (prefs.carType && car.type === prefs.carType) {
      reasons.push(`Matches your preferred ${car.type} type`);
    }

    // Seats
    if (prefs.seats && prefs.seats > 1) {
      if (car.seats >= prefs.seats) {
        reasons.push(`Fits ${car.seats} passengers comfortably`);
      }
    }

    // Transmission
    if (prefs.transmission && car.trans === prefs.transmission) {
      reasons.push(`${car.trans} transmission as preferred`);
    }

    // Fuel
    if (prefs.fuel && car.fuel === prefs.fuel) {
      reasons.push(`${car.fuel} engine as requested`);
    }

    // High rating
    if (car.rating >= 4.7) {
      reasons.push(`Top-rated at ${car.rating} stars`);
    } else if (car.rating >= 4.4) {
      reasons.push(`Highly rated by renters (${car.rating}★)`);
    }

    // Popularity
    if (bookingCount >= 3) {
      reasons.push('Popular choice among renters');
    }

    // Hybrid fuel bonus
    if (car.fuel === 'Hybrid') {
      reasons.push('Fuel-efficient hybrid engine');
    }

    // Fallback if nothing triggered
    if (reasons.length === 0) {
      reasons.push('Good overall match for your needs');
    }

    return reasons.slice(0, 3); // max 3 reasons per card
  }

  // ── BADGE LOGIC ────────────────────────────────────────
  /**
   * Decides which badge (if any) to show on a card.
   * Returns one of: 'best_match' | 'popular' | 'top_rated' | 'budget_pick' | null
   */
  function getBadge(car, score, rank, bookingCount, prefs) {
    if (rank === 0) return 'best_match';
    if (bookingCount >= 3) return 'popular';
    if (car.rating >= 4.8) return 'top_rated';
    const withinBudget = car.price >= (prefs.minBudget || 0) && car.price <= (prefs.maxBudget || 999999);
    if (withinBudget && car.price <= (prefs.maxBudget || 999999) * 0.70) return 'budget_pick';
    return null;
  }

  // ── SCORE LABEL ────────────────────────────────────────
  function scoreLabel(score) {
    if (score >= 0.88) return 'Excellent match';
    if (score >= 0.72) return 'Great match';
    if (score >= 0.55) return 'Good match';
    return 'Partial match';
  }

  // ── PUBLIC API ─────────────────────────────────────────
  return {
    computeScore,
    generateReasons,
    getBadge,
    scoreLabel,
    WEIGHTS,
  };

})();

// CommonJS export shim (works in browser too)
if (typeof module !== 'undefined') module.exports = ScoringUtils;
