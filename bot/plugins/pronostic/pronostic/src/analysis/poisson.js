const FACTORIALS = [1];
function factorial(n) {
  for (let i = FACTORIALS.length; i <= n; i++) FACTORIALS[i] = FACTORIALS[i - 1] * i;
  return FACTORIALS[n];
}

export function poissonProbability(goals, lambda) {
  if (!Number.isFinite(lambda) || lambda < 0 || goals < 0) return 0;
  return Math.exp(-lambda) * (lambda ** goals) / factorial(goals);
}

export function outcomeProbabilities(lambdaHome, lambdaAway, maxGoals = 10) {
  if (![lambdaHome, lambdaAway].every(x => Number.isFinite(x) && x >= 0)) {
    throw new TypeError("Les buts attendus doivent être des nombres positifs.");
  }
  let home = 0, draw = 0, away = 0;
  for (let h = 0; h <= maxGoals; h++) {
    for (let a = 0; a <= maxGoals; a++) {
      const p = poissonProbability(h, lambdaHome) * poissonProbability(a, lambdaAway);
      if (h > a) home += p;
      else if (h === a) draw += p;
      else away += p;
    }
  }
  const total = home + draw + away;
  return { home: home / total, draw: draw / total, away: away / total };
}
