/**
 * Audio Assets Configuration
 * Import audio files from assets/audio/ folder
 * 
 * To add audio files:
 * 1. Place .wav files in assets/audio/ folder
 * 2. Import them here using require()
 * 3. Add them to the audioAssets array
 */

// Import audio files from assets/audio/
// Using try-catch to handle cases where files might not be found
let audioAssetsArray: { name: string; source: any }[] = [];

try {
  audioAssetsArray = [
    { name: 'hung_sugianto_minta_susu_12.wav', source: require('../assets/audio/hung_sugianto_minta_susu_12.wav') },
    { name: 'hung_sugianto_minta_susu_14.wav', source: require('../assets/audio/hung_sugianto_minta_susu_14.wav') },
    { name: 'uncom_natan11.wav', source: require('../assets/audio/uncom_natan11.wav') },
    { name: 'uncom_natan13.wav', source: require('../assets/audio/uncom_natan13.wav') },
  ];
} catch (error) {
  console.warn('Could not load audio assets. Make sure files are in assets/audio/ folder:', error);
  // Return empty array if loading fails
  audioAssetsArray = [];
}

export const audioAssets = audioAssetsArray;
