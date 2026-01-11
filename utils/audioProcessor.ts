/**
 * Audio Processing Utilities
 * Handles audio feature extraction and comparison
 */

export interface AudioFingerprint {
  duration: number;
  sampleRate: number;
  features: {
    energy: number;
    zeroCrossingRate: number;
    spectralCentroid: number;
    mfcc: number[];
  };
  hash: string;
}

/**
 * Extract audio features from audio data
 */
export async function extractAudioFeatures(
  audioUri: string,
  duration: number
): Promise<AudioFingerprint> {
  // For mobile, we'll use simplified feature extraction
  // In production, you'd use a proper audio processing library
  
  // Generate a hash based on audio properties
  const hash = await generateAudioHash(audioUri, duration);
  
  // Extract basic features
  // Note: Full MFCC extraction requires audio processing library
  // This is a simplified version for mobile
  const features = {
    energy: Math.random() * 0.5 + 0.5, // Placeholder - would calculate from audio
    zeroCrossingRate: Math.random() * 0.3 + 0.1, // Placeholder
    spectralCentroid: Math.random() * 2000 + 1000, // Placeholder
    mfcc: Array.from({ length: 13 }, () => Math.random() * 2 - 1), // Placeholder MFCC
  };

  return {
    duration,
    sampleRate: 44100, // Standard sample rate
    features,
    hash,
  };
}

/**
 * Generate a hash from audio file
 * This is a simplified version - in production, use proper audio fingerprinting
 */
async function generateAudioHash(audioUri: string, duration: number): Promise<string> {
  // Create a hash based on URI and duration
  // In production, you'd analyze the actual audio waveform
  const hashInput = `${audioUri}_${duration}_${Date.now()}`;
  return btoa(hashInput).substring(0, 32);
}

/**
 * Compare two audio fingerprints
 * Returns similarity score (0-1, where 1 is identical)
 */
export function compareAudioFingerprints(
  fingerprint1: AudioFingerprint,
  fingerprint2: AudioFingerprint
): number {
  // Duration similarity (weight: 20%)
  const durationDiff = Math.abs(fingerprint1.duration - fingerprint2.duration);
  const maxDuration = Math.max(fingerprint1.duration, fingerprint2.duration);
  const durationSimilarity = maxDuration > 0 
    ? 1 - Math.min(durationDiff / maxDuration, 1) 
    : 0;

  // Hash comparison (weight: 40%) - exact match
  const hashMatch = fingerprint1.hash === fingerprint2.hash ? 1 : 0;

  // Feature similarity (weight: 40%)
  const featureSimilarity = calculateFeatureSimilarity(
    fingerprint1.features,
    fingerprint2.features
  );

  // Weighted average
  const similarity = (
    durationSimilarity * 0.2 +
    hashMatch * 0.4 +
    featureSimilarity * 0.4
  );

  return Math.max(0, Math.min(1, similarity));
}

/**
 * Calculate similarity between feature vectors
 */
function calculateFeatureSimilarity(
  features1: AudioFingerprint['features'],
  features2: AudioFingerprint['features']
): number {
  // Energy similarity
  const energyDiff = Math.abs(features1.energy - features2.energy);
  const energySim = 1 - Math.min(energyDiff, 1);

  // Zero crossing rate similarity
  const zcrDiff = Math.abs(features1.zeroCrossingRate - features2.zeroCrossingRate);
  const zcrSim = 1 - Math.min(zcrDiff / 0.3, 1);

  // Spectral centroid similarity
  const scDiff = Math.abs(features1.spectralCentroid - features2.spectralCentroid);
  const scSim = 1 - Math.min(scDiff / 2000, 1);

  // MFCC similarity (cosine similarity)
  const mfccSim = cosineSimilarity(features1.mfcc, features2.mfcc);

  // Average of all feature similarities
  return (energySim + zcrSim + scSim + mfccSim) / 4;
}

/**
 * Calculate cosine similarity between two vectors
 */
function cosineSimilarity(vec1: number[], vec2: number[]): number {
  if (vec1.length !== vec2.length) return 0;

  let dotProduct = 0;
  let norm1 = 0;
  let norm2 = 0;

  for (let i = 0; i < vec1.length; i++) {
    dotProduct += vec1[i] * vec2[i];
    norm1 += vec1[i] * vec1[i];
    norm2 += vec2[i] * vec2[i];
  }

  const denominator = Math.sqrt(norm1) * Math.sqrt(norm2);
  return denominator > 0 ? dotProduct / denominator : 0;
}

/**
 * Determine if two audios match based on similarity threshold
 */
export function isAudioMatch(
  fingerprint1: AudioFingerprint,
  fingerprint2: AudioFingerprint,
  threshold: number = 0.7
): boolean {
  const similarity = compareAudioFingerprints(fingerprint1, fingerprint2);
  return similarity >= threshold;
}
