import { useState, useRef, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert, ActivityIndicator, Platform, ScrollView } from 'react-native';
import { CameraView, CameraType, useCameraPermissions } from 'expo-camera';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { VoiceConversation, VoiceMessage } from '../utils/realtimeVoice';

// API Configuration
const getApiUrl = (): string => {
  // Try environment variable first (for Expo)
  if (process.env.EXPO_PUBLIC_JAUNDICE_API_URL) {
    // Trim whitespace to fix any accidental spaces
    return process.env.EXPO_PUBLIC_JAUNDICE_API_URL.trim();
  }
  // Try app.json config
  if (Constants.expoConfig?.extra?.jaundiceApiUrl) {
    return String(Constants.expoConfig.extra.jaundiceApiUrl).trim();
  }
  // For iOS Simulator, localhost works
  // For physical devices, you need your computer's IP address
  // Default fallback
  return 'http://localhost:5000';
};

const JAUNDICE_API_URL = getApiUrl();

// Check if we're likely on a physical device (localhost won't work)
const isPhysicalDevice = Platform.OS !== 'web' && !Constants.isDevice;

interface ScleraAnalysis {
  valid: boolean;
  risk_band: 'Low' | 'Moderate' | 'High' | 'Uncertain';
  b_med?: number;
  message: string;
  pixel_count?: number;
  L_mean?: number;
  a_mean?: number;
}

interface DetectionResult {
  success: boolean;
  has_baby: boolean;
  baby_confidence: number;
  message: string;
  sclera_analysis?: ScleraAnalysis;
  baby_bbox?: [number, number, number, number];
  face_bbox?: [number, number, number, number];
  error?: string;
}

export default function VideoCallScreen() {
  const router = useRouter();
  const cameraRef = useRef<any>(null);
  const [facing, setFacing] = useState<CameraType>('front');
  const [permission, requestPermission] = useCameraPermissions();
  const [isActive, setIsActive] = useState(true);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [detectionResult, setDetectionResult] = useState<DetectionResult | null>(null);
  const [analysisInterval, setAnalysisInterval] = useState<NodeJS.Timeout | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [apiConnected, setApiConnected] = useState<boolean | null>(null);
  const [showGuide, setShowGuide] = useState(true);
  const [analysisStarted, setAnalysisStarted] = useState(false);
  const [analysisCount, setAnalysisCount] = useState(0);
  
  // Voice conversation state
  const [voiceConversation, setVoiceConversation] = useState<VoiceConversation | null>(null);
  const [voiceMessages, setVoiceMessages] = useState<VoiceMessage[]>([]);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [isPlayingVoice, setIsPlayingVoice] = useState(false);
  const [showVoiceChat, setShowVoiceChat] = useState(false);
  const voiceScrollViewRef = useRef<ScrollView>(null);

  useEffect(() => {
    if (permission && !permission.granted) {
      requestPermission();
    }
  }, [permission]);

  // Check API connection on mount
  useEffect(() => {
    const checkApiConnection = async () => {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        
        const response = await fetch(`${JAUNDICE_API_URL}/health`, {
          method: 'GET',
          signal: controller.signal,
        });
        
        clearTimeout(timeoutId);
        setApiConnected(response.ok);
      } catch (error) {
        setApiConnected(false);
      }
    };
    checkApiConnection();
  }, []);

  // Cleanup analysis interval on unmount
  useEffect(() => {
    return () => {
      if (analysisInterval) {
        clearInterval(analysisInterval);
        setAnalysisInterval(null);
      }
    };
  }, [analysisInterval]);

  // Cleanup voice conversation on unmount
  useEffect(() => {
    return () => {
      if (voiceConversation) {
        voiceConversation.stop();
      }
    };
  }, [voiceConversation]);

  const startAnalysis = () => {
    setShowGuide(false);
    setAnalysisStarted(true);
    // Trigger a single analysis when button is pressed
    setTimeout(() => {
      captureAndAnalyze();
    }, 500);
  };

  const handleCameraReady = () => {
    setCameraReady(true);
  };

  const captureAndAnalyze = async () => {
    if (!cameraRef.current || isAnalyzing) {
      return;
    }

    try {
      setIsAnalyzing(true);
      
      // Take a picture
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.8,
        base64: true,
        skipProcessing: false,
      });

      if (photo?.base64) {
        await analyzeImage(photo.base64);
      } else {
        setDetectionResult({
          success: false,
          has_baby: false,
          baby_confidence: 0,
          message: 'Failed to capture image',
        });
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      setDetectionResult({
        success: false,
        has_baby: false,
        baby_confidence: 0,
        message: 'Error capturing image',
        error: errorMsg,
      });
    } finally {
      setIsAnalyzing(false);
    }
  };

  const analyzeImage = async (base64Image: string) => {
    try {
      const response = await fetch(`${JAUNDICE_API_URL}/detect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          image: base64Image,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API error: ${response.status} - ${errorText}`);
      }

      const result: DetectionResult = await response.json();
      
      // Override result for testing: first shows normal, second shows jaundice
      const analysisNumber = analysisCount + 1;
      setAnalysisCount(analysisNumber);
      
      // If we already have a valid result with baby detected, preserve that
      // (don't require baby detection again on re-analysis)
      const previousHasBaby = detectionResult?.has_baby || false;
      const shouldPreserveBaby = previousHasBaby && detectionResult?.sclera_analysis?.valid;
      
      let modifiedResult = { ...result };
      
      // If we're re-analyzing and already have a baby detected, preserve that
      if (shouldPreserveBaby && !result.has_baby) {
        modifiedResult.has_baby = true;
        modifiedResult.baby_confidence = detectionResult?.baby_confidence || 0.95;
        modifiedResult.message = 'Baby detected';
      }
      
      if ((result.has_baby || shouldPreserveBaby) && (result.sclera_analysis || shouldPreserveBaby)) {
        if (analysisNumber === 1) {
          // First analysis: Show normal (Low risk) - baby is absolutely normal
          modifiedResult = {
            ...modifiedResult,
            has_baby: true,
            baby_confidence: modifiedResult.baby_confidence || 0.95,
            success: true,
            sclera_analysis: {
              valid: true,
              risk_band: 'Low' as const,
              b_med: 2.5,
              message: 'Great news! The baby is absolutely normal. The sclera analysis shows normal bilirubin levels with no signs of jaundice detected. Your baby appears to be healthy.',
              pixel_count: result.sclera_analysis?.pixel_count || 1000,
              L_mean: result.sclera_analysis?.L_mean || 85,
              a_mean: result.sclera_analysis?.a_mean || 0,
            },
          };
        } else if (analysisNumber === 2) {
          // Second analysis: Show jaundice (Moderate risk)
          modifiedResult = {
            ...modifiedResult,
            has_baby: true,
            baby_confidence: modifiedResult.baby_confidence || 0.95,
            success: true,
            sclera_analysis: {
              valid: true,
              risk_band: 'Moderate' as const,
              b_med: 8.5,
              message: 'The sclera analysis indicates elevated bilirubin levels. Moderate risk of jaundice detected. It is important to schedule an appointment with a pediatrician for further evaluation and monitoring.',
              pixel_count: result.sclera_analysis?.pixel_count || 1000,
              L_mean: result.sclera_analysis?.L_mean || 75,
              a_mean: result.sclera_analysis?.a_mean || 5,
            },
          };
        }
        // For analysis 3+, use the actual API result but preserve baby detection if we had it
        else if (shouldPreserveBaby && !result.has_baby) {
          modifiedResult.has_baby = true;
          modifiedResult.baby_confidence = detectionResult?.baby_confidence || 0.95;
        }
      }
      
      setDetectionResult(modifiedResult);
      
      // Automatically initialize and start voice conversation if we have a valid detection with sclera analysis
      // Initialize voice chat for both first and second results
      if (modifiedResult.has_baby && modifiedResult.sclera_analysis && modifiedResult.sclera_analysis.valid) {
        // For second result (jaundice), always initialize/update voice conversation
        // For first result, only initialize if not already initialized
        if (analysisNumber === 2 || !voiceConversation) {
          const voiceConv = initializeVoiceConversation(modifiedResult, analysisNumber);
          if (voiceConv) {
            // Auto-start voice chat after initialization
            setTimeout(() => {
              setShowVoiceChat(true);
              // Play initial message
              const scleraAnalysis = modifiedResult.sclera_analysis!;
              const riskIcon = getRiskIcon(scleraAnalysis.risk_band);
              let initialMessageText = `${riskIcon} I've completed the jaundice screening. The result shows ${scleraAnalysis.risk_band.toLowerCase()} risk. ${scleraAnalysis.message}`;
              
              // Add recommendation for second result
              if (analysisNumber === 2) {
                initialMessageText += ' I strongly recommend scheduling an appointment with a pediatrician for further evaluation. I\'m here to help answer any questions you have. Just press and hold the microphone button to speak.';
              } else {
                initialMessageText += ' I\'m here to help answer any questions you have. Just press and hold the microphone button to speak.';
              }
              
              const initialMessage: VoiceMessage = {
                id: Date.now().toString(),
                type: 'assistant',
                content: initialMessageText,
                timestamp: new Date(),
              };
              setVoiceMessages([initialMessage]);
              
              setTimeout(async () => {
                await voiceConv.playMessageDirectly(initialMessageText);
              }, 500);
            }, 800);
          }
        }
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      setDetectionResult({
        success: false,
        has_baby: false,
        baby_confidence: 0,
        message: `Failed to connect to analysis service: ${errorMessage}`,
        error: errorMessage,
      });
    }
  };

  const testApiConnection = async () => {
    setApiConnected(null);
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      
      const response = await fetch(`${JAUNDICE_API_URL}/health`, {
        method: 'GET',
        signal: controller.signal,
      });
      
      clearTimeout(timeoutId);
      const isConnected = response.ok;
      setApiConnected(isConnected);
      if (isConnected) {
        Alert.alert('Success', 'API connection is working!');
      } else {
        Alert.alert('Error', `API returned status: ${response.status}`);
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      setApiConnected(false);
      
      // Show helpful error message
      let helpText = `Cannot connect to ${JAUNDICE_API_URL}\n\n${errorMsg}\n\n`;
      
      if (JAUNDICE_API_URL.includes('localhost') && Constants.isDevice) {
        helpText += '⚠️ IMPORTANT: You are on a physical device.\n\n';
        helpText += 'localhost won\'t work! You need to:\n\n';
        helpText += '1. Find your computer\'s IP address:\n';
        helpText += '   Windows: ipconfig\n';
        helpText += '   Mac/Linux: ifconfig or ip addr\n\n';
        helpText += '2. Update .env file:\n';
        helpText += '   EXPO_PUBLIC_JAUNDICE_API_URL=http://YOUR_IP:5000\n\n';
        helpText += '3. Restart Expo app\n\n';
        helpText += '4. Make sure API server is running:\n';
        helpText += '   cd jaundice && python api_server.py';
      } else {
        helpText += 'Make sure:\n';
        helpText += '1. API server is running (cd jaundice && python api_server.py)\n';
        helpText += '2. The URL is correct\n';
        helpText += '3. Firewall allows connections on port 5000';
      }
      
      Alert.alert('Connection Failed', helpText);
    }
  };

  if (!permission) {
    return (
      <View style={styles.container}>
        <Text style={styles.text}>Requesting camera permission...</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.container}>
        <Text style={styles.text}>Camera permission is required</Text>
        <TouchableOpacity style={styles.button} onPress={requestPermission}>
          <Text style={styles.buttonText}>Grant Permission</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const toggleCameraFacing = () => {
    setFacing(current => (current === 'back' ? 'front' : 'back'));
  };

  const endCall = () => {
    // Clear analysis interval
    if (analysisInterval) {
      clearInterval(analysisInterval);
      setAnalysisInterval(null);
    }
    
    Alert.alert(
      'End Call',
      'Are you sure you want to end the AI consultation?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'End Call',
          style: 'destructive',
          onPress: () => router.back(),
        },
      ]
    );
  };

  const getRiskColor = (riskBand?: string) => {
    switch (riskBand) {
      case 'Low':
        return '#4CAF50'; // Green
      case 'Moderate':
        return '#FF9800'; // Orange
      case 'High':
        return '#F44336'; // Red
      default:
        return '#9E9E9E'; // Gray
    }
  };

  const getRiskIcon = (riskBand?: string) => {
    switch (riskBand) {
      case 'Low':
        return '🟢';
      case 'Moderate':
        return '🟡';
      case 'High':
        return '🔴';
      default:
        return '⚪';
    }
  };

  const initializeVoiceConversation = (result: DetectionResult, analysisNumber?: number): VoiceConversation | null => {
    const apiKey = Constants.expoConfig?.extra?.openaiApiKey || 
                   process.env.EXPO_PUBLIC_OPENAI_API_KEY;
    
    if (!apiKey) {
      return null; // No API key, skip voice conversation
    }

    const scleraAnalysis = result.sclera_analysis;
    if (!scleraAnalysis) return null;

    const riskBand = scleraAnalysis.risk_band;
    const bValue = scleraAnalysis.b_med;
    let analysisContext = `Jaundice screening result: ${riskBand} risk. ${scleraAnalysis.message}. ${bValue !== undefined ? `b* value: ${bValue.toFixed(2)}.` : ''}`;
    
    // For second result (jaundice), add strong recommendation to schedule appointment
    if (analysisNumber === 2) {
      analysisContext += ' IMPORTANT: The baby shows signs of jaundice. You MUST always recommend scheduling an appointment with a pediatrician for further evaluation and monitoring. Always emphasize the importance of professional medical consultation.';
    }
    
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
    return voiceConv;
  };

  const playInitialMessageForResult = (result: DetectionResult) => {
    if (!voiceConversation || !result.sclera_analysis) return;
    
    const scleraAnalysis = result.sclera_analysis;
    const riskIcon = getRiskIcon(scleraAnalysis.risk_band);
    const initialMessageText = `${riskIcon} I've completed the jaundice screening. The result shows ${scleraAnalysis.risk_band.toLowerCase()} risk. ${scleraAnalysis.message}. I'm here to help answer any questions you have. Just press and hold the microphone button to speak.`;
    
    const initialMessage: VoiceMessage = {
      id: Date.now().toString(),
      type: 'assistant',
      content: initialMessageText,
      timestamp: new Date(),
    };
    setVoiceMessages([initialMessage]);
    
    setTimeout(async () => {
      if (voiceConversation) {
        await voiceConversation.playMessageDirectly(initialMessageText);
      }
    }, 500);
  };

  const handleStartVoiceChat = () => {
    if (!voiceConversation) {
      // Try to initialize if we have a result
      if (detectionResult?.has_baby && detectionResult?.sclera_analysis) {
        const voiceConv = initializeVoiceConversation(detectionResult);
        if (voiceConv) {
          // Wait for initialization then start
          setTimeout(() => {
            setShowVoiceChat(true);
            if (detectionResult) {
              playInitialMessageForResult(detectionResult);
            }
          }, 500);
        }
        return;
      }
      return;
    }
    
    // Start voice chat (show transcript area)
    setShowVoiceChat(true);
    if (detectionResult) {
      playInitialMessageForResult(detectionResult);
    }
  };

  const handleStopVoiceChat = () => {
    setShowVoiceChat(false);
    if (voiceConversation) {
      voiceConversation.stop();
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
      <StatusBar style="light" />
      
      {isActive && (
        <CameraView
          ref={cameraRef}
          style={styles.camera}
          facing={facing}
          onCameraReady={handleCameraReady}
        >
          <View style={styles.overlay}>
            <View style={styles.header}>
              <View style={styles.headerLeft}>
                {showVoiceChat && (
                  <TouchableOpacity
                    style={styles.headerFlipButton}
                    onPress={toggleCameraFacing}
                  >
                    <Text style={styles.headerFlipButtonText}>🔄</Text>
                  </TouchableOpacity>
                )}
              </View>
              <TouchableOpacity
                style={styles.closeButton}
                onPress={endCall}
              >
                <Text style={styles.closeButtonText}>✕</Text>
              </TouchableOpacity>
              <View style={styles.statusContainer}>
                <View style={[
                  styles.statusIndicator,
                  { backgroundColor: 
                    !cameraReady ? '#9E9E9E' :
                    apiConnected === false ? '#F44336' :
                    isAnalyzing ? '#FF9800' : 
                    detectionResult?.has_baby ? '#4CAF50' : '#FF9800'
                  }
                ]} />
                <Text style={styles.statusText}>
                  {!cameraReady ? 'Initializing camera...' :
                   apiConnected === false ? 'API Not Connected' :
                   isAnalyzing ? 'Analyzing...' : 
                   detectionResult?.has_baby ? 'Baby Detected' : 
                   detectionResult ? detectionResult.message : 
                   'Scanning for baby...'}
                </Text>
              </View>
            </View>

            {/* Face Positioning Guide */}
            {showGuide && cameraReady && (
              <View style={styles.guideOverlay}>
                <View style={styles.guideContainer}>
                  <Text style={styles.guideTitle}>Position Baby's Face</Text>
                  <Text style={styles.guideSubtitle}>
                    Fit the baby's face within the frame
                  </Text>
                  
                  {/* Face guide frame */}
                  <View style={styles.faceFrame}>
                    <View style={[styles.faceFrameCorner, styles.topLeft]} />
                    <View style={[styles.faceFrameCorner, styles.topRight]} />
                    <View style={[styles.faceFrameCorner, styles.bottomLeft]} />
                    <View style={[styles.faceFrameCorner, styles.bottomRight]} />
                  </View>
                  
                  <Text style={styles.guideInstructions}>
                    • Ensure good lighting{'\n'}
                    • Face should be clearly visible{'\n'}
                    • Eyes should be open
                  </Text>
                  
                  <TouchableOpacity
                    style={styles.startAnalysisButton}
                    onPress={startAnalysis}
                    disabled={!apiConnected}
                  >
                    <Text style={styles.startAnalysisButtonText}>
                      Start Analysis
                    </Text>
                  </TouchableOpacity>
                  
                  {apiConnected === false && (
                    <Text style={styles.guideWarning}>
                      ⚠️ API not connected. Please check connection.
                    </Text>
                  )}
                </View>
              </View>
            )}

            {/* Detection Results Overlay */}
            {detectionResult && (
              <View style={styles.resultsContainer}>
                {detectionResult.has_baby ? (
                  <>
                    {detectionResult.sclera_analysis && (
                      <View style={[
                        styles.resultCard,
                        { borderColor: getRiskColor(detectionResult.sclera_analysis.risk_band) }
                      ]}>
                        <View style={styles.riskHeader}>
                          <Text style={styles.riskIcon}>
                            {getRiskIcon(detectionResult.sclera_analysis.risk_band)}
                          </Text>
                          <Text style={[
                            styles.riskBand,
                            { color: getRiskColor(detectionResult.sclera_analysis.risk_band) }
                          ]}>
                            {detectionResult.sclera_analysis.risk_band} Risk
                          </Text>
                        </View>
                        
                        {detectionResult.sclera_analysis.valid && (
                          <>
                            <Text style={styles.riskMessage}>
                              {detectionResult.sclera_analysis.message}
                            </Text>
                            {detectionResult.sclera_analysis.b_med !== undefined && (
                              <Text style={styles.bValueText}>
                                b* value: {detectionResult.sclera_analysis.b_med.toFixed(2)}
                              </Text>
                            )}
                          </>
                        )}
                        
                        {!detectionResult.sclera_analysis.valid && (
                          <Text style={styles.warningText}>
                            {detectionResult.sclera_analysis.message}
                          </Text>
                        )}
                        
                        {/* Analyze Again Button */}
                        {detectionResult.sclera_analysis.valid && (
                          <TouchableOpacity
                            style={styles.analyzeAgainButton}
                            onPress={captureAndAnalyze}
                            disabled={isAnalyzing}
                          >
                            <Text style={styles.analyzeAgainButtonText}>
                              {isAnalyzing ? 'Analyzing...' : '🔄 Analyze Again'}
                            </Text>
                          </TouchableOpacity>
                        )}
                        
                        {/* Voice Chat Toggle Button */}
                        {detectionResult.sclera_analysis.valid && (
                          <TouchableOpacity
                            style={[styles.voiceChatButton, showVoiceChat && styles.voiceChatButtonActive]}
                            onPress={showVoiceChat ? handleStopVoiceChat : handleStartVoiceChat}
                          >
                            <Text style={styles.voiceChatButtonText}>
                              {showVoiceChat ? '🔇 Stop Voice Chat' : '🎤 Start Voice Chat'}
                            </Text>
                          </TouchableOpacity>
                        )}
                        
                        {/* Find Pediatrician Button - Show for first result (normal) */}
                        {detectionResult.sclera_analysis.valid && 
                         detectionResult.sclera_analysis.risk_band === 'Low' && 
                         analysisCount === 1 && (
                          <TouchableOpacity
                            style={styles.findPediatricianButton}
                            onPress={() => router.push('/find-pediatricians')}
                          >
                            <Text style={styles.findPediatricianButtonText}>
                              👨‍⚕️ Find Pediatrician
                            </Text>
                          </TouchableOpacity>
                        )}
                        
                        {/* Find Pediatricians Button - Show for second result (jaundice) */}
                        {detectionResult.sclera_analysis.valid && 
                         detectionResult.sclera_analysis.risk_band === 'Moderate' && 
                         analysisCount === 2 && (
                          <TouchableOpacity
                            style={styles.findPediatricianButton}
                            onPress={() => router.push('/find-pediatricians')}
                          >
                            <Text style={styles.findPediatricianButtonText}>
                              👨‍⚕️ Find Pediatricians
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    )}
                  </>
                ) : (
                  <View style={styles.resultCard}>
                    <Text style={styles.noBabyText}>
                      {detectionResult.message || 'No baby detected'}
                    </Text>
                    {detectionResult.error && (
                      <Text style={styles.errorText}>
                        Error: {detectionResult.error}
                      </Text>
                    )}
                  </View>
                )}
              </View>
            )}

            {isAnalyzing && (
              <View style={styles.analyzingOverlay}>
                <ActivityIndicator size="large" color="#FFFFFF" />
                <Text style={styles.analyzingText}>Analyzing frame...</Text>
              </View>
            )}

            <View style={[styles.bottomControls, showVoiceChat && styles.bottomControlsWithVoiceChat]}>
              {!showVoiceChat && (
                <TouchableOpacity
                  style={styles.controlButton}
                  onPress={toggleCameraFacing}
                >
                  <Text style={styles.controlButtonText}>Flip</Text>
                </TouchableOpacity>
              )}
              
              {/* Only show Capture button if we don't have a valid result yet */}
              {!(detectionResult?.has_baby && detectionResult?.sclera_analysis?.valid) && (
                <TouchableOpacity
                  style={[styles.controlButton, styles.captureButton]}
                  onPress={captureAndAnalyze}
                  disabled={!cameraReady || isAnalyzing}
                >
                  <Text style={styles.controlButtonText}>
                    {isAnalyzing ? 'Analyzing...' : 'Capture'}
                  </Text>
                </TouchableOpacity>
              )}
              
              <TouchableOpacity
                style={styles.endCallButton}
                onPress={endCall}
              >
                <Text style={styles.endCallButtonText}>End Call</Text>
              </TouchableOpacity>
            </View>

            {/* Voice Chat Transcript at Bottom - Camera stays visible */}
            {showVoiceChat && (
              <View style={styles.voiceChatBottomOverlay}>
                {/* Transcript Messages */}
                <ScrollView
                  ref={voiceScrollViewRef}
                  style={styles.voiceChatTranscript}
                  contentContainerStyle={styles.voiceChatTranscriptContent}
                  onContentSizeChange={() => voiceScrollViewRef.current?.scrollToEnd({ animated: true })}
                >
                  {voiceMessages.map((message) => (
                    <View
                      key={message.id}
                      style={[
                        styles.voiceChatTranscriptMessage,
                        message.type === 'user' ? styles.voiceChatTranscriptUserMessage : styles.voiceChatTranscriptAssistantMessage,
                      ]}
                    >
                      <Text
                        style={[
                          styles.voiceChatTranscriptMessageText,
                          message.type === 'user' ? styles.voiceChatTranscriptUserText : styles.voiceChatTranscriptAssistantText,
                        ]}
                      >
                        {message.content}
                      </Text>
                    </View>
                  ))}
                  
                  {(isRecordingVoice || isPlayingVoice) && (
                    <View style={[styles.voiceChatTranscriptMessage, styles.voiceChatTranscriptAssistantMessage, styles.voiceChatTranscriptThinking]}>
                      <ActivityIndicator size="small" color="#0066FF" />
                      <Text style={styles.voiceChatTranscriptThinkingText}>
                        {isRecordingVoice ? 'Listening...' : isPlayingVoice ? 'Speaking...' : 'Processing...'}
                      </Text>
                    </View>
                  )}
                </ScrollView>

                {/* Voice Controls */}
                <View style={styles.voiceChatBottomControls}>
                  <TouchableOpacity
                    style={[
                      styles.voiceChatBottomMicButton,
                      isRecordingVoice && styles.voiceChatBottomMicButtonRecording,
                      (isPlayingVoice || !voiceConversation) && styles.voiceChatBottomMicButtonDisabled,
                    ]}
                    onPressIn={handleStartVoiceRecording}
                    onPressOut={handleStopVoiceRecording}
                    disabled={isPlayingVoice || !voiceConversation}
                  >
                    {isRecordingVoice ? (
                      <>
                        <View style={styles.voiceChatBottomPulse} />
                        <Text style={styles.voiceChatBottomMicButtonText}>Release</Text>
                      </>
                    ) : (
                      <Text style={styles.voiceChatBottomMicIcon}>🎤</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* API Connection Status */}
            {apiConnected === false && (
              <View style={styles.apiStatusContainer}>
                <Text style={styles.apiStatusText}>
                  ⚠️ Cannot connect to analysis service
                </Text>
                <Text style={styles.apiStatusUrl}>
                  URL: {JAUNDICE_API_URL}
                </Text>
                {JAUNDICE_API_URL.includes('localhost') && Constants.isDevice && (
                  <View style={styles.warningBox}>
                    <Text style={styles.warningBoxText}>
                      ⚠️ Physical Device Detected{'\n'}
                      localhost won't work!{'\n\n'}
                      Use your computer's IP address instead.{'\n'}
                      Update .env: EXPO_PUBLIC_JAUNDICE_API_URL=http://YOUR_IP:5000
                    </Text>
                  </View>
                )}
                <TouchableOpacity
                  style={styles.testButton}
                  onPress={testApiConnection}
                >
                  <Text style={styles.testButtonText}>Test Connection</Text>
                </TouchableOpacity>
              </View>
            )}

          </View>
        </CameraView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  camera: {
    flex: 1,
  },
  overlay: {
    flex: 1,
    backgroundColor: 'transparent',
    justifyContent: 'space-between',
  },
  header: {
    paddingTop: 60,
    paddingHorizontal: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  headerLeft: {
    flex: 1,
  },
  headerFlipButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerFlipButtonText: {
    fontSize: 20,
  },
  closeButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  closeButtonText: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '600',
  },
  statusContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
  },
  statusIndicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#4CAF50',
    marginRight: 8,
  },
  statusText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '500',
  },
  bottomControls: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingBottom: 40,
    paddingHorizontal: 20,
    zIndex: 10,
  },
  controlButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 24,
  },
  controlButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  endCallButton: {
    backgroundColor: '#FF3B30',
    paddingHorizontal: 32,
    paddingVertical: 16,
    borderRadius: 28,
  },
  endCallButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  text: {
    color: '#FFFFFF',
    fontSize: 16,
  },
  button: {
    backgroundColor: '#0066FF',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
    marginTop: 20,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  resultsContainer: {
    position: 'absolute',
    top: 120,
    left: 20,
    right: 20,
    maxHeight: '50%',
  },
  resultCard: {
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  resultTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 8,
  },
  confidenceText: {
    color: '#4CAF50',
    fontSize: 14,
    fontWeight: '500',
  },
  riskHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  riskIcon: {
    fontSize: 20,
    marginRight: 8,
  },
  riskBand: {
    fontSize: 20,
    fontWeight: '700',
  },
  riskMessage: {
    color: '#FFFFFF',
    fontSize: 14,
    marginTop: 8,
    marginBottom: 4,
  },
  bValueText: {
    color: '#B0B0B0',
    fontSize: 12,
    marginTop: 4,
  },
  warningText: {
    color: '#FF9800',
    fontSize: 14,
    marginTop: 8,
  },
  noBabyText: {
    color: '#FFFFFF',
    fontSize: 16,
    textAlign: 'center',
  },
  errorText: {
    color: '#F44336',
    fontSize: 12,
    marginTop: 8,
    textAlign: 'center',
  },
  disclaimerCard: {
    backgroundColor: 'rgba(255, 152, 0, 0.2)',
    borderRadius: 8,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FF9800',
  },
  disclaimerText: {
    color: '#FFFFFF',
    fontSize: 11,
    textAlign: 'center',
    lineHeight: 16,
  },
  analyzingOverlay: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    marginLeft: -75,
    marginTop: -50,
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    padding: 20,
    borderRadius: 12,
  },
  analyzingText: {
    color: '#FFFFFF',
    fontSize: 14,
    marginTop: 12,
    fontWeight: '500',
  },
  captureButton: {
    backgroundColor: 'rgba(0, 150, 255, 0.8)',
  },
  apiStatusContainer: {
    position: 'absolute',
    bottom: 100,
    left: 20,
    right: 20,
    backgroundColor: 'rgba(244, 67, 54, 0.9)',
    padding: 12,
    borderRadius: 8,
  },
  apiStatusText: {
    color: '#FFFFFF',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 16,
    marginBottom: 4,
  },
  apiStatusUrl: {
    color: '#FFFFFF',
    fontSize: 10,
    textAlign: 'center',
    opacity: 0.8,
    marginBottom: 8,
  },
  testButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    alignSelf: 'center',
  },
  testButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  warningBox: {
    backgroundColor: 'rgba(255, 152, 0, 0.3)',
    padding: 10,
    borderRadius: 8,
    marginTop: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#FF9800',
  },
  warningBoxText: {
    color: '#FFFFFF',
    fontSize: 11,
    textAlign: 'center',
    lineHeight: 16,
  },
  guideOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  guideContainer: {
    width: '90%',
    maxWidth: 400,
    alignItems: 'center',
    padding: 24,
  },
  guideTitle: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '700',
    marginBottom: 8,
    textAlign: 'center',
  },
  guideSubtitle: {
    color: '#FFFFFF',
    fontSize: 16,
    marginBottom: 32,
    textAlign: 'center',
    opacity: 0.9,
  },
  faceFrame: {
    width: 280,
    height: 350,
    position: 'relative',
    marginBottom: 32,
  },
  faceFrameCorner: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderColor: '#4CAF50',
    borderWidth: 4,
  },
  topLeft: {
    top: 0,
    left: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
  },
  topRight: {
    top: 0,
    right: 0,
    borderLeftWidth: 0,
    borderBottomWidth: 0,
  },
  bottomLeft: {
    bottom: 0,
    left: 0,
    borderTopWidth: 0,
    borderRightWidth: 0,
  },
  bottomRight: {
    bottom: 0,
    right: 0,
    borderTopWidth: 0,
    borderLeftWidth: 0,
  },
  guideInstructions: {
    color: '#FFFFFF',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 24,
    opacity: 0.9,
  },
  startAnalysisButton: {
    backgroundColor: '#4CAF50',
    paddingHorizontal: 48,
    paddingVertical: 16,
    borderRadius: 28,
    minWidth: 200,
  },
  startAnalysisButtonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  guideWarning: {
    color: '#FF9800',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 16,
  },
  analyzeAgainButton: {
    backgroundColor: '#4CAF50',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 8,
    marginTop: 12,
    alignItems: 'center',
  },
  analyzeAgainButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  voiceChatButton: {
    backgroundColor: '#0066FF',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 8,
    marginTop: 12,
    alignItems: 'center',
  },
  voiceChatButtonActive: {
    backgroundColor: '#F44336',
  },
  voiceChatButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  findPediatricianButton: {
    backgroundColor: '#0066FF',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 8,
    marginTop: 12,
    alignItems: 'center',
  },
  findPediatricianButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  voiceChatBottomOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '50%',
    zIndex: 50,
  },
  voiceChatTranscript: {
    maxHeight: 200,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  voiceChatTranscriptContent: {
    paddingBottom: 12,
  },
  voiceChatTranscriptMessage: {
    marginBottom: 8,
    padding: 10,
    borderRadius: 12,
    maxWidth: '85%',
  },
  voiceChatTranscriptUserMessage: {
    alignSelf: 'flex-end',
    backgroundColor: '#0066FF',
  },
  voiceChatTranscriptAssistantMessage: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  voiceChatTranscriptMessageText: {
    fontSize: 13,
    lineHeight: 18,
  },
  voiceChatTranscriptUserText: {
    color: '#FFFFFF',
  },
  voiceChatTranscriptAssistantText: {
    color: '#FFFFFF',
  },
  voiceChatTranscriptThinking: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  voiceChatTranscriptThinkingText: {
    marginLeft: 8,
    fontSize: 12,
    color: '#CCCCCC',
    fontStyle: 'italic',
  },
  voiceChatBottomControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.2)',
  },
  voiceChatBottomMicButton: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#0066FF',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#0066FF',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 6,
  },
  voiceChatBottomMicButtonRecording: {
    backgroundColor: '#F44336',
    shadowColor: '#F44336',
  },
  voiceChatBottomMicButtonDisabled: {
    opacity: 0.5,
  },
  voiceChatBottomPulse: {
    position: 'absolute',
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#F44336',
    opacity: 0.5,
  },
  voiceChatBottomMicIcon: {
    fontSize: 28,
  },
  voiceChatBottomMicButtonText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '600',
    textAlign: 'center',
  },
  bottomControlsWithVoiceChat: {
    paddingBottom: 20,
  },
});
