export interface FuzzyMatchResult {
  matched: string | null;
  score: number;
  needsConfirmation: boolean;
  rawCandidate?: string;
}

/**
 * Normalize common Gujarati/Hindi phonetic spelling variations
 * (e.g., "Manjalpoor" -> "manjalpur", "Alkapoori" -> "alkapuri", "Gotree" -> "gotri")
 */
export function phoneticNormalize(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/oo/g, 'u')
    .replace(/ee/g, 'i')
    .replace(/aa/g, 'a')
    .replace(/ph/g, 'f')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function stringSimilarity(a: string, b: string): number {
  const s1 = a.toLowerCase().trim();
  const s2 = b.toLowerCase().trim();
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;

  const maxLen = Math.max(s1.length, s2.length);
  const rawScore = 1 - levenshteinDistance(s1, s2) / maxLen;

  const p1 = phoneticNormalize(s1);
  const p2 = phoneticNormalize(s2);
  if (p1 === p2) {
    return Math.max(rawScore, 0.9);
  }
  const pMax = Math.max(p1.length, p2.length);
  const phoneticScore = 1 - levenshteinDistance(p1, p2) / pMax;

  return Math.max(rawScore, phoneticScore * 0.96);
}

export function fuzzyMatchFromText(text: string, candidates: string[]): FuzzyMatchResult {
  const cleaned = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
  if (!cleaned || candidates.length === 0) {
    return { matched: null, score: 0, needsConfirmation: false };
  }

  for (const cand of candidates) {
    if (cleaned.includes(cand.toLowerCase())) {
      return { matched: cand, score: 1.0, needsConfirmation: false, rawCandidate: cand };
    }
  }

  const words = cleaned.split(/\s+/).filter(Boolean);
  const grams: string[] = [...words];
  for (let i = 0; i < words.length - 1; i++) {
    grams.push(`${words[i]} ${words[i + 1]}`);
  }

  let best: FuzzyMatchResult = { matched: null, score: 0, needsConfirmation: false };
  for (const gram of grams) {
    if (gram.length < 3) continue;
    for (const cand of candidates) {
      const score = stringSimilarity(gram, cand);
      if (score > best.score) {
        best = {
          matched: cand,
          score: Number(score.toFixed(2)),
          needsConfirmation: score >= 0.58 && score < 0.8,
          rawCandidate: gram,
        };
      }
    }
  }

  if (best.score < 0.58) {
    return { matched: null, score: best.score, needsConfirmation: false };
  }

  return best;
}
