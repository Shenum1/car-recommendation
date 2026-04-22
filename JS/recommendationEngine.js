/**
 * recommendationEngine.js
 * ─────────────────────────────────────────────────────────
 * Hybrid recommendation engine combining:
 *   1. Content-based scoring   (user preferences vs car attributes)
 *   2. Popularity scoring      (globally booked/viewed cars)
 *   3. User behaviour scoring  (personal interaction history)
 *   4. Collaborative filtering (users-who-booked-this-also-liked)
 *
 * Dependencies (must be loaded first):
 *   - scoringUtils.js
 *   - interactionTracker.js
 * ─────────────────────────────────────────────────────────
 */

'use strict';

const RecommendationEngine = (() => {

  // ── BLEND WEIGHTS ─────────────────────────────────────
  // How much each signal contributes to the final ranking
  const SIGNAL_WEIGHTS = {
    content      : 0.55,   // preference match
    popularity   : 0.20,   // global booking/view popularity
    behaviour    : 0.15,   // this user's personal history
    collaborative: 0.10,   // "also liked" from similar users
  };

  // ── COLLABORATIVE FILTERING ────────────────────────────
  /**
   * For each car, compute a collaborative score based on
   * how many users who interacted with the user's top cars
   * also interacted with this car.
   *
   * @param {number[]} userTopCarIds  – cars the current user likes
   * @param {number[]} allCarIds      – full car catalogue IDs
   * @returns {Object}                – { carId: normalised score [0,1] }
   */
  function computeCollaborativeScores(userTopCarIds, allCarIds) {
    if (!userTopCarIds || userTopCarIds.length === 0) {
      return {};
    }

    const rawScores = {};

    userTopCarIds.forEach(likedCarId => {
      const alsoBooked = InteractionTracker.alsoBookedWith(likedCarId);
      Object.entries(alsoBooked).forEach(([carId, count]) => {
        rawScores[carId] = (rawScores[carId] || 0) + count;
      });
    });

    const maxScore = Math.max(...Object.values(rawScores), 1);
    const normalised = {};
    Object.entries(rawScores).forEach(([carId, score]) => {
      normalised[carId] = score / maxScore;
    });

    return normalised;
  }

  // ── POPULARITY NORMALISATION ───────────────────────────
  function normalisePopularity(popularityMap) {
    const values = Object.values(popularityMap);
    const max    = Math.max(...values, 1);
    const result = {};
    Object.entries(popularityMap).forEach(([id, score]) => {
      result[id] = score / max;
    });
    return result;
  }

  // ── BEHAVIOUR NORMALISATION ────────────────────────────
  function normaliseBehaviour(behaviorMap) {
    const values = Object.values(behaviorMap);
    const max    = Math.max(...values, 1);
    const result = {};
    Object.entries(behaviorMap).forEach(([id, score]) => {
      result[id] = score / max;
    });
    return result;
  }

  // ── SORT OVERRIDE ──────────────────────────────────────
  function applySortOverride(cars, sortMode) {
    const sorted = [...cars];
    switch (sortMode) {
      case 'price_asc':   return sorted.sort((a,b) => a.price - b.price);
      case 'price_desc':  return sorted.sort((a,b) => b.price - a.price);
      case 'seats':       return sorted.sort((a,b) => b.seats - a.seats);
      case 'rating':      return sorted.sort((a,b) => b.rating - a.rating);
      case 'popular':     return sorted.sort((a,b) => (b._signals?.bookingCount||0) - (a._signals?.bookingCount||0));
      default:            return sorted; // 'score' – already sorted by engine
    }
  }

  // ── MAIN RECOMMEND FUNCTION ────────────────────────────
  /**
   * Core recommendation entry point.
   *
   * @param {Object[]} cars       - full car catalogue (CARS array)
   * @param {Object}   prefs      - user search preferences:
   *                                { minBudget, maxBudget, carType, seats,
   *                                  transmission, fuel, sortMode }
   * @param {string|number} userId - current user ID (or null for guest)
   * @returns {Object[]}           - ranked cars with added fields:
   *                                 _score, _scoreLabel, _badge,
   *                                 _reasons, _signals
   */
  function recommend(cars, prefs, userId = null) {

    // ── 1. Gather contextual signals ──────────────────────
    const bookingCountMap   = InteractionTracker.bookingCounts();
    const popularityRaw     = InteractionTracker.globalPopularity();
    const popularityMap     = normalisePopularity(popularityRaw);
    const maxBookings       = Math.max(...Object.values(bookingCountMap), 1);

    let behaviourMap        = {};
    let collaborativeMap    = {};

    if (userId) {
      const rawBehaviour  = InteractionTracker.userInteractionScores(userId);
      behaviourMap        = normaliseBehaviour(rawBehaviour);
      const topCars       = InteractionTracker.topCarsForUser(userId, 5);
      collaborativeMap    = computeCollaborativeScores(topCars, cars.map(c => c.id));
    }

    // ── 2. Score every car ────────────────────────────────
    const scored = cars.map(car => {
      const bookingCount     = bookingCountMap[car.id] || 0;
      const popularityScore  = popularityMap[car.id]   || 0;
      const behaviourScore   = behaviourMap[car.id]    || 0;
      const collabScore      = collaborativeMap[car.id] || 0;

      // Content score via ScoringUtils
      const { score: contentScore, breakdown } = ScoringUtils.computeScore(
        car,
        prefs,
        { bookingCount, maxBookings }
      );

      // Blended final score
      const finalScore =
        contentScore   * SIGNAL_WEIGHTS.content       +
        popularityScore * SIGNAL_WEIGHTS.popularity   +
        behaviourScore  * SIGNAL_WEIGHTS.behaviour    +
        collabScore     * SIGNAL_WEIGHTS.collaborative;

      const reasons = ScoringUtils.generateReasons(car, prefs, breakdown, bookingCount);

      return {
        ...car,
        _score      : Math.round(Math.min(1, finalScore) * 1000) / 1000,
        _breakdown  : breakdown,
        _reasons    : reasons,
        _signals    : {
          bookingCount,
          popularityScore : Math.round(popularityScore * 100),
          behaviourScore  : Math.round(behaviourScore  * 100),
          collabScore     : Math.round(collabScore     * 100),
        },
      };
    });

    // ── 3. Sort by score desc ─────────────────────────────
    scored.sort((a, b) => b._score - a._score);

    // ── 4. Assign badges & labels ─────────────────────────
    const result = scored.map((car, index) => ({
      ...car,
      _badge      : ScoringUtils.getBadge(car, car._score, index, car._signals.bookingCount, prefs),
      _scoreLabel : ScoringUtils.scoreLabel(car._score),
      _rank       : index + 1,
    }));

    // ── 5. Apply manual sort override if requested ────────
    const sortMode = prefs.sortMode || 'score';
    const finalResult = sortMode === 'score'
      ? result
      : applySortOverride(result, sortMode);

    return finalResult;
  }

  // ── "ALSO LIKED" SIDEBAR RECOMMENDATIONS ──────────────
  /**
   * Given a car the user is currently viewing, return
   * up to `limit` other cars that similar users also liked.
   *
   * @param {number}   carId
   * @param {Object[]} allCars
   * @param {number}   limit
   * @returns {Object[]}
   */
  function alsoLiked(carId, allCars, limit = 3) {
    const alsoBooked = InteractionTracker.alsoBookedWith(carId);
    if (Object.keys(alsoBooked).length === 0) {
      // Fallback: return same-type cars sorted by rating
      const thisCar = allCars.find(c => c.id === carId);
      if (!thisCar) return [];
      return allCars
        .filter(c => c.id !== carId && c.type === thisCar.type)
        .sort((a,b) => b.rating - a.rating)
        .slice(0, limit);
    }
    return Object.entries(alsoBooked)
      .sort((a,b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id]) => allCars.find(c => c.id === Number(id)))
      .filter(Boolean);
  }

  // ── PERSONALISED "FOR YOU" PICKS ──────────────────────
  /**
   * Returns cars tailored to a user's history even when
   * they haven't set search filters.
   *
   * @param {Object[]} allCars
   * @param {string}   userId
   * @param {number}   limit
   * @returns {Object[]}
   */
  function forYou(allCars, userId, limit = 4) {
    if (!userId) return [];
    const topCarIds   = InteractionTracker.topCarsForUser(userId, 3);
    const bookedIds   = InteractionTracker.bookedCarIds(userId);

    // Infer preferences from interaction history
    const interactedCars = topCarIds.map(id => allCars.find(c => c.id === id)).filter(Boolean);
    if (interactedCars.length === 0) return [];

    // Majority type preference
    const typeCounts = {};
    interactedCars.forEach(c => { typeCounts[c.type] = (typeCounts[c.type] || 0) + 1; });
    const preferredType = Object.entries(typeCounts).sort((a,b) => b[1] - a[1])[0]?.[0];

    // Avg budget of viewed cars
    const avgPrice = interactedCars.reduce((s,c) => s + c.price, 0) / interactedCars.length;

    const inferredPrefs = {
      minBudget: avgPrice * 0.6,
      maxBudget: avgPrice * 1.4,
      carType  : preferredType || '',
      seats    : 1,
    };

    return recommend(
      allCars.filter(c => !bookedIds.includes(c.id)),
      inferredPrefs,
      userId
    ).slice(0, limit);
  }

  // ── TRENDING ──────────────────────────────────────────
  /**
   * Returns the most interacted-with cars globally
   * over the past `days` days.
   */
  function trending(allCars, days = 7, limit = 4) {
    const cutoff   = Date.now() - days * 86400000;
    const recent   = InteractionTracker.exportAll().filter(e => e.timestamp >= cutoff);
    const WEIGHTS  = { booking: 5, click: 2, view: 1, rating: 3 };
    const scores   = {};
    recent.forEach(e => {
      if (!e.car_id) return;
      scores[e.car_id] = (scores[e.car_id] || 0) + (WEIGHTS[e.action_type] || 0);
    });
    return Object.entries(scores)
      .sort((a,b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id]) => allCars.find(c => c.id === Number(id)))
      .filter(Boolean);
  }

  // ── PUBLIC API ─────────────────────────────────────────
  return {
    recommend,
    alsoLiked,
    forYou,
    trending,
    SIGNAL_WEIGHTS,
  };

})();

if (typeof module !== 'undefined') module.exports = RecommendationEngine;
