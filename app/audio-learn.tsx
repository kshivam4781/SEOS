import { useState, useRef, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert, ActivityIndicator, ScrollView } from 'react-native';
import { Audio } from 'expo-av';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import * as FileSystem from 'expo-file-system';
import { extractAudioFeatures, compareAudioFingerprints, AudioFingerprint, isAudioMatch } from '../utils/audioProcessor';
import { loadAllAudioFiles, loadAudioFromFileSystem, loadAudioFromAssets, LoadedAudio, AUDIO_FILES } from '../utils/audioLoader';

type Mode = 'learn' | 'compare' | 'idle';

export default function AudioLearnScreen() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('idle');
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [learnedFingerprint, setLearnedFingerprint] = useState<AudioFingerprint | null>(null);
  const [learnedAudioName, setLearnedAudioName] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isLoadingFiles, setIsLoadingFiles] = useState(true);
  const [loadedAudios, setLoadedAudios] = useState<LoadedAudio[]>([]);
  const [comparisonResult, setComparisonResult] = useState<{
    similarity: number;
    isMatch: boolean;
    matchedFileName?: string;
  } | null>(null);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const durationInterval = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    // Request audio permissions
    Audio.requestPermissionsAsync().then(({ status }) => {
      if (status !== 'granted') {
        Alert.alert(
          'Permission Required',
          'Audio recording permission is required for this feature.',
          [{ text: 'OK', onPress: () => router.back() }]
        );
      }
    });

    // Set audio mode
    Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
    });

    // Load audio files automatically
    loadAudioFiles();

    return () => {
      if (durationInterval.current) {
        clearInterval(durationInterval.current);
      }
      stopRecording();
    };
  }, []);

  const loadAudioFiles = async () => {
    setIsLoadingFiles(true);
    try {
      // First try to load from assets folder (recommended for Expo)
      let audios = await loadAudioFromAssets();
      
      console.log(`Loaded ${audios.length} audio files from assets`);
      
      // If no files loaded from assets, try file system
      if (audios.length === 0) {
        console.log('Trying to load from file system...');
        audios = await loadAudioFromFileSystem();
        console.log(`Loaded ${audios.length} audio files from file system`);
      }
      
      if (audios.length > 0) {
        setLoadedAudios(audios);
        // Automatically learn from the first audio file
        setLearnedFingerprint(audios[0].fingerprint);
        setLearnedAudioName(audios[0].name);
        console.log(`Auto-selected reference audio: ${audios[0].name}`);
      } else {
        // If no files found, show message
        console.log('No audio files found. You can record audio manually using "Learn Audio" button.');
      }
    } catch (error) {
      console.error('Error loading audio files:', error);
      Alert.alert(
        'Loading Error',
        `Could not load audio files: ${error instanceof Error ? error.message : 'Unknown error'}\n\nYou can still record audio manually.`
      );
    } finally {
      setIsLoadingFiles(false);
    }
  };

  const selectAudioForLearning = (audio: LoadedAudio) => {
    setLearnedFingerprint(audio.fingerprint);
    setLearnedAudioName(audio.name);
    setComparisonResult(null);
    Alert.alert('Success', `Now using "${audio.name}" as reference audio`);
  };

  const startRecording = async () => {
    try {
      const { recording: newRecording } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );
      setRecording(newRecording);
      setRecordingDuration(0);
      
      // Start duration counter
      durationInterval.current = setInterval(() => {
        setRecordingDuration(prev => prev + 1);
      }, 1000);
    } catch (err) {
      console.error('Failed to start recording', err);
      Alert.alert('Error', 'Failed to start recording');
    }
  };

  const stopRecording = async () => {
    if (durationInterval.current) {
      clearInterval(durationInterval.current);
      durationInterval.current = null;
    }

    if (!recording) return;

    try {
      await recording.stopAndUnloadAsync();
      setRecording(null);
      setRecordingDuration(0);
    } catch (err) {
      console.error('Failed to stop recording', err);
    }
  };

  const handleLearn = async () => {
    if (mode === 'learn' && recording) {
      setIsProcessing(true);
      await stopRecording();

      try {
        const uri = recording.getURI();
        if (!uri) {
          throw new Error('No recording URI');
        }

        // Get recording duration
        const status = await recording.getStatusAsync();
        const duration = status.durationMillis ? status.durationMillis / 1000 : recordingDuration;

        // Extract features
        const fingerprint = await extractAudioFeatures(uri, duration);
        setLearnedFingerprint(fingerprint);
        setMode('idle');
        
        Alert.alert('Success', 'Audio learned successfully!');
      } catch (error) {
        console.error('Error processing audio:', error);
        Alert.alert('Error', 'Failed to process audio');
      } finally {
        setIsProcessing(false);
      }
    } else {
      setMode('learn');
      await startRecording();
    }
  };

  const handleCompare = async () => {
    // Check if we have any reference audio (either loaded files or manually learned)
    if (loadedAudios.length === 0 && !learnedFingerprint) {
      Alert.alert('No Reference', 'Please load audio files or learn an audio first');
      return;
    }

    if (mode === 'compare' && recording) {
      setIsProcessing(true);
      await stopRecording();

      try {
        const uri = recording.getURI();
        if (!uri) {
          throw new Error('No recording URI');
        }

        // Get recording duration
        const status = await recording.getStatusAsync();
        const duration = status.durationMillis ? status.durationMillis / 1000 : recordingDuration;

        // Extract features from new recording
        const newFingerprint = await extractAudioFeatures(uri, duration);

        // Compare against all loaded audio files
        let bestMatch: { similarity: number; fileName: string; fingerprint?: AudioFingerprint } | null = null;
        let highestSimilarity = 0;

        // Compare with all loaded audio files
        for (const loadedAudio of loadedAudios) {
          const similarity = compareAudioFingerprints(loadedAudio.fingerprint, newFingerprint);
          if (similarity > highestSimilarity) {
            highestSimilarity = similarity;
            bestMatch = {
              similarity,
              fileName: loadedAudio.name,
              fingerprint: loadedAudio.fingerprint,
            };
          }
        }

        // Also compare with manually learned audio if exists
        if (learnedFingerprint && learnedAudioName) {
          const similarity = compareAudioFingerprints(learnedFingerprint, newFingerprint);
          if (similarity > highestSimilarity) {
            highestSimilarity = similarity;
            bestMatch = {
              similarity,
              fileName: learnedAudioName,
              fingerprint: learnedFingerprint,
            };
          }
        }

        // Determine if it's a match (threshold: 70%)
        const isMatch = highestSimilarity >= 0.7;
        const matchedFileName = bestMatch?.fileName || null;

        // If match found, automatically select that audio file
        if (isMatch && bestMatch && bestMatch.fingerprint) {
          setLearnedFingerprint(bestMatch.fingerprint);
          setLearnedAudioName(bestMatch.fileName);
        }

        setComparisonResult({ 
          similarity: highestSimilarity, 
          isMatch,
          matchedFileName: matchedFileName || undefined
        });
        setMode('idle');

        // Show result
        if (isMatch && matchedFileName) {
          Alert.alert(
            'Same File Detected!',
            `The recorded audio matches:\n"${matchedFileName}"\n\nSimilarity: ${(highestSimilarity * 100).toFixed(1)}%\n\nThis file has been automatically selected.`
          );
        } else {
          Alert.alert(
            'No Match',
            `Similarity: ${(highestSimilarity * 100).toFixed(1)}%\n\nThe recorded audio does not match any loaded files.`
          );
        }
      } catch (error) {
        console.error('Error comparing audio:', error);
        Alert.alert('Error', 'Failed to compare audio');
      } finally {
        setIsProcessing(false);
      }
    } else {
      setMode('compare');
      setComparisonResult(null);
      await startRecording();
    }
  };

  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <View style={styles.container}>
      <StatusBar style="auto" />
      
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Text style={styles.backButtonText}>← Back</Text>
        </TouchableOpacity>
        <Text style={styles.title}>Audio Learning</Text>
      </View>

      <ScrollView style={styles.content} contentContainerStyle={styles.contentContainer}>
        {isLoadingFiles ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color="#0066FF" />
            <Text style={styles.loadingText}>Loading audio files...</Text>
          </View>
        ) : (
          <>
            <View style={styles.statusCard}>
              <Text style={styles.statusTitle}>Status</Text>
              {learnedFingerprint ? (
                <View style={styles.statusInfo}>
                  <Text style={styles.statusText}>✓ Audio learned</Text>
                  <Text style={styles.statusSubtext}>
                    Reference: {learnedAudioName || 'Unknown'}
                  </Text>
                  <Text style={styles.statusSubtext}>
                    Duration: {learnedFingerprint.duration.toFixed(1)}s
                  </Text>
                </View>
              ) : (
                <Text style={styles.statusText}>No audio learned yet</Text>
              )}
            </View>

            {loadedAudios.length > 0 && (
              <View style={styles.audioFilesCard}>
                <Text style={styles.audioFilesTitle}>
                  Loaded Audio Files ({loadedAudios.length})
                </Text>
                <Text style={styles.audioFilesSubtitle}>
                  Tap to use as reference for comparison
                </Text>
                {loadedAudios.map((audio, index) => (
                  <TouchableOpacity
                    key={index}
                    style={[
                      styles.audioFileItem,
                      learnedAudioName === audio.name && styles.audioFileItemActive
                    ]}
                    onPress={() => selectAudioForLearning(audio)}
                  >
                    <View style={styles.audioFileContent}>
                      <Text style={styles.audioFileName}>{audio.name}</Text>
                      <Text style={styles.audioFileDuration}>
                        {audio.fingerprint.duration.toFixed(1)}s
                      </Text>
                    </View>
                    {learnedAudioName === audio.name && (
                      <Text style={styles.audioFileCheckmark}>✓</Text>
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </>
        )}

        {comparisonResult && (
          <View style={[
            styles.resultCard,
            comparisonResult.isMatch ? styles.resultMatch : styles.resultNoMatch
          ]}>
            <Text style={styles.resultTitle}>
              {comparisonResult.isMatch ? '✓ Same File Detected!' : '✗ No Match'}
            </Text>
            {comparisonResult.matchedFileName && (
              <Text style={styles.resultFileName}>
                Matched: {comparisonResult.matchedFileName}
              </Text>
            )}
            <Text style={styles.resultSimilarity}>
              Similarity: {(comparisonResult.similarity * 100).toFixed(1)}%
            </Text>
          </View>
        )}

        <View style={styles.recordingSection}>
          {recording && (
            <View style={styles.recordingIndicator}>
              <View style={styles.recordingDot} />
              <Text style={styles.recordingText}>
                Recording... {formatDuration(recordingDuration)}
              </Text>
            </View>
          )}

          {isProcessing && (
            <View style={styles.processingIndicator}>
              <ActivityIndicator size="large" color="#0066FF" />
              <Text style={styles.processingText}>Processing audio...</Text>
            </View>
          )}
        </View>

        <View style={styles.buttonsContainer}>
          <TouchableOpacity
            style={[
              styles.button,
              mode === 'learn' && styles.buttonActive,
              isProcessing && styles.buttonDisabled
            ]}
            onPress={handleLearn}
            disabled={isProcessing || mode === 'compare'}
          >
            <Text style={styles.buttonText}>
              {mode === 'learn' ? 'Stop & Learn' : 'Learn Audio'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.button,
              styles.buttonSecondary,
              mode === 'compare' && styles.buttonActive,
              (isProcessing || (loadedAudios.length === 0 && !learnedFingerprint)) && styles.buttonDisabled
            ]}
            onPress={handleCompare}
            disabled={isProcessing || (loadedAudios.length === 0 && !learnedFingerprint) || mode === 'learn'}
          >
            <Text style={[
              mode === 'compare' ? styles.buttonText : styles.buttonSecondaryText
            ]}>
              {mode === 'compare' ? 'Stop & Compare' : 'Compare Audio'}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.infoCard}>
          <Text style={styles.infoTitle}>How it works:</Text>
          <Text style={styles.infoText}>
            {loadedAudios.length > 0 
              ? '1. Audio files are loaded automatically\n2. Tap "Compare Audio" and record a new audio\n3. The app will compare against ALL loaded files\n4. If it matches any file, it will show "Same File Detected!" with the matched filename'
              : '1. Tap "Learn Audio" and record a reference audio\n2. Tap "Compare Audio" and record a new audio\n3. The app will analyze and show similarity\n\nNote: Place audio files in assets/audio/ folder for automatic loading'
            }
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  header: {
    paddingTop: 60,
    paddingBottom: 20,
    paddingHorizontal: 24,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E5E5',
  },
  backButton: {
    marginBottom: 12,
  },
  backButtonText: {
    fontSize: 16,
    color: '#0066FF',
    fontWeight: '500',
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    color: '#1A1A1A',
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    padding: 24,
    paddingBottom: 40,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 200,
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    color: '#666666',
  },
  audioFilesCard: {
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  audioFilesTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1A1A1A',
    marginBottom: 4,
  },
  audioFilesSubtitle: {
    fontSize: 12,
    color: '#666666',
    marginBottom: 12,
  },
  audioFileItem: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#E5E5E5',
  },
  audioFileItemActive: {
    borderColor: '#0066FF',
    backgroundColor: '#E3F2FD',
  },
  audioFileContent: {
    flex: 1,
  },
  audioFileName: {
    fontSize: 14,
    fontWeight: '500',
    color: '#1A1A1A',
    marginBottom: 4,
  },
  audioFileDuration: {
    fontSize: 12,
    color: '#666666',
  },
  audioFileCheckmark: {
    fontSize: 20,
    color: '#0066FF',
    fontWeight: '600',
    marginLeft: 12,
  },
  statusCard: {
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  statusTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#666666',
    marginBottom: 8,
  },
  statusInfo: {
    marginTop: 4,
  },
  statusText: {
    fontSize: 16,
    color: '#1A1A1A',
    fontWeight: '500',
  },
  statusSubtext: {
    fontSize: 14,
    color: '#666666',
    marginTop: 4,
  },
  resultCard: {
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  resultMatch: {
    backgroundColor: '#E8F5E9',
    borderLeftWidth: 4,
    borderLeftColor: '#4CAF50',
  },
  resultNoMatch: {
    backgroundColor: '#FFEBEE',
    borderLeftWidth: 4,
    borderLeftColor: '#F44336',
  },
  resultTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1A1A1A',
    marginBottom: 4,
  },
  resultFileName: {
    fontSize: 14,
    color: '#1A1A1A',
    fontWeight: '600',
    marginBottom: 4,
    marginTop: 4,
  },
  resultSimilarity: {
    fontSize: 16,
    color: '#666666',
  },
  recordingSection: {
    marginBottom: 24,
    minHeight: 60,
    justifyContent: 'center',
    alignItems: 'center',
  },
  recordingIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFEBEE',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 8,
  },
  recordingDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#F44336',
    marginRight: 8,
  },
  recordingText: {
    fontSize: 16,
    color: '#F44336',
    fontWeight: '500',
  },
  processingIndicator: {
    alignItems: 'center',
  },
  processingText: {
    marginTop: 12,
    fontSize: 14,
    color: '#666666',
  },
  buttonsContainer: {
    gap: 12,
    marginBottom: 24,
  },
  button: {
    backgroundColor: '#0066FF',
    borderRadius: 12,
    padding: 18,
    alignItems: 'center',
  },
  buttonSecondary: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#0066FF',
  },
  buttonActive: {
    backgroundColor: '#FF3B30',
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  buttonSecondaryText: {
    color: '#0066FF',
  },
  infoCard: {
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    padding: 16,
  },
  infoTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1A1A1A',
    marginBottom: 8,
  },
  infoText: {
    fontSize: 14,
    color: '#666666',
    lineHeight: 22,
  },
});
