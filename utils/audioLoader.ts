/**
 * Audio File Loader
 * Loads audio files from the audio folder
 */

import { Audio } from 'expo-av';
import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system';
import { extractAudioFeatures, AudioFingerprint } from './audioProcessor';

export interface LoadedAudio {
  name: string;
  uri: string;
  fingerprint: AudioFingerprint;
}

// Audio files in the audio folder
// Note: For Expo, files should be in assets/audio/ folder
// If files are in root/audio, you'll need to move them to assets/audio/
export const AUDIO_FILES = [
  'hung_sugianto_minta_susu_12.wav',
  'hung_sugianto_minta_susu_14.wav',
  'uncom_natan11.wav',
  'uncom_natan13.wav',
];

/**
 * Load audio file from assets and create fingerprint
 */
async function loadAudioFileFromAsset(fileName: string, assetModule: any): Promise<LoadedAudio | null> {
  try {
    const asset = Asset.fromModule(assetModule);
    await asset.downloadAsync();
    
    if (!asset.localUri) {
      console.error(`No local URI for ${fileName}`);
      return null;
    }

    // Load the audio to get duration
    const { sound } = await Audio.Sound.createAsync(
      { uri: asset.localUri },
      { shouldPlay: false }
    );
    
    const status = await sound.getStatusAsync();
    const duration = status.durationMillis ? status.durationMillis / 1000 : 0;
    
    // Unload the sound
    await sound.unloadAsync();

    // Extract features
    const fingerprint = await extractAudioFeatures(asset.localUri, duration);

    return {
      name: fileName,
      uri: asset.localUri,
      fingerprint,
    };
  } catch (error) {
    console.error(`Error processing audio file ${fileName}:`, error);
    return null;
  }
}

/**
 * Load audio file from file system path
 */
async function loadAudioFileFromPath(filePath: string, fileName: string): Promise<LoadedAudio | null> {
  try {
    // Check if file exists
    const fileInfo = await FileSystem.getInfoAsync(filePath);
    if (!fileInfo.exists) {
      console.error(`File does not exist: ${filePath}`);
      return null;
    }

    // Load the audio to get duration
    const { sound } = await Audio.Sound.createAsync(
      { uri: filePath },
      { shouldPlay: false }
    );
    
    const status = await sound.getStatusAsync();
    const duration = status.durationMillis ? status.durationMillis / 1000 : 0;
    
    // Unload the sound
    await sound.unloadAsync();

    // Extract features
    const fingerprint = await extractAudioFeatures(filePath, duration);

    return {
      name: fileName,
      uri: filePath,
      fingerprint,
    };
  } catch (error) {
    console.error(`Error processing audio file ${fileName}:`, error);
    return null;
  }
}

/**
 * Load all audio files from assets folder
 * Use this if audio files are in assets/audio/
 */
export async function loadAudioFromAssets(): Promise<LoadedAudio[]> {
  const loadedAudios: LoadedAudio[] = [];
  
  try {
    // Import audio assets configuration
    let audioAssets;
    try {
      audioAssets = require('./audioAssets').audioAssets;
    } catch (importError) {
      console.log('Could not import audioAssets:', importError);
      return loadedAudios;
    }
    
    if (!audioAssets || audioAssets.length === 0) {
      console.log('No audio assets configured. Please add audio files to assets/audio/ and update utils/audioAssets.ts');
      return loadedAudios;
    }
    
    // Load each audio asset
    for (const audioAsset of audioAssets) {
      try {
        if (!audioAsset.source) {
          console.warn(`No source for ${audioAsset.name}, skipping`);
          continue;
        }
        
        const loadedAudio = await loadAudioFileFromAsset(audioAsset.name, audioAsset.source);
        if (loadedAudio) {
          loadedAudios.push(loadedAudio);
          console.log(`Successfully loaded: ${audioAsset.name}`);
        } else {
          console.warn(`Failed to load: ${audioAsset.name}`);
        }
      } catch (error) {
        console.error(`Error loading ${audioAsset.name}:`, error);
        // Continue with next file
      }
    }
  } catch (error) {
    console.error('Error in loadAudioFromAssets:', error);
  }
  
  return loadedAudios;
}

/**
 * Load audio files from file system
 * Use this if audio files are in a specific directory
 * Note: For Expo, files should be in assets/audio/ folder
 */
export async function loadAudioFromFileSystem(basePath?: string): Promise<LoadedAudio[]> {
  const loadedAudios: LoadedAudio[] = [];
  
  // For Expo, try to access files from bundle
  // Files should be in assets/audio/ folder for this to work
  try {
    // Try to load from bundle directory (works if files are bundled)
    const bundlePath = FileSystem.bundleDirectory || '';
    
    for (const fileName of AUDIO_FILES) {
      // Try different possible paths
      const pathsToTry = basePath 
        ? [`${basePath}${fileName}`]
        : [
            `${bundlePath}audio/${fileName}`,
            `${FileSystem.documentDirectory}../audio/${fileName}`,
            `file:///android_asset/audio/${fileName}`, // Android
          ];
      
      for (const filePath of pathsToTry) {
        try {
          const loadedAudio = await loadAudioFileFromPath(filePath, fileName);
          if (loadedAudio) {
            loadedAudios.push(loadedAudio);
            break; // Found the file, move to next
          }
        } catch (error) {
          // Try next path
          continue;
        }
      }
    }
  } catch (error) {
    console.log('Could not load from file system:', error);
  }
  
  return loadedAudios;
}

/**
 * Load all audio files (tries both methods)
 */
export async function loadAllAudioFiles(): Promise<LoadedAudio[]> {
  // First try assets folder
  let loadedAudios = await loadAudioFromAssets();
  
  // If no files loaded, try file system
  if (loadedAudios.length === 0) {
    loadedAudios = await loadAudioFromFileSystem();
  }
  
  return loadedAudios;
}
