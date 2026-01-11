import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Image } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';

export default function AnalysisScreen() {
  const router = useRouter();

  const handleVideoConsultation = () => {
    router.push('/video-call');
  };

  const handleCryAnalysis = () => {
    router.push('/crying-analysis');
  };

  return (
    <View style={styles.container}>
      <StatusBar style="auto" />
      
      <ScrollView 
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.pageTitle}>
          <Text style={styles.pageTitleText}>Analysis Tools</Text>
          <Text style={styles.pageSubtitle}>Choose an analysis option to help understand your baby</Text>
        </View>

        <View style={styles.optionsContainer}>
          <TouchableOpacity 
            style={styles.optionCard}
            onPress={handleVideoConsultation}
          >
            <View style={styles.optionIconContainer}>
              <Image 
                source={require('../assets/images/doctor.png')} 
                style={styles.optionIcon}
                resizeMode="contain"
              />
            </View>
            <Text style={styles.optionTitle}>Video Consultation</Text>
            <Text style={styles.optionDescription}>
              Get instant help from AI specialist through video consultation
            </Text>
            <View style={styles.optionArrow}>
              <Text style={styles.optionArrowText}>→</Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity 
            style={styles.optionCard}
            onPress={handleCryAnalysis}
          >
            <View style={styles.optionIconContainer}>
              <Text style={styles.optionEmoji}>🔍</Text>
            </View>
            <Text style={styles.optionTitle}>Cry Analysis</Text>
            <Text style={styles.optionDescription}>
              Analyze your baby's crying patterns to understand their needs
            </Text>
            <View style={styles.optionArrow}>
              <Text style={styles.optionArrowText}>→</Text>
            </View>
          </TouchableOpacity>
        </View>

        <View style={styles.infoCard}>
          <Text style={styles.infoTitle}>How it works:</Text>
          <Text style={styles.infoText}>
            • Video Consultation: Connect with an AI specialist for real-time guidance{'\n'}
            • Cry Analysis: Record your baby's cry and get insights about what they might need{'\n'}
            {'\n'}
            Both tools are designed to help you better understand and care for your newborn.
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
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 100, // Extra padding for bottom navigation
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
  optionsContainer: {
    padding: 24,
  },
  optionCard: {
    backgroundColor: '#F8F9FA',
    borderRadius: 16,
    padding: 24,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E5E5E5',
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  optionIconContainer: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#0066FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    overflow: 'hidden',
  },
  optionIcon: {
    width: 48,
    height: 48,
  },
  optionEmoji: {
    fontSize: 32,
  },
  optionTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: 8,
  },
  optionDescription: {
    fontSize: 14,
    color: '#666666',
    lineHeight: 20,
    marginBottom: 16,
  },
  optionArrow: {
    alignSelf: 'flex-end',
  },
  optionArrowText: {
    fontSize: 24,
    color: '#0066FF',
    fontWeight: '600',
  },
  infoCard: {
    backgroundColor: '#F0F7FF',
    borderRadius: 12,
    padding: 20,
    marginHorizontal: 24,
    marginBottom: 24,
    borderLeftWidth: 4,
    borderLeftColor: '#0066FF',
  },
  infoTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1A1A1A',
    marginBottom: 12,
  },
  infoText: {
    fontSize: 14,
    color: '#666666',
    lineHeight: 22,
  },
});
