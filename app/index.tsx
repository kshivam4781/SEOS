import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Image } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';

export default function HomeScreen() {
  const router = useRouter();

  const handleVideoCall = () => {
    router.push('/video-call');
  };

  const handleCryAnalysis = () => {
    router.push('/crying-analysis');
  };

  const handleFindPediatricians = () => {
    router.push('/find-pediatricians');
  };

  const features = [
    { 
      title: 'Common Problems', 
      description: 'Learn about typical newborn issues and solutions',
      route: null
    },
    { 
      title: 'Feeding Guide', 
      description: 'Understand feeding schedules and signs',
      route: null
    },
    { 
      title: 'Sleep Patterns', 
      description: 'Track and understand baby sleep',
      route: null
    },
    { 
      title: 'Health Symptoms', 
      description: 'Identify when to seek medical help',
      route: '/audio-learn'
    },
  ];

  return (
    <View style={styles.container}>
      <StatusBar style="auto" />
      <ScrollView 
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.welcomeSection}>
          <Text style={styles.welcomeTitle}>Welcome</Text>
          <Text style={styles.welcomeSubtitle}>Your guide to understanding your baby</Text>
        </View>

        <View style={styles.doctorAISection}>
          <Text style={styles.sectionTitle}>Doctor AI</Text>
          <View style={styles.twoColumnLayout}>
            <TouchableOpacity 
              style={styles.doctorAIButton}
              onPress={handleVideoCall}
            >
              <View style={styles.doctorAIIcon}>
                <Image 
                  source={require('../assets/images/doctor.png')} 
                  style={styles.doctorImage}
                  resizeMode="contain"
                />
              </View>
              <Text style={styles.doctorAITitle}>Video Consultation</Text>
              <Text style={styles.doctorAIDescription}>
                Get instant help from AI specialist
              </Text>
            </TouchableOpacity>

            <TouchableOpacity 
              style={styles.doctorAIButton}
              onPress={handleCryAnalysis}
            >
              <View style={styles.doctorAIIcon}>
                <Image 
                  source={require('../assets/images/doctor.png')} 
                  style={styles.doctorImage}
                  resizeMode="contain"
                />
              </View>
              <Text style={styles.doctorAITitle}>Cry Analysis</Text>
              <Text style={styles.doctorAIDescription}>
                Analyze baby's crying patterns
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.doctorAISection}>
          <Text style={styles.sectionTitle}>Find Care</Text>
          <TouchableOpacity 
            style={styles.findCareButton}
            onPress={handleFindPediatricians}
          >
            <View style={styles.findCareIcon}>
              <Text style={styles.findCareIconText}>📍</Text>
            </View>
            <Text style={styles.findCareTitle}>Find Pediatricians</Text>
            <Text style={styles.findCareDescription}>
              Locate nearby pediatricians and medical facilities
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.featuresContainer}>
          <Text style={styles.sectionTitle}>Resources</Text>
          {features.map((feature, index) => (
            <TouchableOpacity
              key={index}
              style={styles.featureCard}
              onPress={() => {
                if (feature.route) {
                  router.push(feature.route);
                } else {
                  console.log(`${feature.title} pressed`);
                }
              }}
            >
              <View style={styles.featureContent}>
                <Text style={styles.featureTitle}>{feature.title}</Text>
                <Text style={styles.featureDescription}>{feature.description}</Text>
              </View>
              <View style={styles.arrow}>
                <Text style={styles.arrowText}>›</Text>
              </View>
            </TouchableOpacity>
          ))}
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
  welcomeSection: {
    paddingTop: 24,
    paddingBottom: 24,
    paddingHorizontal: 24,
  },
  welcomeTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: 8,
  },
  welcomeSubtitle: {
    fontSize: 15,
    color: '#666666',
  },
  doctorAISection: {
    padding: 24,
  },
  twoColumnLayout: {
    flexDirection: 'row',
    gap: 12,
  },
  doctorAIButton: {
    flex: 1,
    backgroundColor: '#0066FF',
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    shadowColor: '#0066FF',
    shadowOffset: {
      width: 0,
      height: 4,
    },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  doctorAIIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
    overflow: 'hidden',
  },
  doctorImage: {
    width: 40,
    height: 40,
  },
  doctorAITitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 6,
    textAlign: 'center',
  },
  doctorAIDescription: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.9)',
    textAlign: 'center',
    lineHeight: 16,
  },
  featuresContainer: {
    paddingHorizontal: 24,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: '#1A1A1A',
    marginBottom: 16,
  },
  featureCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E5E5',
  },
  featureContent: {
    flex: 1,
  },
  featureTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1A1A1A',
    marginBottom: 4,
  },
  featureDescription: {
    fontSize: 14,
    color: '#666666',
    lineHeight: 20,
  },
  arrow: {
    marginLeft: 12,
  },
  arrowText: {
    fontSize: 24,
    color: '#999999',
  },
  findCareButton: {
    backgroundColor: '#4CAF50',
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    shadowColor: '#4CAF50',
    shadowOffset: {
      width: 0,
      height: 4,
    },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  findCareIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  findCareIconText: {
    fontSize: 32,
  },
  findCareTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 6,
    textAlign: 'center',
  },
  findCareDescription: {
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.9)',
    textAlign: 'center',
    lineHeight: 18,
  },
});
