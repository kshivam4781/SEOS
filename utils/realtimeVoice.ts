/**
 * Voice Conversation Handler using OpenAI APIs
 * Uses speech-to-text, chat completions, and text-to-speech for voice conversations
 */

import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system/legacy';
import OpenAI from 'openai';
import { Platform } from 'react-native';

export interface VoiceMessage {
  id: string;
  type: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  audioUri?: string;
}

export interface VoiceCallbacks {
  onTranscript?: (transcript: string, isUser: boolean) => void;
  onResponse?: (response: string) => void;
  onError?: (error: Error) => void;
  onRecordingStateChange?: (isRecording: boolean) => void;
  onPlayingStateChange?: (isPlaying: boolean) => void;
}

export class VoiceConversation {
  private client: OpenAI | null = null;
  private recording: Audio.Recording | null = null;
  private sound: Audio.Sound | null = null;
  private isRecording = false;
  private isPlaying = false;
  private callbacks: VoiceCallbacks = {};
  private conversationHistory: VoiceMessage[] = [];
  private systemContext: string = '';

  constructor(apiKey: string, callbacks: VoiceCallbacks = {}) {
    this.client = new OpenAI({ apiKey });
    this.callbacks = callbacks;
  }

  setSystemContext(context: string): void {
    this.systemContext = context;
  }

  async startRecording(): Promise<void> {
    if (this.isRecording) return;
    
    // Don't start recording if audio is currently playing (to avoid picking up TTS)
    if (this.isPlaying) {
      console.warn('Cannot start recording while audio is playing');
      return;
    }

    try {
      await Audio.requestPermissionsAsync();
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
        staysActiveInBackground: false,
      });

      const { recording } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );

      this.recording = recording;
      this.isRecording = true;
      this.callbacks.onRecordingStateChange?.(true);
    } catch (error) {
      this.callbacks.onError?.(error as Error);
      throw error;
    }
  }

  async stopRecordingAndProcess(): Promise<string | null> {
    if (!this.isRecording || !this.recording) return null;

    try {
      const uri = this.recording.getURI();
      await this.recording.stopAndUnloadAsync();
      this.recording = null; // Clear recording reference after unloading
      this.isRecording = false;
      this.callbacks.onRecordingStateChange?.(false);

      if (!uri) return null;

      // Convert speech to text
      const transcript = await this.speechToText(uri);
      
      if (transcript) {
        this.callbacks.onTranscript?.(transcript, true);
        
        // Get AI response FIRST (before adding to conversation history to avoid duplication)
        const response = await this.getAIResponse(transcript);
        
        // Now add user message to conversation history
        const userMessage: VoiceMessage = {
          id: Date.now().toString(),
          type: 'user',
          content: transcript,
          timestamp: new Date(),
        };
        this.conversationHistory.push(userMessage);
        
        if (response) {
          this.callbacks.onResponse?.(response);
          
          // Add assistant response to conversation history
          const assistantMessage: VoiceMessage = {
            id: (Date.now() + 1).toString(),
            type: 'assistant',
            content: response,
            timestamp: new Date(),
          };
          this.conversationHistory.push(assistantMessage);

          // Convert response to speech and play
          await this.textToSpeechAndPlay(response);
        }

        return transcript;
      }

      return null;
    } catch (error) {
      this.callbacks.onError?.(error as Error);
      return null;
    }
  }

  private async speechToText(audioUri: string): Promise<string | null> {
    if (!this.client) return null;

    try {
      // Read audio file as base64
      const audioBase64 = await FileSystem.readAsStringAsync(audioUri, {
        encoding: 'base64' as any,
      });

      // Use fetch with FormData for React Native compatibility
      const formData = new FormData();
      // For React Native, we need to create a file-like object
      formData.append('file', {
        uri: audioUri,
        type: 'audio/m4a',
        name: 'audio.m4a',
      } as any);
      formData.append('model', 'whisper-1');
      formData.append('language', 'en');

      const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.client.apiKey}`,
        },
        body: formData as any,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API error: ${response.status} - ${errorText}`);
      }

      const data = await response.json();
      return data.text || null;
    } catch (error) {
      console.error('Speech to text error:', error);
      return null;
    }
  }

  private async getAIResponse(userMessage: string): Promise<string | null> {
    if (!this.client) return null;

    try {
      const systemPrompt = `You are a caring medical assistant helping parents with newborn care questions. 
${this.systemContext ? `Context: ${this.systemContext}` : ''}
Be conversational, empathetic, and clear. Ask follow-up questions to better understand the situation.
Keep responses concise (2-3 sentences) for voice conversation.
Always provide helpful, informative responses. Do NOT simply repeat or echo back what the user said.
Always emphasize that this is guidance only and not a replacement for professional medical advice.
If there are red flags, strongly recommend seeking immediate medical care.`;

      // Build messages array: system prompt + conversation history (excluding current message) + current user message
      const messages: any[] = [
        { role: 'system', content: systemPrompt },
        ...this.conversationHistory.slice(-6).map(msg => ({
          role: msg.type === 'user' ? 'user' : 'assistant',
          content: msg.content,
        })),
        { role: 'user', content: userMessage }, // Current user message (not yet in conversationHistory)
      ];

      const completion = await this.client.chat.completions.create({
        model: 'gpt-4o-mini',
        messages,
        temperature: 0.8,
        max_tokens: 300,
      });

      return completion.choices[0]?.message?.content || null;
    } catch (error) {
      console.error('AI response error:', error);
      return null;
    }
  }

  private async textToSpeechAndPlay(text: string): Promise<void> {
    if (!this.client) return;

    try {
      this.callbacks.onPlayingStateChange?.(true);

      // Configure audio mode to use loudspeaker (not earpiece)
      // For iOS: Setting allowsRecordingIOS to false routes audio to speaker for playback
      // For Android: playThroughEarpieceAndroid: false forces loudspeaker
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false, // Not recording, so use playback mode (routes to speaker on iOS)
        playsInSilentModeIOS: true,
        staysActiveInBackground: false,
        shouldDuckAndroid: true,
        playThroughEarpieceAndroid: false, // Use loudspeaker on Android
      });

      // Use fetch for React Native compatibility
      const response = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.client.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'tts-1',
          voice: 'alloy',
          input: text,
        }),
      });

      if (!response.ok) {
        throw new Error(`TTS API error: ${response.status}`);
      }

      // Get audio data and save to file
      const arrayBuffer = await response.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      
      // Convert to base64 string for React Native
      let binary = '';
      const len = bytes.byteLength;
      for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      
      // Use base64 encoding (React Native compatible)
      let audioBase64: string;
      if (typeof Buffer !== 'undefined') {
        audioBase64 = Buffer.from(binary, 'binary').toString('base64');
      } else {
        // Fallback: use btoa if available, otherwise manual conversion
        try {
          audioBase64 = btoa(binary);
        } catch {
          // Manual base64 encoding fallback
          const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
          let result = '';
          let i = 0;
          while (i < binary.length) {
            const a = binary.charCodeAt(i++);
            const b = i < binary.length ? binary.charCodeAt(i++) : 0;
            const c = i < binary.length ? binary.charCodeAt(i++) : 0;
            const bitmap = (a << 16) | (b << 8) | c;
            result += chars.charAt((bitmap >> 18) & 63) + chars.charAt((bitmap >> 12) & 63) +
                      (i - 2 < binary.length ? chars.charAt((bitmap >> 6) & 63) : '=') +
                      (i - 1 < binary.length ? chars.charAt(bitmap & 63) : '=');
          }
          audioBase64 = result;
        }
      }

      // Use documentDirectory as fallback for cache
      const cacheDir = (FileSystem as any).cacheDirectory || (FileSystem as any).documentDirectory || '';
      const audioUri = `${cacheDir}tts_${Date.now()}.mp3`;
      await FileSystem.writeAsStringAsync(audioUri, audioBase64, {
        encoding: 'base64' as any,
      });

      // Play audio through loudspeaker
      const { sound } = await Audio.Sound.createAsync(
        { uri: audioUri },
        { 
          shouldPlay: true,
          volume: 1.0,
        }
      );

      this.sound = sound;

      // For iOS, set audio category to play through speaker
      // This is handled by the audio mode above, but we can also set it on the sound
      await sound.setVolumeAsync(1.0);

      await new Promise<void>((resolve) => {
        sound.setOnPlaybackStatusUpdate((status) => {
          if (status.isLoaded && status.didJustFinish) {
            this.callbacks.onPlayingStateChange?.(false);
            resolve();
          }
        });
      });

      await sound.unloadAsync();
      this.sound = null;
    } catch (error) {
      console.error('Text to speech error:', error);
      this.callbacks.onPlayingStateChange?.(false);
      this.callbacks.onError?.(error as Error);
    }
  }

  async playMessageDirectly(text: string): Promise<void> {
    // Play a message directly without sending it to AI
    // This is useful for initial messages or system announcements
    await this.textToSpeechAndPlay(text);
  }

  async sendTextMessage(text: string): Promise<void> {
    const userMessage: VoiceMessage = {
      id: Date.now().toString(),
      type: 'user',
      content: text,
      timestamp: new Date(),
    };
    this.conversationHistory.push(userMessage);
    this.callbacks.onTranscript?.(text, true);

    const response = await this.getAIResponse(text);
    if (response) {
      this.callbacks.onResponse?.(response);
      const assistantMessage: VoiceMessage = {
        id: (Date.now() + 1).toString(),
        type: 'assistant',
        content: response,
        timestamp: new Date(),
      };
      this.conversationHistory.push(assistantMessage);
      await this.textToSpeechAndPlay(response);
    }
  }

  async stop(): Promise<void> {
    if (this.recording) {
      try {
        // Try to stop and unload - will fail silently if already unloaded
        await this.recording.stopAndUnloadAsync();
      } catch (error) {
        // Recording may already be unloaded, ignore the error
        console.warn('Error stopping recording (may already be unloaded):', error);
      }
      this.recording = null;
    }
    if (this.sound) {
      try {
        await this.sound.unloadAsync();
      } catch (error) {
        console.warn('Error unloading sound:', error);
      }
      this.sound = null;
    }
    this.isRecording = false;
    this.isPlaying = false;
    this.callbacks.onRecordingStateChange?.(false);
    this.callbacks.onPlayingStateChange?.(false);
  }

  getConversationHistory(): VoiceMessage[] {
    return this.conversationHistory;
  }

  clearHistory(): void {
    this.conversationHistory = [];
  }
}
