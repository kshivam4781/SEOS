import { Stack } from 'expo-router';
import { View, StyleSheet } from 'react-native';
import { usePathname, useSegments } from 'expo-router';
import BottomNavigation from '../components/BottomNavigation';
import Header from '../components/Header';

function LayoutContent() {
  const pathname = usePathname();
  const segments = useSegments();
  
  // Hide header and bottom navigation on modal/fullscreen screens
  const hideNavigation = pathname === '/video-call' || pathname === '/audio-learn' || 
                        segments.includes('video-call') || segments.includes('audio-learn');
  
  return (
    <View style={styles.container}>
      {!hideNavigation && <Header />}
      <View style={styles.stackContainer}>
        <Stack>
          <Stack.Screen name="index" options={{ title: 'Home', headerShown: false }} />
          <Stack.Screen 
            name="video-call" 
            options={{ 
              title: 'AI Consultation',
              headerShown: false,
              presentation: 'fullScreenModal'
            }} 
          />
          <Stack.Screen 
            name="audio-learn" 
            options={{ 
              title: 'Audio Learning',
              headerShown: false
            }} 
          />
          <Stack.Screen 
            name="analysis" 
            options={{ 
              title: 'Analysis',
              headerShown: false
            }} 
          />
          <Stack.Screen 
            name="crying-analysis" 
            options={{ 
              title: 'Crying Analysis',
              headerShown: false
            }} 
          />
          <Stack.Screen 
            name="find-pediatricians" 
            options={{ 
              title: 'Find Pediatricians',
              headerShown: false
            }} 
          />
          <Stack.Screen 
            name="settings" 
            options={{ 
              title: 'Settings',
              headerShown: false
            }} 
          />
        </Stack>
      </View>
      {!hideNavigation && <BottomNavigation />}
    </View>
  );
}

export default function RootLayout() {
  return <LayoutContent />;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    flexDirection: 'column',
  },
  stackContainer: {
    flex: 1,
  },
});
