import { useState, useRef, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert, ActivityIndicator, ScrollView } from 'react-native';
import { Audio } from 'expo-av';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import * as FileSystem from 'expo-file-system';
import * as Location from 'expo-location';
import { extractAudioFeatures, compareAudioFingerprints, AudioFingerprint, isAudioMatch } from '../utils/audioProcessor';
import { loadAllAudioFiles, loadAudioFromFileSystem, loadAudioFromAssets, LoadedAudio } from '../utils/audioLoader';
import { retrieveGuidelines, RagContext } from '../utils/ragApi';
import OpenAI from 'openai';
import Constants from 'expo-constants';
import { VoiceConversation, VoiceMessage } from '../utils/realtimeVoice';

// Helper to get OpenAI client
function getOpenAIClient(): OpenAI | null {
  const apiKey = Constants.expoConfig?.extra?.openaiApiKey || 
                 process.env.EXPO_PUBLIC_OPENAI_API_KEY;
  if (apiKey) {
    return new OpenAI({ apiKey });
  }
  return null;
}

type Mode = 'idle' | 'recording' | 'analyzing';

interface CryingAnalysis {
  type: 'hungry' | 'tired' | 'pain' | 'discomfort' | 'attention' | 'unknown';
  confidence: number;
  description: string;
  suggestions: string[];
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: RagContext[];
  timestamp: Date;
}

export default function CryingAnalysisScreen() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('idle');
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isLoadingFiles, setIsLoadingFiles] = useState(true);
  const [loadedAudios, setLoadedAudios] = useState<LoadedAudio[]>([]);
  const [analysisResult, setAnalysisResult] = useState<CryingAnalysis | null>(null);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [matchedFile, setMatchedFile] = useState<string | null>(null);
  const durationInterval = useRef<NodeJS.Timeout | null>(null);
  
  // Voice conversation state
  const [voiceConversation, setVoiceConversation] = useState<VoiceConversation | null>(null);
  const [voiceMessages, setVoiceMessages] = useState<VoiceMessage[]>([]);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [isPlayingVoice, setIsPlayingVoice] = useState(false);
  const [showVoiceChat, setShowVoiceChat] = useState(false);
  const scrollViewRef = useRef<ScrollView>(null);
  const voiceScrollViewRef = useRef<ScrollView>(null);
  
  // Pediatrician suggestion state
  const [shouldSuggestPediatrician, setShouldSuggestPediatrician] = useState(false);
  const [isSearchingPediatricians, setIsSearchingPediatricians] = useState(false);
  const [pediatricianQueryMessages, setPediatricianQueryMessages] = useState<Set<string>>(new Set());
  const [pendingPediatricianQuery, setPendingPediatricianQuery] = useState(false);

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
      if (voiceConversation) {
        // Fire-and-forget: cleanup functions can't be async, but stop() handles errors internally
        voiceConversation.stop().catch(err => {
          console.warn('Error stopping voice conversation during cleanup:', err);
        });
      }
    };
  }, [voiceConversation]);

  const loadAudioFiles = async () => {
    setIsLoadingFiles(true);
    try {
      let audios = await loadAudioFromAssets();
      if (audios.length === 0) {
        audios = await loadAudioFromFileSystem();
      }
      setLoadedAudios(audios);
    } catch (error) {
      console.error('Error loading audio files:', error);
    } finally {
      setIsLoadingFiles(false);
    }
  };

  const startRecording = async () => {
    try {
      const { recording: newRecording } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );
      setRecording(newRecording);
      setRecordingDuration(0);
      setMode('recording');
      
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

  const analyzeCryingPattern = async () => {
    if (!recording) return;

    setIsProcessing(true);
    setMode('analyzing');
    await stopRecording();

    try {
      const uri = recording.getURI();
      if (!uri) {
        throw new Error('No recording URI');
      }

      const status = await recording.getStatusAsync();
      const duration = status.durationMillis ? status.durationMillis / 1000 : recordingDuration;

      // Extract features from recorded audio
      const recordedFingerprint = await extractAudioFeatures(uri, duration);

      // Compare with all loaded audio files
      let bestMatch: { similarity: number; fileName: string } | null = null;
      let highestSimilarity = 0;

      for (const loadedAudio of loadedAudios) {
        const similarity = compareAudioFingerprints(loadedAudio.fingerprint, recordedFingerprint);
        if (similarity > highestSimilarity) {
          highestSimilarity = similarity;
          bestMatch = {
            similarity,
            fileName: loadedAudio.name,
          };
        }
      }

      // Analyze crying pattern based on audio features and matching
      const analysis = interpretCryingPattern(recordedFingerprint, bestMatch, highestSimilarity);
      
      setAnalysisResult(analysis);
      setMatchedFile(bestMatch && highestSimilarity >= 0.7 ? bestMatch.fileName : null);
      setMode('idle');
      
      // Determine if we should suggest pediatricians (for pain, discomfort, or unknown types)
      const suggestPediatrician = analysis.type === 'pain' || analysis.type === 'discomfort' || analysis.type === 'unknown';
      setShouldSuggestPediatrician(suggestPediatrician);
      
      // Initialize voice conversation
      const apiKey = Constants.expoConfig?.extra?.openaiApiKey || 
                     process.env.EXPO_PUBLIC_OPENAI_API_KEY;
      
      if (apiKey) {
        const emoji = getTypeEmoji(analysis.type);
        const typeName = analysis.type.charAt(0).toUpperCase() + analysis.type.slice(1);
        const analysisContext = `${emoji} Analysis Result: ${typeName}. Confidence: ${(analysis.confidence * 100).toFixed(0)}%. ${analysis.description}. Suggestions: ${analysis.suggestions.join(', ')}`;
        
        const voiceConv = new VoiceConversation(apiKey, {
          onTranscript: (transcript, isUser) => {
            if (isUser) {
              const userMsg: VoiceMessage = {
                id: Date.now().toString(),
                type: 'user',
                content: transcript,
                timestamp: new Date(),
              };
              setVoiceMessages(prev => [...prev, userMsg]);
              
              // Detect if user is asking about finding pediatricians
              const lowerTranscript = transcript.toLowerCase();
              const pediatricianKeywords = [
                'find pediatrician', 'find pediatricians', 'find doctor', 'find doctors',
                'pediatrician nearby', 'pediatrician near me', 'doctor nearby', 'doctor near me',
                'nearby pediatrician', 'nearby doctor', 'pediatrician', 'find a pediatrician',
                'locate pediatrician', 'search pediatrician', 'pediatrician around', 'doctor around'
              ];
              
              const isPediatricianQuery = pediatricianKeywords.some(keyword => 
                lowerTranscript.includes(keyword)
              );
              
              if (isPediatricianQuery) {
                // Mark that the next assistant response should show pediatrician button
                setPendingPediatricianQuery(true);
              }
            }
          },
          onResponse: (response) => {
            const assistantMsg: VoiceMessage = {
              id: (Date.now() + 1).toString(),
              type: 'assistant',
              content: response,
              timestamp: new Date(),
            };
            setVoiceMessages(prev => [...prev, assistantMsg]);
            
            // If there was a pending pediatrician query, mark this message to show the button
            if (pendingPediatricianQuery) {
              setPediatricianQueryMessages(prev => new Set([...prev, assistantMsg.id]));
              setPendingPediatricianQuery(false);
            }
            
            setTimeout(() => {
              voiceScrollViewRef.current?.scrollToEnd({ animated: true });
            }, 100);
          },
          onError: (error) => {
            Alert.alert('Voice Error', error.message);
          },
          onRecordingStateChange: (recording) => {
            setIsRecordingVoice(recording);
          },
          onPlayingStateChange: (playing) => {
            setIsPlayingVoice(playing);
          },
        });
        
        voiceConv.setSystemContext(analysisContext);
        setVoiceConversation(voiceConv);
        
        // Add initial analysis message
        const initialMessageText = `${emoji} I've analyzed your baby's crying pattern. The result shows ${typeName.toLowerCase()} with ${(analysis.confidence * 100).toFixed(0)}% confidence. ${analysis.description}. I'm here to help answer any questions you have. Just press and hold the microphone button to speak.`;
        
        const initialMessage: VoiceMessage = {
          id: Date.now().toString(),
          type: 'assistant',
          content: initialMessageText,
          timestamp: new Date(),
        };
        setVoiceMessages([initialMessage]);
        
        setShowVoiceChat(true);
        
        // Play initial message directly without sending to AI (to avoid duplicate response)
        setTimeout(async () => {
          await voiceConv.playMessageDirectly(initialMessageText);
        }, 500);
      } else {
        Alert.alert('API Key Missing', 'OpenAI API key is required for voice conversation');
      }

    } catch (error) {
      console.error('Error analyzing crying pattern:', error);
      Alert.alert('Error', 'Failed to analyze crying pattern');
      setMode('idle');
    } finally {
      setIsProcessing(false);
    }
  };

  const interpretCryingPattern = (
    fingerprint: AudioFingerprint,
    match: { similarity: number; fileName: string } | null,
    similarity: number
  ): CryingAnalysis => {
    // Analyze based on audio features and file matching
    const features = fingerprint.features;
    
    // If we have a strong match with a known file, use that
    if (match && similarity >= 0.7) {
      const fileName = match.fileName.toLowerCase();
      
      // Interpret based on filename patterns
      if (fileName.includes('susu') || fileName.includes('hung')) {
        return {
          type: 'hungry',
          confidence: similarity,
          description: 'Your baby\'s cry pattern suggests they might be hungry. This is a rhythmic, repetitive cry that often increases in intensity.',
          suggestions: [
            'Check if it\'s been 2-3 hours since last feeding',
            'Offer breast or bottle',
            'Look for hunger cues: rooting, sucking motions, bringing hands to mouth'
          ]
        };
      }
    }

    // Analyze based on audio features
    const energy = features.energy;
    const spectralCentroid = features.spectralCentroid;
    const zeroCrossingRate = features.zeroCrossingRate;

    // High energy + high spectral centroid = likely pain/discomfort
    if (energy > 0.7 && spectralCentroid > 2000) {
      return {
        type: 'pain',
        confidence: 0.75,
        description: 'Your baby\'s cry has high intensity and pitch, which may indicate pain or severe discomfort.',
        suggestions: [
          'Check for signs of illness or injury',
          'Look for fever, rashes, or unusual behavior',
          'Check if baby is too hot or cold',
          'Consider consulting a pediatrician if crying persists'
        ]
      };
    }

    // Moderate energy + lower pitch = likely tired
    if (energy < 0.5 && spectralCentroid < 1500) {
      return {
        type: 'tired',
        confidence: 0.70,
        description: 'Your baby\'s cry pattern suggests they might be tired or sleepy. This is often a whiny, less intense cry.',
        suggestions: [
          'Create a calm, quiet environment',
          'Try swaddling or gentle rocking',
          'Check if baby has been awake too long',
          'Establish a bedtime routine'
        ]
      };
    }

    // High zero crossing rate = likely discomfort
    if (zeroCrossingRate > 0.25) {
      return {
        type: 'discomfort',
        confidence: 0.65,
        description: 'Your baby\'s cry suggests possible discomfort. This could be due to a wet diaper, gas, or needing to be repositioned.',
        suggestions: [
          'Check and change diaper if needed',
          'Try burping the baby',
          'Check if clothing is too tight or uncomfortable',
          'Try different holding positions'
        ]
      };
    }

    // Moderate features = attention seeking
    if (energy > 0.4 && energy < 0.7) {
      return {
        type: 'attention',
        confidence: 0.60,
        description: 'Your baby\'s cry pattern suggests they might want attention or comfort. This is often a less urgent, more intermittent cry.',
        suggestions: [
          'Hold and comfort your baby',
          'Talk or sing to your baby',
          'Provide gentle physical contact',
          'Check if baby needs a change of scenery'
        ]
      };
    }

    // Default/unknown
    return {
      type: 'unknown',
      confidence: 0.50,
      description: 'The crying pattern is difficult to interpret. Try checking common needs.',
      suggestions: [
        'Check if baby is hungry',
        'Check if diaper needs changing',
        'Check if baby is too hot or cold',
        'Try comforting and holding your baby',
        'If crying persists, consider consulting a pediatrician'
      ]
    };
  };

  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const getTypeColor = (type: CryingAnalysis['type']) => {
    switch (type) {
      case 'hungry': return '#FF9800';
      case 'tired': return '#2196F3';
      case 'pain': return '#F44336';
      case 'discomfort': return '#FFC107';
      case 'attention': return '#9C27B0';
      default: return '#757575';
    }
  };

  const getTypeEmoji = (type: CryingAnalysis['type']) => {
    switch (type) {
      case 'hungry': return '🍼';
      case 'tired': return '😴';
      case 'pain': return '⚠️';
      case 'discomfort': return '😣';
      case 'attention': return '🤗';
      default: return '❓';
    }
  };

  const handleFindPediatricians = async () => {
    try {
      setIsSearchingPediatricians(true);
      
      // Request location permission
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Permission Required',
          'Location permission is required to find nearby pediatricians. Please enable it in your device settings.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open Settings', onPress: () => router.push('/find-pediatricians') }
          ]
        );
        setIsSearchingPediatricians(false);
        return;
      }

      // Get current location
      const currentLocation = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });

      // Navigate to find pediatricians screen
      router.push('/find-pediatricians');
    } catch (error) {
      console.error('Error getting location:', error);
      Alert.alert(
        'Error',
        'Could not get your location. You can still search for pediatricians manually.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Search Anyway', onPress: () => router.push('/find-pediatricians') }
        ]
      );
    } finally {
      setIsSearchingPediatricians(false);
    }
  };

  const handleStartVoiceRecording = async () => {
    if (!voiceConversation || isRecordingVoice || isPlayingVoice) return;
    
    try {
      await voiceConversation.startRecording();
    } catch (error) {
      Alert.alert('Error', 'Failed to start recording');
    }
  };

  const handleStopVoiceRecording = async () => {
    if (!voiceConversation || !isRecordingVoice) return;
    
    try {
      await voiceConversation.stopRecordingAndProcess();
    } catch (error) {
      Alert.alert('Error', 'Failed to process recording');
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar style="auto" />
      
      {/* Page title - only show when not in voice chat mode */}
      {!showVoiceChat && (
        <View style={styles.pageTitle}>
          <Text style={styles.pageTitleText}>Crying Pattern Analysis</Text>
          <Text style={styles.pageSubtitle}>Understand what your baby's cry means</Text>
        </View>
      )}

      {/* Voice conversation mode - full screen */}
      {showVoiceChat ? (
        <View style={styles.chatFullScreen}>
          {/* Minimal header with back button */}
          <View style={styles.chatTopBar}>
            <TouchableOpacity onPress={() => router.back()}>
              <Text style={styles.chatBackButtonText}>← Back</Text>
            </TouchableOpacity>
            <Text style={styles.chatTopTitle}>🎤 Voice Assistant</Text>
            <View style={{ width: 60 }} />
          </View>

          <View style={styles.chatSection}>
            <ScrollView
              ref={voiceScrollViewRef}
              style={styles.chatMessagesContainer}
              contentContainerStyle={styles.chatMessagesContent}
              onContentSizeChange={() => voiceScrollViewRef.current?.scrollToEnd({ animated: true })}
            >
              {voiceMessages.map((message) => (
                <View key={message.id}>
                  <View
                    style={[
                      styles.messageContainer,
                      message.type === 'user' ? styles.userMessage : styles.assistantMessage,
                    ]}
                  >
                    <Text
                      style={[
                        styles.messageText,
                        message.type === 'user' ? styles.userMessageText : styles.assistantMessageText,
                      ]}
                    >
                      {message.content}
                    </Text>
                  </View>
                  
                  {/* Show pediatrician suggestion button after analysis message if applicable */}
                  {message.type === 'assistant' && 
                   message.id === voiceMessages[0]?.id && 
                   shouldSuggestPediatrician && (
                    <TouchableOpacity
                      style={styles.pediatricianButton}
                      onPress={handleFindPediatricians}
                      disabled={isSearchingPediatricians}
                    >
                      {isSearchingPediatricians ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <>
                          <Text style={styles.pediatricianButtonIcon}>🏥</Text>
                          <Text style={styles.pediatricianButtonText}>Find Nearby Pediatricians</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  )}
                  
                  {/* Show pediatrician button when user asks about finding pediatricians */}
                  {message.type === 'assistant' && 
                   pediatricianQueryMessages.has(message.id) && (
                    <TouchableOpacity
                      style={styles.pediatricianButton}
                      onPress={handleFindPediatricians}
                      disabled={isSearchingPediatricians}
                    >
                      {isSearchingPediatricians ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <>
                          <Text style={styles.pediatricianButtonIcon}>🏥</Text>
                          <Text style={styles.pediatricianButtonText}>Find Nearby Pediatricians</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  )}
                </View>
              ))}
              
              {(isRecordingVoice || isPlayingVoice) && (
                <View style={[styles.messageContainer, styles.assistantMessage, styles.thinkingContainer]}>
                  <ActivityIndicator size="small" color="#0066FF" />
                  <Text style={styles.thinkingText}>
                    {isRecordingVoice ? 'Listening...' : isPlayingVoice ? 'Speaking...' : 'Processing...'}
                  </Text>
                </View>
              )}
            </ScrollView>

            {/* Voice recording button */}
            <View style={styles.voiceControlsContainer}>
              <TouchableOpacity
                style={[
                  styles.voiceButton,
                  isRecordingVoice && styles.voiceButtonRecording,
                  (isPlayingVoice || !voiceConversation) && styles.voiceButtonDisabled,
                ]}
                onPressIn={handleStartVoiceRecording}
                onPressOut={handleStopVoiceRecording}
                disabled={isPlayingVoice || !voiceConversation}
              >
                {isRecordingVoice ? (
                  <>
                    <View style={styles.recordingPulse} />
                    <Text style={styles.voiceButtonText}>Release to Send</Text>
                  </>
                ) : (
                  <Text style={styles.voiceButtonIcon}>🎤</Text>
                )}
              </TouchableOpacity>
              <Text style={styles.voiceHintText}>
                {isRecordingVoice 
                  ? 'Recording... Release when done' 
                  : isPlayingVoice 
                  ? 'Assistant is speaking...' 
                  : 'Press and hold to speak'}
              </Text>
            </View>
            
            {/* Option to record again */}
            <TouchableOpacity
              style={styles.recordAgainButton}
              onPress={async () => {
                if (voiceConversation) {
                  await voiceConversation.stop();
                }
                setShowVoiceChat(false);
                setVoiceMessages([]);
                setVoiceConversation(null);
                setAnalysisResult(null);
                setMatchedFile(null);
                setPediatricianQueryMessages(new Set());
                setPendingPediatricianQuery(false);
                setShouldSuggestPediatrician(false);
              }}
            >
              <Text style={styles.recordAgainText}>🔄 Record Another Analysis</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <ScrollView style={styles.content} contentContainerStyle={styles.contentContainer}>
          {isLoadingFiles ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="large" color="#0066FF" />
              <Text style={styles.loadingText}>Loading reference patterns...</Text>
            </View>
          ) : (
            <>
              {/* Show recording controls only when voice chat is not active */}
              {!showVoiceChat && (
                <>
                  <View style={styles.recordingSection}>
                    {mode === 'recording' && (
                      <View style={styles.recordingIndicator}>
                        <View style={styles.recordingDot} />
                        <Text style={styles.recordingText}>
                          Recording... {formatDuration(recordingDuration)}
                        </Text>
                      </View>
                    )}

                    {mode === 'analyzing' && (
                      <View style={styles.processingIndicator}>
                        <ActivityIndicator size="large" color="#0066FF" />
                        <Text style={styles.processingText}>Analyzing crying pattern...</Text>
                      </View>
                    )}
                  </View>

                  <TouchableOpacity
                    style={[
                      styles.analyzeButton,
                      (mode === 'recording' || mode === 'analyzing') && styles.buttonActive,
                      isProcessing && styles.buttonDisabled
                    ]}
                    onPress={() => {
                      if (mode === 'idle') {
                        startRecording();
                      } else if (mode === 'recording') {
                        analyzeCryingPattern();
                      }
                    }}
                    disabled={isProcessing}
                  >
                    <Text style={styles.buttonText}>
                      {mode === 'idle' 
                        ? 'Record Baby\'s Cry' 
                        : mode === 'recording' 
                        ? 'Stop & Analyze' 
                        : 'Analyzing...'}
                    </Text>
                  </TouchableOpacity>

                  <View style={styles.infoCard}>
                    <Text style={styles.infoTitle}>How it works:</Text>
                    <Text style={styles.infoText}>
                      1. Tap "Record Baby's Cry" and record your baby's crying{'\n'}
                      2. Tap "Stop & Analyze" when done{'\n'}
                      3. The app will analyze the pattern and show results{'\n'}
                      4. Use voice conversation to ask questions and get guidance
                    </Text>
                  </View>

                  <View style={styles.noteCard}>
                    <Text style={styles.noteTitle}>Important Note:</Text>
                    <Text style={styles.noteText}>
                      This analysis is based on audio patterns and should be used as a guide only. 
                      Always trust your instincts as a parent. If your baby's crying is persistent, 
                      unusual, or you're concerned, please consult with a pediatrician.
                    </Text>
                  </View>
                </>
              )}
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  pageTitle: {
    paddingTop: 24,
    paddingBottom: 20,
    paddingHorizontal: 24,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E5E5',
  },
  pageTitleText: {
    fontSize: 24,
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: 4,
  },
  pageSubtitle: {
    fontSize: 14,
    color: '#666666',
  },
  chatBackButtonText: {
    fontSize: 16,
    color: '#0066FF',
    fontWeight: '500',
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    padding: 24,
    paddingBottom: 100, // Extra padding for bottom navigation
    flexGrow: 1,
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
  analysisCard: {
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    padding: 20,
    marginBottom: 20,
    borderLeftWidth: 4,
  },
  analysisHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  analysisEmoji: {
    fontSize: 40,
    marginRight: 12,
  },
  analysisHeaderText: {
    flex: 1,
  },
  analysisType: {
    fontSize: 22,
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: 4,
  },
  analysisConfidence: {
    fontSize: 14,
    color: '#666666',
  },
  matchedFileContainer: {
    backgroundColor: '#E3F2FD',
    padding: 8,
    borderRadius: 6,
    marginBottom: 12,
  },
  matchedFileText: {
    fontSize: 12,
    color: '#1976D2',
    fontWeight: '500',
  },
  analysisDescription: {
    fontSize: 16,
    color: '#333333',
    lineHeight: 24,
    marginBottom: 16,
  },
  suggestionsContainer: {
    marginTop: 8,
  },
  suggestionsTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1A1A1A',
    marginBottom: 12,
  },
  suggestionItem: {
    flexDirection: 'row',
    marginBottom: 8,
  },
  suggestionBullet: {
    fontSize: 16,
    color: '#0066FF',
    marginRight: 8,
    fontWeight: '600',
  },
  suggestionText: {
    flex: 1,
    fontSize: 14,
    color: '#666666',
    lineHeight: 20,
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
  analyzeButton: {
    backgroundColor: '#0066FF',
    borderRadius: 12,
    padding: 18,
    alignItems: 'center',
    marginBottom: 24,
  },
  buttonActive: {
    backgroundColor: '#FF3B30',
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '600',
  },
  infoCard: {
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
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
  noteCard: {
    backgroundColor: '#FFF3E0',
    borderRadius: 12,
    padding: 16,
    borderLeftWidth: 4,
    borderLeftColor: '#FF9800',
  },
  noteTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#E65100',
    marginBottom: 8,
  },
  noteText: {
    fontSize: 13,
    color: '#E65100',
    lineHeight: 20,
  },
  chatFullScreen: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  chatTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 24,
    paddingBottom: 16,
    paddingHorizontal: 24,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E5E5',
    backgroundColor: '#FFFFFF',
  },
  chatTopTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1A1A1A',
    flex: 1,
    textAlign: 'center',
  },
  chatSection: {
    flex: 1,
    backgroundColor: '#F8F9FA',
    padding: 16,
  },
  chatHeader: {
    marginBottom: 16,
  },
  chatTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: 4,
  },
  chatSubtitle: {
    fontSize: 14,
    color: '#666666',
  },
  chatMessagesContainer: {
    flex: 1,
    marginBottom: 12,
  },
  chatMessagesContent: {
    paddingBottom: 100, // Extra padding for bottom navigation
  },
  messageContainer: {
    marginBottom: 12,
    padding: 12,
    borderRadius: 12,
    maxWidth: '85%',
  },
  userMessage: {
    alignSelf: 'flex-end',
    backgroundColor: '#0066FF',
  },
  assistantMessage: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E5E5',
  },
  messageText: {
    fontSize: 15,
    lineHeight: 22,
  },
  userMessageText: {
    color: '#FFFFFF',
  },
  assistantMessageText: {
    color: '#1A1A1A',
  },
  citationsContainer: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E5E5E5',
  },
  citationsTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#666666',
    marginBottom: 8,
  },
  citationItem: {
    marginBottom: 8,
    paddingLeft: 8,
    borderLeftWidth: 3,
    borderLeftColor: '#0066FF',
  },
  citationSource: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0066FF',
    marginBottom: 4,
  },
  citationExcerpt: {
    fontSize: 12,
    color: '#666666',
    lineHeight: 18,
  },
  thinkingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  thinkingText: {
    marginLeft: 8,
    fontSize: 14,
    color: '#666666',
    fontStyle: 'italic',
  },
  chatInputContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#E5E5E5',
    marginBottom: 80, // Space for bottom navigation
  },
  chatInput: {
    flex: 1,
    fontSize: 15,
    color: '#1A1A1A',
    maxHeight: 100,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  sendButton: {
    backgroundColor: '#0066FF',
    borderRadius: 20,
    paddingHorizontal: 20,
    paddingVertical: 10,
    marginLeft: 8,
  },
  sendButtonDisabled: {
    backgroundColor: '#CCCCCC',
    opacity: 0.5,
  },
  sendButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },
  recordAgainButton: {
    marginTop: 12,
    padding: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E5E5',
    alignItems: 'center',
  },
  recordAgainText: {
    color: '#0066FF',
    fontSize: 14,
    fontWeight: '600',
  },
  pediatricianButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#4CAF50',
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 12,
    marginTop: 12,
    marginBottom: 8,
    alignSelf: 'flex-start',
    minWidth: 200,
  },
  pediatricianButtonIcon: {
    fontSize: 20,
    marginRight: 8,
  },
  pediatricianButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  voiceControlsContainer: {
    alignItems: 'center',
    paddingVertical: 20,
    marginBottom: 20,
  },
  voiceButton: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#0066FF',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
    shadowColor: '#0066FF',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
  voiceButtonRecording: {
    backgroundColor: '#F44336',
    shadowColor: '#F44336',
  },
  voiceButtonDisabled: {
    opacity: 0.5,
  },
  recordingPulse: {
    position: 'absolute',
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#F44336',
    opacity: 0.5,
  },
  voiceButtonIcon: {
    fontSize: 36,
  },
  voiceButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  voiceHintText: {
    fontSize: 14,
    color: '#666666',
    textAlign: 'center',
    marginTop: 8,
  },
});
